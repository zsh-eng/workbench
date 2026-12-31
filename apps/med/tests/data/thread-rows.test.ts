import { describe, expect, test } from "vite-plus/test";
import type { Thread } from "../../src/shared/threads";
import { tabOrder, threadInput, workspaceThread } from "../../src/web/data/threads";
import { findPattern } from "../../src/web/data/search-highlights";
import { overlayAddress } from "../../src/web/data/workspaces";
import { withSentMessages } from "../../src/web/data/agent-inbox";
import type { SessionItem } from "../../src/web/data/session-store";

const thread = (id: string, updatedAt: number, change: Partial<Thread> = {}): Thread => ({
  id,
  kind: "session",
  title: id,
  createdAt: "2026-11-08T00:00:00.000Z",
  updatedAt,
  reviews: [],
  ...change,
});

describe("the sidebar's threads", () => {
  test("list the pinned ones in the order they were pinned, then the newest first", () => {
    const threads = [
      thread("claude-a", 30),
      thread("claude-b", 50, { pinned: 2 }),
      thread("r_000000000000000000000001", 40, { kind: "review" }),
      thread("codex-c", 10, { pinned: 1 }),
    ];
    expect(tabOrder(threads).map((row) => row.id)).toEqual([
      "codex-c",
      "claude-b",
      "r_000000000000000000000001",
      "claude-a",
    ]);
  });

  test("open a session where it works now, whichever repository that is", () => {
    const session = thread("claude-a", 30, {
      session: { agent: "claude", id: "a", cwd: "/work/elevation/src" },
      repository: { id: "elevation", name: "elevation", path: "/work/elevation" },
      checkout: "/work/elevation",
      branch: "tiles",
    });
    expect(threadInput(session)).toEqual({
      kind: "thread",
      threadId: "claude-a",
      title: "claude-a",
      path: "/work/elevation",
      repositoryId: "elevation",
      repository: "elevation",
      branch: "tiles",
    });
    // A session that works outside any checkout opens without a place.
    expect(threadInput(thread("claude-b", 30))).toEqual({
      kind: "thread",
      threadId: "claude-b",
      title: "claude-b",
    });
    expect(workspaceThread({ id: "thread-claude-a", ...threadInput(session) })).toBe("claude-a");
    expect(workspaceThread(undefined)).toBeUndefined();
  });
});

describe("the find bar's pattern", () => {
  const all = (query: string, options = {}) => {
    const pattern = findPattern(query, options);
    return pattern instanceof RegExp
      ? [..."Trail trails TRAIL a.b axb".matchAll(pattern)].map((match) => match[0])
      : pattern;
  };

  test("finds text as typed, any case", () => {
    expect(all("trail")).toEqual(["Trail", "trail", "TRAIL"]);
    expect(all("a.b")).toEqual(["a.b"]);
  });

  test("matches case, whole words, and regular expressions", () => {
    expect(all("trail", { caseSensitive: true })).toEqual(["trail"]);
    expect(all("trail", { wholeWord: true })).toEqual(["Trail", "TRAIL"]);
    expect(all("a.b", { regexp: true })).toEqual(["a.b", "axb"]);
    expect(all("trails?", { regexp: true, wholeWord: true })).toEqual(["Trail", "trails", "TRAIL"]);
  });
});

describe("overlay routes and truncated history", () => {
  test("treats /usage as an overlay address so opening Usage keeps the active thread", () => {
    expect(overlayAddress("/usage")).toBe(true);
    expect(overlayAddress("/dashboards")).toBe(true);
    expect(overlayAddress("/review/claude-a")).toBe(false);
  });

  test("does not splice older delivered Med messages above a truncated session tail", () => {
    const tail: SessionItem[] = [
      {
        kind: "user",
        id: "u-recent",
        at: Date.parse("2026-11-24T10:10:00.000Z"),
        content: [{ type: "text", text: "Recent prompt" }],
      },
      {
        kind: "agent",
        id: "a-recent",
        at: Date.parse("2026-11-24T10:10:05.000Z"),
        text: "Recent reply",
      },
    ];
    const sent = [
      {
        id: "m-old",
        sessionId: "s1",
        agent: "claude" as const,
        text: "Very old prompt from unloaded page",
        noteIds: [],
        attachmentCount: 0,
        createdAt: "2026-11-24T09:00:00.000Z",
        deliveredAt: "2026-11-24T09:00:01.000Z",
        delivery: "delivered" as const,
      },
      {
        id: "m-queued",
        sessionId: "s1",
        agent: "claude" as const,
        text: "Queued follow-up",
        noteIds: [],
        attachmentCount: 0,
        createdAt: "2026-11-24T10:11:00.000Z",
        delivery: "pending" as const,
      },
    ];
    const merged = withSentMessages(tail, sent, { truncated: true });
    expect(merged.map((item) => item.id)).toEqual(["u-recent", "a-recent", "med-m-queued"]);
    // Once all earlier pages load (truncated = false), older delivered messages merge normally.
    const full = withSentMessages(tail, sent, { truncated: false });
    expect(full.map((item) => item.id)).toEqual([
      "med-m-old",
      "u-recent",
      "a-recent",
      "med-m-queued",
    ]);
  });
});

