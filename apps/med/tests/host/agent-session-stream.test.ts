import { afterEach, expect, test, vi } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent } from "../../src/shared/agent-session";
import { startHost, type RunningHost } from "../../src/host/server";
import { createSessionStore } from "../../src/web/data/session-store";
import {
  followSession,
  keptPages,
  prependPage,
  type SessionStreamState,
} from "../../src/web/data/session-stream";
import { readServerEvents } from "../../src/web/data/sse";

const directories: string[] = [];
const hosts: RunningHost[] = [];
const streams: AbortController[] = [];
afterEach(async () => {
  for (const stream of streams.splice(0)) stream.abort();
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
  vi.unstubAllEnvs();
});

const session = "5f0c2a8e-1111-4222-8333-944455556666";
const at = (second: number) => `2026-10-10T09:00:${String(second).padStart(2, "0")}.000Z`;
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const assistant = (second: number, uuid: string, block: unknown, stop = "tool_use") => ({
  type: "assistant",
  timestamp: at(second),
  uuid,
  message: { id: uuid, role: "assistant", stop_reason: stop, content: [block] },
});
const user = (second: number, content: unknown, uuid = `u${second}`) => ({
  type: "user",
  timestamp: at(second),
  uuid,
  message: { role: "user", content },
});

async function fixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "med session stream ")));
  directories.push(directory);
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  const home = join(directory, "home");
  const project = join(home, ".claude", "projects", "-work-repo");
  await mkdir(join(project, session, "subagents"), { recursive: true });
  vi.stubEnv("MED_HOME_DIR", home);
  const host = await startHost({
    repo,
    repos: [repo],
    stateDir: join(directory, "state"),
    port: 0,
  });
  hosts.push(host);
  const api = (path: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${host.port}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${host.token}`, "content-type": "application/json" },
    });
  const saved = (await (
    await api("/api/reviews", {
      method: "POST",
      body: JSON.stringify({
        title: "Format durations",
        targets: [{ repo, comparison: { kind: "working" } }],
        session: { agent: "claude", id: session, cwd: repo },
      }),
    })
  ).json()) as { id: string };
  // The browser's own client, with the host's token.
  const fetcher = ((path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${host.token}`);
    return fetch(`http://127.0.0.1:${host.port}${path}`, { ...init, headers });
  }) as typeof fetch;
  return {
    api,
    fetcher,
    saved,
    transcript: join(project, `${session}.jsonl`),
    subagents: join(project, session, "subagents"),
  };
}

/** Reads a session stream and waits for the events that a check needs. */
function listen(response: Response) {
  const received: { event: string; events: SessionEvent[]; idle: boolean }[] = [];
  const controller = new AbortController();
  streams.push(controller);
  void readServerEvents(
    response.body!,
    (event) => received.push({ event: event.event, ...JSON.parse(event.data) }),
    controller.signal,
    4 * 1024 * 1024,
  ).catch(() => {});
  return received;
}

test("a review's agent session streams its transcript, then new lines and subagents", async () => {
  const { api, transcript, subagents } = await fixture();
  await writeFile(
    transcript,
    line({
      type: "user",
      timestamp: at(0),
      cwd: "/work/repo",
      message: { role: "user", content: "Format the durations." },
    }) +
      line(
        assistant(2, "a1", {
          type: "tool_use",
          id: "test",
          name: "Bash",
          input: { command: "bun test", description: "Run the tests" },
        }),
      ),
  );
  const response = await api(`/api/sessions/claude-${session}/events`);
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const received = listen(response);
  await vi.waitFor(() => expect(received[0]?.event).toBe("reset"));
  expect(received[0]!.idle).toBe(false);
  expect(received[0]!.events.map((event) => event.update.sessionUpdate)).toEqual([
    "user_message_chunk",
    "tool_call",
  ]);
  // The command reaches the browser; the rest of the tool's input does not.
  expect(received[0]!.events[1]!.update).toMatchObject({ rawInput: { command: "bun test" } });

  await appendFile(
    transcript,
    line({
      type: "user",
      timestamp: at(3),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "test", content: "7 pass" }],
      },
    }) +
      line(
        assistant(4, "a2", {
          type: "tool_use",
          id: "agent",
          name: "Agent",
          input: { description: "Check the edge cases", prompt: "…" },
        }),
      ),
  );
  await writeFile(
    join(subagents, "agent-sub1.jsonl"),
    line(assistant(5, "s1", { type: "text", text: "Zero rounds to 0 min." }, "end_turn")),
  );
  await appendFile(
    transcript,
    line({
      type: "user",
      timestamp: at(6),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "agent", content: "Done" }],
      },
      toolUseResult: { status: "completed", agentId: "sub1" },
    }) +
      line(
        assistant(7, "a3", { type: "text", text: "Durations now read as minutes." }, "end_turn"),
      ),
  );
  await vi.waitFor(
    () => {
      const updates = received.slice(1).flatMap((part) => part.events);
      expect(updates).toContainEqual(
        expect.objectContaining({
          update: expect.objectContaining({ toolCallId: "test", status: "completed" }),
        }),
      );
      expect(updates).toContainEqual(
        expect.objectContaining({
          update: expect.objectContaining({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Zero rounds to 0 min." },
            _meta: { med: { parentToolCallId: "agent", endsTurn: true } },
          }),
        }),
      );
      expect(received.at(-1)!.idle).toBe(true);
    },
    { timeout: 5000 },
  );
});

