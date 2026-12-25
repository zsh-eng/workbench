import { afterEach, expect, test, vi } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SessionEvent } from "../../src/shared/agent-session";
import type { OwnedState } from "../../src/shared/owned-session";
import type { SavedReview } from "../../src/shared/saved-review";
import type { Thread, ThreadList } from "../../src/shared/threads";
import { startHost, type RunningHost } from "../../src/host/server";
import { runReviewCommand } from "../../src/cli/review";
import { agentSession } from "../../src/cli/agent-sessions";
import { readServerEvents } from "../../src/web/data/sse";
import { removeFolder } from "./remove-folder";

const directories: string[] = [];
const hosts: RunningHost[] = [];
const streams: AbortController[] = [];
afterEach(async () => {
  for (const stream of streams.splice(0)) stream.abort();
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  await Promise.all(directories.splice(0).map((path) => removeFolder(path)));
  vi.unstubAllEnvs();
});

const git = (cwd: string, args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Med",
      GIT_AUTHOR_EMAIL: "med@example.invalid",
      GIT_COMMITTER_NAME: "Med",
      GIT_COMMITTER_EMAIL: "med@example.invalid",
    },
  }).trim();

async function fixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "med threads ")));
  directories.push(directory);
  const repo = join(directory, "trail-notes");
  await mkdir(repo);
  git(repo, ["init", "-q", "-b", "main"]);
  await writeFile(join(repo, "summary.ts"), "export const best = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "Start"]);
  const home = join(directory, "home");
  await mkdir(home);
  vi.stubEnv("MED_HOME_DIR", home);
  const host = await startHost({
    repo,
    repos: [repo],
    stateDir: join(directory, "state"),
    port: 0,
    statusMs: 100,
    agents: async () => [
      {
        id: "claude",
        name: "Claude Code",
        kind: "claude",
        available: true,
        command: process.execPath,
        args: [fileURLToPath(new URL("../fixtures/agents/fake-claude.mjs", import.meta.url))],
      },
    ],
    // The agents' `med` command; here it prints its arguments.
    cli: [process.execPath, "-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))"],
  });
  hosts.push(host);
  const api = async <T>(path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${host.port}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${host.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: (await response.json()) as T };
  };
  /** The thread list as the window's stream sends it, latest first. */
  const list = async () => {
    const response = await fetch(`http://127.0.0.1:${host.port}/api/threads/events`, {
      headers: { authorization: `Bearer ${host.token}` },
    });
    const latest: { value: ThreadList | null } = { value: null };
    const controller = new AbortController();
    streams.push(controller);
    void readServerEvents(
      response.body!,
      (event) => (latest.value = JSON.parse(event.data) as ThreadList),
      controller.signal,
    ).catch(() => {});
    await vi.waitFor(() => expect(latest.value).not.toBeNull());
    return latest;
  };
  const repositoryId = (await api<{ repositories: { id: string }[] }>("/api/repositories")).data
    .repositories[0]!.id;
  /** A thread as the list shows it, once it does. */
  const listed = async (id: string) =>
    vi.waitFor(async () => {
      const found = (await api<ThreadList>("/api/threads")).data.threads.find(
        (thread) => thread.id === id,
      );
      expect(found).toBeDefined();
      return found!;
    });
  return { api, list, listed, repo, repositoryId, home, host, stateDir: join(directory, "state") };
}