test("a queued follow-up never replaces similar text in the active turn", () => {
  const current: SessionItem = {
    kind: "user",
    id: "prompt",
    at: 10_000,
    content: [{ type: "text", text: "Continue" }],
  };
  const pending = {
    id: "again",
    sessionId: "s",
    agent: "codex" as const,
    text: "Continue",
    noteIds: [],
    attachmentCount: 0,
    createdAt: new Date(10_450).toISOString(),
    delivery: "pending" as const,
    queued: true,
    afterTurn: true,
  };
  expect(withSentMessages([current], [pending])).toMatchObject([
    { id: "prompt", content: current.content },
    { id: "med-again", sent: pending, queued: true },
  ]);
  const taken = {
    ...pending,
    queued: false,
    delivery: "delivered" as const,
    deliveredAt: new Date(10_580).toISOString(),
  };
  const again = { ...current, id: "next", at: 10_550 };
  const merged = withSentMessages([current, again], [taken]);
  expect(merged[0]).toBe(current);
  expect(merged[1]).toMatchObject({ id: "next", sent: taken });
  const earlier = {
    ...current,
    content: [{ type: "text" as const, text: "Continue with the report" }],
  };
  // A short message must not erase part of the earlier prompt while we
  // wait for a new user turn. Rounded timestamps can still match exactly.
  expect(withSentMessages([earlier], [taken])).toMatchObject([earlier, { sent: taken }]);
  // A rounded, exact copy beats a later turn with some of the same words.
  const later = { ...earlier, id: "later", at: 11_000 };
  const separate = withSentMessages([current, later], [taken]);
  expect(separate[0]).toMatchObject({ id: "prompt", sent: taken });
  expect(separate[1]).toBe(later);
  for (const text of [
    "Continue\n\nDo not deploy.",
    "Continue\n\n## Notes\n\nDo not deploy.",
    "Continue\n\n---\n\nDo not deploy.",
    "Do not Continue",
  ]) {
    const more = { ...later, content: [{ type: "text" as const, text }] };
    expect(withSentMessages([current, more], [taken])[1]).toBe(more);
    expect(withSentMessages([more], [taken])).toContain(more);
  }
  const distant = { ...again, at: 100_000 };
  expect(withSentMessages([current, distant], [taken])).toMatchObject([
    { id: "prompt", sent: taken },
    distant,
  ]);
  expect(withSentMessages([earlier], [pending])).toMatchObject([
    earlier,
    { id: "med-again", sent: pending },
  ]);
});

test("only generated context or a known batch can extend the text of a receipt", () => {
  const at = new Date(25_000).toISOString();
  const sent = {
    id: "m",
    sessionId: "s",
    agent: "codex" as const,
    text: "Continue",
    noteIds: [],
    attachmentCount: 0,
    createdAt: at,
    deliveredAt: at,
    delivery: "delivered" as const,
  };
  const copy = (text: string): SessionItem => ({
    kind: "user",
    id: "u",
    at: 25_020,
    content: [{ type: "text", text }],
  });
  const next = { ...sent, id: "n", text: "Use tags." };
  const batched = copy("Continue\n\n---\n\nUse tags.");
  expect(withSentMessages([batched], [sent, next])).toMatchObject([
    { id: "u", sent },
    { sent: next },
  ]);
  const table = { ...sent, attachmentCount: 1 };
  const attached = copy("Continue\n\n## Table\n\nHigh water");
  expect(withSentMessages([attached], [table])).toMatchObject([{ id: "u", sent: table }]);
  const rounded = { ...attached, at: 24_900 };
  const notes = copy("Continue\n\n## Notes\n\nDo not deploy.");
  expect(withSentMessages([rounded, notes], [table])[1]).toBe(notes);
  const comment = { ...sent, noteIds: ["n"] };
  const note = copy("Continue\n\n# Comments on files\n\nReview this.");
  expect(withSentMessages([note], [comment])).toMatchObject([{ id: "u", sent: comment }]);
  const common = "The same prefix ".repeat(10);
  const different = copy(common + "B");
  expect(withSentMessages([different], [{ ...sent, text: common + "A" }])).toContain(different);
});

describe("screenshot-only messages", () => {
  const at = 34_000;
  const sent = {
    id: "e",
    sessionId: "s",
    agent: "claude" as const,
    text: "",
    noteIds: [],
    attachmentCount: 0,
    imageCount: 1,
    createdAt: new Date(at).toISOString(),
    delivery: "delivered" as const,
  };
  const user = (text: string): SessionItem => ({
    kind: "user",
    id: "u",
    at,
    content: [{ type: "text", text }],
  });
  const native: SessionItem = {
    kind: "user",
    id: "p",
    at,
    content: [{ type: "image", mimeType: "image/png", data: "cG5n" }],
  };
  test("uses the transcript thumbnail without a duplicate, with text left alone", () => {
    const items = withSentMessages([user("Before"), native], [sent]);
    expect(items).toMatchObject([{ id: "u" }, { ...native, sent }]);
    expect(withSentMessages([{ ...native, at: at + 10000 }], [sent])).toHaveLength(2);
    expect(
      withSentMessages(
        [{ ...native, content: [...native.content, { type: "text", text: "Another" }] }],
        [sent],
      ),
    ).toHaveLength(2);
    expect(withSentMessages([native], [{ ...sent, delivery: "pending" }])).toHaveLength(2);
  });
  test("recognizes only the saved image prompt with its own file name", () => {
    const message = { ...sent, imageFile: "first.png" };
    const prompt =
      "## Images\n\nThe user attached an image. Open it to see it:\n\n- /state/images/first.png";
    expect(withSentMessages([user(prompt)], [message])).toMatchObject([
      { id: "u", content: [{ type: "text", text: "1 image" }], sent: message },
    ]);
    for (const other of [
      prompt.replace("first", "second"),
      prompt + ".old",
      prompt + "\n\n---\n\nAnother request",
      "Earlier " + prompt,
    ]) {
      expect(withSentMessages([user(other)], [message])).toHaveLength(2);
    }
  });
});
