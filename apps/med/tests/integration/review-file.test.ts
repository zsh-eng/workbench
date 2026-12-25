import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { readComments } from "../../src/shared/markdown-comments";
import { cleanUp, clearAgentSession, fixture } from "./review-cli-fixture";

beforeEach(clearAgentSession);
afterEach(cleanUp);

// A review as one Markdown file, through the production host: the file's
// first text, a write from the window, an edit by an agent, and a new version.
describe("a review's file", () => {
  it("is written from the review, takes edits, and keeps the reader's threads in a new version", async () => {
    const f = await fixture();
    const repo = f.repos[0]!;
    const call = async (path: string, body?: unknown) => {
      const response = await fetch(`http://127.0.0.1:${f.host.port}${path}`, {
        ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        headers: { authorization: `Bearer ${f.host.token}`, "content-type": "application/json" },
      });
      return { status: response.status, body: await response.json() };
    };
    const guide = async (name: string, value: unknown) => {
      const path = join(f.root, name);
      await writeFile(path, JSON.stringify(value));
      return path;
    };
    const create = async (guideFile: string) =>
      (await f.saved(
        (
          await f.run(
            "create",
            "--key",
            "one-file",
            "--title",
            "One file for each thread",
            "--repo",
            repo,
            "--working",
            "--no-pr",
            "--no-session",
            "--guide",
            guideFile,
          )
        ).split("\n")[0]!,
      )) as { id: string; targets: { id: string }[]; iterations: { targetIds: string[] }[] };

    await writeFile(join(repo, "other.txt"), "stays\n");
    const saved = await create(
      await guide("one.json", {
        summary: "The store writes one file.",
        segments: [
          {
            title: "The store",
            critical: true,
            summary: "A save writes one thread.",
            files: ["file.txt"],
            comments: [{ file: "file.txt", line: 1, kind: "risk", body: "Check the rename." }],
          },
        ],
      }),
    );
    const id = saved.id;
    const target = saved.iterations[0]!.targetIds[0]!;
    // The reader commented in classic Med before the file was first asked for.
    const noted = await call(`/api/reviews/${id}/targets/${target}/notes`, {
      expectedRevision: 0,
      mutation: { type: "add", note: { path: "file.txt", side: "new", line: 1, text: "Why 0?" } },
    });
    expect(noted.status).toBe(200);

    // The first text: the fields, the guide, a block for each segment, and the threads.
    const first = (await call(`/api/reviews/${id}/file`)).body as {
      text: string;
      hash: string;
      path: string;
      target: string;
      version: number;
    };
    expect(first).toMatchObject({ target, version: 1 });
    expect(first.path).toBe(join(f.stateDir, "review-files", `${id}.md`));
    expect(await readFile(first.path, "utf8")).toBe(first.text);
    expect(first.text).toContain(`---\nreview: ${id}\nversion: 1\nrepo: repo-0\n`);
    expect(first.text).toContain("# One file for each thread\n\nThe store writes one file.\n");
    expect(first.text).toContain(
      "## The store\n\n**Read with care.** A save writes one thread.\n\n```diff\nfile.txt\n```\n",
    );
    expect(first.text).toContain("## Other files\n\n```diff\nother.txt\n```\n");
    const threads = readComments(first.text).threads;
    expect(
      threads.map((thread) => [thread.place, thread.anchor, thread.quote, thread.messages]),
    ).toEqual([
      [
        "block",
        { path: "file.txt", line: 1 },
        "after 0",
        [{ author: "Agent", at: expect.any(String), body: "Risk: Check the rename." }],
      ],
      [
        "block",
        { path: "file.txt", line: 1 },
        "after 0",
        [{ author: "You", at: expect.any(String), body: "Why 0?" }],
      ],
    ]);
    const [agentThread, readerThread] = threads.map((thread) => thread.id);
    // A window that has the text gets no text again.
    expect((await call(`/api/reviews/${id}/file?known=${first.hash}`)).body).toEqual({
      same: true,
      hash: first.hash,
    });

    // The window writes a new text, and names the text that it changes.
    const replied = first.text.replace(
      "Risk: Check the rename.",
      "Risk: Check the rename.\n\n    **You** · now\n    It is one step here.",
    );
    const stale = await call(`/api/reviews/${id}/file`, { text: replied, hash: "0".repeat(32) });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: { code: "stale-review-file" } });
    const written = await call(`/api/reviews/${id}/file`, { text: replied, hash: first.hash });
    expect(written.status).toBe(200);
    expect(written.body.hash).not.toBe(first.hash);
    // An agent edits the file on the disk: the next read has its text.
    const edited = `${replied}\n[^c9]: **Claude** · now\n    A thread that only the agent wrote.\n`;
    await writeFile(first.path, edited);
    const second = (await call(`/api/reviews/${id}/file?known=${written.body.hash}`)).body;
    expect(second.text).toBe(edited);
    // The window's text is old now: its write is refused.
    expect(
      (await call(`/api/reviews/${id}/file`, { text: replied, hash: written.body.hash })).status,
    ).toBe(409);

    // A new version: the file is written again from the new guide. It keeps
    // the threads that a person wrote or answered, each with its id.
    await writeFile(join(repo, "file.txt"), "second\n");
    await create(
      await guide("two.json", {
        summary: "Second hand-off.",
        segments: [{ title: "All of it", files: ["**"] }],
      }),
    );
    const next = (await call(`/api/reviews/${id}/file`)).body;
    expect(next.version).toBe(2);
    expect(next.text).toContain("version: 2\n");
    expect(next.text).toContain("# One file for each thread\n\nSecond hand-off.\n\n## All of it\n");
    expect(next.text).not.toContain("## The store");
    const kept = readComments(next.text).threads;
    expect(kept.map((thread) => [thread.id, thread.place, thread.messages.length])).toEqual([
      [agentThread, "block", 2],
      [readerThread, "block", 1],
      ["c9", "detached", 1],
    ]);
    expect(kept[0]!.messages[1]).toMatchObject({ author: "You", body: "It is one step here." });
    // The saved review's own notes are as they were.
    const notes = (await call(`/api/reviews/${id}/targets/${target}/notes`)).body;
    expect(notes.notes.map((note: { text: string }) => note.text)).toEqual(["Why 0?"]);
  });

  it("answers 404 for a review that the host does not have", async () => {
    const f = await fixture();
    const response = await fetch(
      `http://127.0.0.1:${f.host.port}/api/reviews/r_${"0".repeat(24)}/file`,
      { headers: { authorization: `Bearer ${f.host.token}` } },
    );
    expect(response.status).toBe(404);
  });
});