test("a thread starts its agent on a new branch in a worktree, and archiving can remove it", async () => {
  const { api, list, listed, repo, repositoryId } = await fixture();
  const start = (prompt: string, choices?: { model: string }) =>
    api<{ thread: string }>("/api/threads", {
      repositoryId,
      prompt,
      preset: "claude",
      choices,
    });

  // The task names the thread and its branch; the agent starts on it at once.
  // A thread is its agent's session, with no review until the agent hands one off.
  const first = await start("Show each result's age in the list, as relative times.");
  expect(first.status).toBe(200);
  const review = { id: first.data.thread };
  expect(review.id).toMatch(/^claude-/);
  const shown = await listed(review.id);
  expect(shown).toMatchObject({
    kind: "session",
    title: "Show each result's age in the list",
    reviews: [],
  });
  const worktree = shown.checkout!;
  expect(git(worktree, ["branch", "--show-current"])).toBe("show-each-results-age-list");
  expect(git(repo, ["branch", "--show-current"])).toBe("main");
  expect(shown.session!.cwd).toBe(worktree);
  await vi.waitFor(
    async () => {
      const state = (await api<OwnedState>(`/api/sessions/${review.id}/owned`)).data;
      expect(state).toMatchObject({ status: "idle", turns: 1 });
    },
    { timeout: 5000 },
  );

  // The same task again takes the next free branch name, here with a chosen model.
  const second = {
    id: (await start("Show each result's age in the list", { model: "haiku" })).data.thread,
  };
  const secondCheckout = (await listed(second.id)).checkout!;
  expect(git(secondCheckout, ["branch", "--show-current"])).toBe("show-each-results-age-list-2");
  await vi.waitFor(async () => {
    const owned = await api<OwnedState>(`/api/sessions/${second.id}/owned`);
    expect(owned.data.settings.find((setting) => setting.id === "model")?.value).toBe("haiku");
  });

  // The list shows both, each in its own linked worktree.
  const threads = await list();
  const rows = () =>
    threads
      .value!.threads.map((thread) => [thread.id, thread.branch, thread.linked])
      .toSorted((a, b) => String(a[1]).localeCompare(String(b[1])));
  await vi.waitFor(() =>
    expect(rows()).toEqual([
      [review.id, "show-each-results-age-list", true],
      [second.id, "show-each-results-age-list-2", true],
    ]),
  );
  expect(threads.value!.threads[0]!.repository).toMatchObject({
    id: repositoryId,
    name: "trail-notes",
  });
  // The list names the main checkout's branch, which New thread offers as Checkout.
  expect(threads.value!.repositories).toEqual([
    { id: repositoryId, name: "trail-notes", path: repo, branch: "main" },
  ]);

  // Git keeps a worktree with changes, and the tab stays.
  await writeFile(join(secondCheckout, "summary.ts"), "export const best = 2;\n");
  const kept = await api<{ error: { code: string } }>(`/api/threads/${second.id}/close`, {
    removeWorktree: true,
  });
  expect(kept.status).toBe(409);
  expect(threads.value!.threads).toHaveLength(2);

  // Close sends the tab to history and removes the worktree; the branch stays.
  const closed = await api<{ closed: boolean }>(`/api/threads/${review.id}/close`, {
    removeWorktree: true,
  });
  expect(closed).toEqual({ status: 200, data: { closed: true } });
  expect(existsSync(worktree)).toBe(false);
  expect(git(repo, ["branch", "--list", "show-each-results-age-list"])).toContain(
    "show-each-results-age-list",
  );
  await vi.waitFor(
    () => expect(threads.value!.threads.map((thread) => thread.id)).toEqual([second.id]),
    { timeout: 5000 },
  );
  const history = await api<{ threads: Thread[] }>("/api/threads/history");
  expect(history.data.threads.map((thread) => [thread.id, thread.open])).toEqual([
    [review.id, false],
  ]);
  expect(history.data.threads[0]!.closedAt).toEqual(expect.any(Number));

  // Undo opens it again at its place.
  await api(`/api/threads/${review.id}/open`, { restore: true });
  const ids = () => threads.value!.threads.map((thread) => thread.id).toSorted();
  await vi.waitFor(() => expect(ids()).toEqual([review.id, second.id].toSorted()), {
    timeout: 5000,
  });

  // Closing is not work on a thread: it keeps its time, and ⌘⌥T its place.
  const time = () => threads.value!.threads.find((thread) => thread.id === second.id)?.updatedAt;
  const before = time();
  await api(`/api/threads/${second.id}/close`, {});
  await vi.waitFor(() => expect(time()).toBeUndefined(), { timeout: 5000 });
  const reopened = await api<{ thread: Thread }>("/api/threads/reopen", {});
  expect(reopened.data.thread).toMatchObject({ id: second.id, open: true });
  await vi.waitFor(() => expect(time()).toBe(before), { timeout: 5000 });
  expect(ids()).toEqual([review.id, second.id].toSorted());
  // Nothing left to reopen.
  expect((await api("/api/threads/reopen", {})).status).toBe(404);

  // The archive route of older windows closes and opens a tab.
  await api(`/api/threads/${second.id}/archive`, { archived: true });
  await vi.waitFor(() => expect(time()).toBeUndefined(), { timeout: 5000 });
  await api(`/api/threads/${second.id}/archive`, { archived: false });
  await vi.waitFor(() => expect(time()).toBe(before), { timeout: 5000 });
});