test("a second stream of a session starts with its updates so far, without tool images", async () => {
  const { api, transcript } = await fixture();
  await writeFile(
    transcript,
    line({
      type: "user",
      timestamp: at(0),
      cwd: "/work/repo",
      message: { role: "user", content: "Check the page." },
    }) +
      line(
        assistant(1, "a1", {
          type: "tool_use",
          id: "shot",
          name: "Bash",
          input: { command: "bun run screenshot" },
        }),
      ),
  );
  const events = `/api/sessions/claude-${session}/events`;
  const first = listen(await api(events));
  await vi.waitFor(() => expect(first[0]?.event).toBe("reset"));
  await appendFile(
    transcript,
    line({
      type: "user",
      timestamp: at(2),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "shot",
            content: [
              { type: "text", text: "Saved the screenshot." },
              { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBOR" } },
            ],
          },
        ],
      },
    }),
  );
  const completed = expect.objectContaining({
    update: expect.objectContaining({ toolCallId: "shot", status: "completed" }),
  });
  await vi.waitFor(
    () => expect(first.slice(1).flatMap((part) => part.events)).toContainEqual(completed),
    {
      timeout: 5000,
    },
  );

  // As when the thread shows again: the first view has every update so far.
  const second = listen(await api(events));
  await vi.waitFor(() => expect(second[0]?.event).toBe("reset"));
  const updates = second[0]!.events.map((event) => event.update);
  expect(updates.map((update) => update.sessionUpdate)).toEqual([
    "user_message_chunk",
    "tool_call",
    "tool_call_update",
  ]);
  // The thread shows a tool's text; its images stay on this computer.
  expect(updates[2]).toMatchObject({
    content: [{ type: "content", content: { type: "text", text: "Saved the screenshot." } }],
  });

  await appendFile(
    transcript,
    line(assistant(3, "a2", { type: "text", text: "The page looks right." }, "end_turn")),
  );
  await vi.waitFor(
    () => {
      for (const stream of [first, second])
        expect(stream.slice(1).flatMap((part) => part.events)).toContainEqual(
          expect.objectContaining({
            update: expect.objectContaining({ sessionUpdate: "agent_message_chunk" }),
          }),
        );
    },
    { timeout: 5000 },
  );
});

test("a kept thread's next stream takes only the updates after the ones it has", async () => {
  const { transcript, fetcher } = await fixture();
  await writeFile(
    transcript,
    line({
      type: "user",
      timestamp: at(0),
      cwd: "/work/repo",
      message: { role: "user", content: "Format the durations." },
    }) + line(assistant(1, "a1", { type: "text", text: "Durations read as minutes." }, "end_turn")),
  );
  const store = createSessionStore();
  const requests: string[] = [];
  const watched = ((path: string, init?: RequestInit) => {
    requests.push(path);
    return fetcher(path, init);
  }) as typeof fetch;
  // Follows the session until its thread is live, as a pane that shows it.
  const follow = async () => {
    const controller = new AbortController();
    streams.push(controller);
    await new Promise<void>((live) =>
      followSession(
        `claude-${session}`,
        store,
        (state) => state.status === "live" && live(),
        controller.signal,
        watched,
      ),
    );
    return controller;
  };
  (await follow()).abort();
  const first = store.getSnapshot().items;
  expect(first.map((item) => item.kind)).toEqual(["user", "agent"]);

  await appendFile(
    transcript,
    line(assistant(2, "a2", { type: "text", text: "Zero rounds to 0 min." }, "end_turn")),
  );
  await follow();
  // The stream names what the thread has; the thread keeps its items and
  // adds the new reply.
  expect(requests[1]).toMatch(/\/events\?feed=[\w-]+&count=\d+$/);
  await vi.waitFor(() =>
    expect(store.getSnapshot().items.map((item) => item.kind)).toEqual(["user", "agent", "agent"]),
  );
  expect(store.getSnapshot().items[0]).toBe(first[0]);
});