test("a thread starts with the images pasted into its task", async () => {
  const { api, host, repositoryId } = await fixture();
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const started = await api<{ thread: string }>("/api/threads", {
    repositoryId,
    prompt: "Match this mockup.",
    preset: "claude",
    worktree: false,
    images: [{ mimeType: "image/png", data: png }],
  });
  expect(started.status).toBe(200);
  // Claude Code takes images, so they go in the first prompt, before its text.
  const response = await fetch(
    `http://127.0.0.1:${host.port}/api/sessions/${started.data.thread}/events`,
    { headers: { authorization: `Bearer ${host.token}` } },
  );
  const replies: string[] = [];
  const controller = new AbortController();
  streams.push(controller);
  void readServerEvents(
    response.body!,
    (event) => {
      const payload = JSON.parse(event.data) as { events: SessionEvent[] };
      if (event.event === "reset") replies.length = 0;
      for (const { update } of payload.events)
        if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text")
          replies.push(update.content.text);
    },
    controller.signal,
    4 * 1024 * 1024,
  ).catch(() => {});
  await vi.waitFor(() => expect(replies).toContain("Saw base64 image/png: Match this mockup."), {
    timeout: 5000,
  });
});

test("a thread's agent hands off its work as the setup instructions say, with no flags for the thread", async () => {
  const { api, listed, home, host, repositoryId, stateDir } = await fixture();
  const { thread } = (
    await api<{ thread: string }>("/api/threads", {
      repositoryId,
      prompt: "Make the best result two.",
      preset: "claude",
    })
  ).data;
  const shown = await listed(thread);
  const worktree = shown.checkout!;
  const session = shown.session!;
  const project = join(home, ".claude", "projects", "-fake-repo");
  const args = await vi.waitFor(
    async () =>
      JSON.parse(await readFile(join(project, `${session.id}.args.json`), "utf8")) as string[],
  );
  // Med adds nothing to the agent's prompt: the user's CLAUDE.md or AGENTS.md
  // holds the instructions.
  expect(args).not.toContain("--append-system-prompt");
  const environment = JSON.parse(
    await readFile(join(project, `${session.id}.env.json`), "utf8"),
  ) as Record<string, string>;
  expect(environment).toMatchObject({
    MED_SESSION: "owned",
    MED_PORT: String(host.port),
    MED_STATE_DIR: stateDir,
    // The thread's branch is the key of the reviews that it hands off.
    MED_THREAD_KEY: shown.branch,
    MED_THREAD_REPO: worktree,
  });
  // `med` on the agent's PATH is this host's command, with the arguments intact.
  const med = execFileSync("med", ["review", "it's here"], {
    env: { PATH: environment.PATH! },
    encoding: "utf8",
  });
  expect(JSON.parse(med)).toEqual(["review", "it's here"]);

  // The agent changes a file and runs the command in the setup instructions,
  // with its own environment; the guide comes from a file here.
  const instructions = await readFile(
    fileURLToPath(new URL("../../skills/thread-instructions.md", import.meta.url)),
    "utf8",
  );
  const command = /`med review (create [^`]+)`/.exec(instructions)![1]!.replace(/\s+/g, " ");
  expect(command).toBe('create --working --title "<2-4 words>" --guide -');
  await writeFile(join(worktree, "summary.ts"), "export const best = 2;\n");
  const guide = join(worktree, "..", "guide.json");
  await writeFile(
    guide,
    JSON.stringify({
      summary: "The best result is two.",
      segments: [{ title: "Best result", files: ["summary.ts"] }],
    }),
  );
  const printed: string[] = [];
  const run = (words: string[]) =>
    runReviewCommand(words, { environment, home, print: (line) => printed.push(line) });
  await run(["create", "--working", "--title", "Best result", "--guide", guide]);

  // The thread had no review before; the hand-off is its review's version 1,
  // with the change and its guide, linked to the thread's session.
  expect(shown.reviews).toEqual([]);
  const [handedOff] = (await listed(thread)).reviews;
  const saved = (await api<SavedReview>(`/api/reviews/${handedOff!.id}`)).data;
  expect(saved.session).toMatchObject({ agent: "claude", id: session.id });
  expect(saved.iterations).toHaveLength(1);
  expect(saved.totals).toMatchObject({ files: 1, additions: 1, deletions: 1 });
  expect(saved.iterations![0]!.guide?.segments.map((segment) => segment.title)).toEqual([
    "Best result",
  ]);
  // The reader has not opened it: the thread's list says so, for the session
  // rail's dot, until the reader opens its version.
  expect(handedOff!.unread).toBe(true);
  expect((await api(`/api/reviews/${handedOff!.id}/read`, { version: 1 })).status).toBe(200);
  await vi.waitFor(async () => expect((await listed(thread)).reviews[0]!.unread).toBeUndefined());
});

test("med review attaches to the calling thread when MED_THREAD_KEY is stripped (Codex) or a custom --key is passed, and detects CODEX_THREAD_ID / PI_SESSION_ID", async () => {
  const { host, stateDir, home, api, repositoryId, listed } = await fixture();
  const created = await api<{ thread: string }>("/api/threads", {
    repositoryId,
    preset: "claude",
    prompt: "Fix retry backoff",
  });
  expect(created.status).toBe(200);
  const { thread } = created.data;
  const shown = await listed(thread);
  const worktree = shown.checkout!;
  const session = shown.session!;

  const project = join(home, ".claude", "projects", "-fake-repo");
  const fullEnv = await vi.waitFor(
    async () =>
      JSON.parse(await readFile(join(project, `${session.id}.env.json`), "utf8")) as Record<
        string,
        string
      >,
  );
  // Med exports MED_THREAD_SLUG alongside MED_THREAD_KEY so Codex does not strip it.
  expect(fullEnv.MED_THREAD_SLUG).toBe(fullEnv.MED_THREAD_KEY);

  // Simulate Codex stripping MED_THREAD_KEY and the agent passing a custom --key.
  const codexLikeEnv = { ...fullEnv };
  delete codexLikeEnv.MED_THREAD_KEY;
  delete codexLikeEnv.CLAUDE_CODE_SESSION_ID;

  await writeFile(join(worktree, "summary.ts"), "export const best = 3;\n");
  const printed: string[] = [];
  await runReviewCommand(
    ["create", "--working", "--key", "custom-feature-branch", "--title", "Retry backoff"],
    { environment: codexLikeEnv, home, print: (line) => printed.push(line) },
  );

  // Must attach to the calling thread rather than spawning an isolated lone review.
  const reviews = (await listed(thread)).reviews;
  expect(reviews.some((r) => r.title === "Retry backoff")).toBe(true);
  const reviewId = reviews.find((r) => r.title === "Retry backoff")!.id;
  const saved = (await api<SavedReview>(`/api/reviews/${reviewId}`)).data;
  expect(saved.session).toMatchObject({ agent: "claude", id: session.id });

  // Updating title from another Claude session without --session must NOT hijack saved.session.
  await runReviewCommand(["update", "--key", "custom-feature-branch", "--title", "Retry cap"], {
    environment: {
      MED_PORT: String(host.port),
      MED_STATE_DIR: stateDir,
      CLAUDE_CODE_SESSION_ID: "other-session-id-9999",
    },
    home,
    print: () => {},
  });
  const afterUpdate = (await api<SavedReview>(`/api/reviews/${reviewId}`)).data;
  expect(afterUpdate.title).toBe("Retry cap");
  expect(afterUpdate.session).toMatchObject({ agent: "claude", id: session.id });

  // Explicit --no-session must stay unlinked even when MED_THREAD_SLUG is in env.
  const standaloneLines: string[] = [];
  await runReviewCommand(
    [
      "create",
      "--working",
      "--no-session",
      "--key",
      "standalone-review-key",
      "--title",
      "Standalone check",
    ],
    { environment: codexLikeEnv, home, print: (line) => standaloneLines.push(line) },
  );
  const standaloneId = /\b(r_[a-f0-9]{24})\b/.exec(standaloneLines.join("\n"))?.[1];
  expect(standaloneId).toBeTruthy();
  const standaloneSaved = (await api<SavedReview>(`/api/reviews/${standaloneId}`)).data;
  expect(standaloneSaved.session).toBeUndefined();
  expect((await listed(thread)).reviews.some((r) => r.id === standaloneId)).toBe(false);

  // Terminal Codex, Pi, and explicit acp: session detection.
  const codexDetected = await agentSession(undefined, {
    environment: { CODEX_THREAD_ID: "codex-thread-abc" },
    home,
  });
  expect(codexDetected.session).toMatchObject({ agent: "codex", id: "codex-thread-abc" });

  const piDetected = await agentSession(undefined, {
    environment: { PI_SESSION_ID: "pi-session-xyz" },
    home,
  });
  expect(piDetected.session).toMatchObject({ agent: "pi", id: "pi-session-xyz" });

  const acpExplicit = await agentSession("acp:med-acp-123", { environment: {}, home });
  expect(acpExplicit.session).toMatchObject({ agent: "acp", id: "med-acp-123" });
});