test("a stream that comes back to an unread follower gets only the updates after its count", async () => {
  const { api, transcript } = await fixture();
  await writeFile(
    transcript,
    line(user(0, "Format the durations.")) +
      line(assistant(1, "a1", { type: "text", text: "Durations read as minutes." }, "end_turn")),
  );
  const path = `/api/sessions/claude-${session}/events`;
  const closed = new AbortController();
  const first = listen(await api(path, { signal: closed.signal }));
  await vi.waitFor(() => expect(first.some((entry) => entry.event === "reset")).toBe(true));
  const reset = first.find((entry) => entry.event === "reset") as (typeof first)[number] & {
    feed: string;
  };
  closed.abort();
  // The follower has no stream now; the transcript grows while nobody reads it.
  await appendFile(
    transcript,
    line(assistant(2, "a2", { type: "text", text: "Zero rounds to 0 min." }, "end_turn")),
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
  const again = listen(await api(`${path}?feed=${reset.feed}&count=${reset.events.length}`));
  await vi.waitFor(() =>
    expect(again.flatMap((entry) => entry.events).map((event) => event.update)).toEqual([
      expect.objectContaining({ sessionUpdate: "agent_message_chunk" }),
    ]),
  );
  expect(again[0]).toMatchObject({ event: "reset", resumed: true, events: [] });
});

test("a session that Med does not list, or one without a transcript, is not found", async () => {
  const { api } = await fixture();
  expect((await api(`/api/sessions/claude-other-session/events`)).status).toBe(404);
  const missing = await api(`/api/sessions/claude-${session}/events`);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ error: { code: "transcript-not-found" } });
});

test("a long session's first view is its last few screens, and the turns before it page back", async () => {
  const { api, transcript } = await fixture();
  const reply = "y".repeat(1_000);
  await writeFile(
    transcript,
    Array.from(
      { length: 400 },
      (_, index) =>
        line(user(0, `Prompt ${index}`, `p${index}`)) +
        line(assistant(1, `r${index}`, { type: "text", text: reply }, "end_turn")),
    ).join(""),
  );
  const received = listen(await api(`/api/sessions/claude-${session}/events`));
  await vi.waitFor(() => expect(received[0]?.event).toBe("reset"));
  const first = received[0] as unknown as { truncated: boolean; start: number };
  // Its last turns fill the screens; the first view does not read 8 MiB.
  expect(first.truncated).toBe(true);
  expect((await stat(transcript)).size - first.start).toBeLessThanOrEqual(256 * 1024);
  const shown = JSON.stringify(received[0]!.events);
  expect(shown).toContain('"Prompt 399"');
  expect(shown).not.toContain('"Prompt 0"');
  const page = (await (
    await api(`/api/sessions/claude-${session}/page?before=${first.start}`)
  ).json()) as { events: SessionEvent[]; start: number };
  expect(page.start).toBe(0);
  expect(JSON.stringify(page.events)).toContain('"Prompt 0"');
});

test("a long session pages back from its tail, and its prompts form a turn index", async () => {
  const { api, fetcher, transcript } = await fixture();
  // The early call's result comes after 8.5 MB of tool output, in the tail.
  // Work folds into one row, so this first view reads all 8 MiB.
  const filler = "x".repeat(10_000);
  await writeFile(
    transcript,
    line(user(0, "First prompt")) +
      line(
        assistant(1, "a1", {
          type: "tool_use",
          id: "early",
          name: "Bash",
          input: { command: "bun run build", description: "Build" },
        }),
      ) +
      Array.from(
        { length: 850 },
        (_, index) =>
          line(
            assistant(2, `f${index}`, {
              type: "tool_use",
              id: `f${index}`,
              name: "Bash",
              input: { command: "cat log", description: "Read the log" },
            }),
          ) +
          line(
            user(
              2,
              [{ type: "tool_result", tool_use_id: `f${index}`, content: filler }],
              `o${index}`,
            ),
          ),
      ).join("") +
      line(user(3, [{ type: "tool_result", tool_use_id: "early", content: "built" }])) +
      line(user(4, "Second prompt")) +
      line(assistant(5, "a2", { type: "text", text: "Done." }, "end_turn")),
  );
  const received = listen(await api(`/api/sessions/claude-${session}/events`));
  await vi.waitFor(() => expect(received[0]?.event).toBe("reset"));
  const first = received[0] as unknown as { truncated: boolean; start: number };
  expect(first.truncated).toBe(true);
  expect(first.start).toBeGreaterThan(0);
  const tail = () => received.flatMap((part) => part.events.map((event) => event.update));
  // The result goes to the browser, which keeps it until the page with its call.
  await vi.waitFor(() =>
    expect(tail()).toContainEqual(
      expect.objectContaining({ sessionUpdate: "tool_call_update", toolCallId: "early" }),
    ),
  );
  expect(JSON.stringify(tail())).not.toContain("First prompt");

  // The first view comes in parts, and the browser's thread takes it in one step.
  expect((received[0] as unknown as { parts: number }).parts).toBeGreaterThan(1);
  const store = createSessionStore();
  const counts: number[] = [];
  store.subscribe(() => counts.push(store.getSnapshot().items.length));
  const browser = new AbortController();
  streams.push(browser);
  const states: SessionStreamState[] = [];
  void followSession(
    `claude-${session}`,
    store,
    (state) => states.push(state),
    browser.signal,
    fetcher,
  );
  await vi.waitFor(() => expect(store.getSnapshot().items.length).toBeGreaterThan(700));
  expect(new Set(counts.filter((count) => count > 0))).toEqual(
    new Set([store.getSnapshot().items.length]),
  );

  const page = (await (
    await api(`/api/sessions/claude-${session}/page?before=${first.start}`)
  ).json()) as { events: SessionEvent[]; start: number };
  expect(page.start).toBe(0);
  expect(page.events.slice(0, 2).map((event) => event.update)).toMatchObject([
    { sessionUpdate: "user_message_chunk", content: { text: "First prompt" } },
    { sessionUpdate: "tool_call", toolCallId: "early", title: "Build" },
  ]);

  // The thread keeps the earlier page when its stream opens again, as when a
  // hidden thread shows: the stream resumes the thread rather than replace it.
  prependPage(store, page);
  const size = store.size();
  const generation = states.at(-1)?.generation;
  browser.abort();
  const again = new AbortController();
  streams.push(again);
  const resumed: SessionStreamState[] = [];
  void followSession(
    `claude-${session}`,
    store,
    (state) => resumed.push(state),
    again.signal,
    fetcher,
  );
  await vi.waitFor(() => expect(resumed.at(-1)?.status).toBe("live"));
  expect(store.size()).toBe(size);
  expect(JSON.stringify(store.getSnapshot().items)).toContain("First prompt");
  expect(resumed.at(-1)?.generation).toBe(generation);
  expect(keptPages(store)).toEqual({ generation, start: 0 });

  const turns = (await (await api(`/api/sessions/claude-${session}/turns`)).json()) as {
    turns: { offset: number; text: string }[];
  };
  expect(turns.turns.map((turn) => turn.text)).toEqual(["First prompt", "Second prompt"]);
  expect(turns.turns[0]!.offset).toBe(0);
  expect(turns.turns[1]!.offset).toBeGreaterThan(first.start);
  // The index grows with the transcript.
  await appendFile(transcript, line(user(6, "Third prompt")));
  const more = (await (await api(`/api/sessions/claude-${session}/turns`)).json()) as {
    turns: { text: string }[];
  };
  expect(more.turns.map((turn) => turn.text)).toEqual([
    "First prompt",
    "Second prompt",
    "Third prompt",
  ]);
  // Another agent reads the session from its transcript's path.
  expect(await (await api(`/api/sessions/claude-${session}/transcript`)).json()).toEqual({
    path: transcript,
  });
});
