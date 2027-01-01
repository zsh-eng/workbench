import { describe, expect, it } from "vite-plus/test";
import type { Thread } from "@/shared/threads";
import type { SessionSnapshot } from "@/web/data/session-store";
import {
  linkedPullsOf,
  parseUnifiedPatchToDiffFiles,
  safeHttpUrl,
  sessionSnapshotToStreamStore,
  threadsToSidebarItems,
  threadToSidebarItem,
} from "@/v2/app/daemon-adapter";
import {
  agentCommentsReducer,
  githubReviewReducer,
  type AgentCommentThread,
  type GitHubReviewState,
} from "@/v2/behaviors/comments";
import { languageOf, parseMarkdown, textOf, type MarkdownElement } from "@/v2/behaviors/markdown";
import {
  computeVirtualWindow,
  createScrollAnchorState,
  findMatchesBackward,
  scrollAnchorReducer,
} from "@/v2/behaviors/scroll-anchor";
import {
  archivableRecent,
  createSidebarListState,
  selectSidebarSections,
  sidebarListReducer,
  type SidebarItem,
} from "@/v2/behaviors/sidebar-list";
import { type SessionTurn } from "@/v2/behaviors/stream-store";
import {
  findInTurn,
  foldTurn,
  groupCommands,
  formatWorked,
  relativeTime,
  replyIndex,
} from "@/v2/behaviors/turn-work";
import {
  createTokenInputState,
  detectTrigger,
  filterTriggerOptions,
  serializeTokenInput,
  tokenInputReducer,
  type TriggerOption,
} from "@/v2/behaviors/token-input";

describe("v2 sidebar-list behavior (pin + drag-and-drop)", () => {
  const seed: SidebarItem[] = [
    {
      id: "a",
      title: "Alpha",
      repoId: "r1",
      repoName: "workbench",
      pinned: true,
      unread: false,
      activity: "idle",
      updatedAt: 3,
    },
    {
      id: "b",
      title: "Beta",
      repoId: "r1",
      repoName: "workbench",
      pinned: false,
      unread: true,
      activity: "working",
      updatedAt: 2,
    },
    {
      id: "c",
      title: "Gamma",
      repoId: "r2",
      repoName: "ledger",
      pinned: false,
      unread: false,
      activity: "idle",
      updatedAt: 1,
    },
  ];

  it("supports pinning, drag-and-drop across sections, and reordering", () => {
    let state = createSidebarListState(seed, "a");
    // Drag "c" before "a" in pinned section -> becomes pinned and first.
    state = sidebarListReducer(state, {
      type: "reorder",
      draggedId: "c",
      overId: "a",
      placement: "before",
      targetSection: "pinned",
    });

    const sections = selectSidebarSections(state);
    expect(sections.pinned.map((i) => i.id)).toEqual(["c", "a"]);
    expect(sections.flat.map((i) => i.id)).toEqual(["b"]);

    // Selecting unread row clears unread flag.
    state = sidebarListReducer(state, { type: "select", id: "b" });
    expect(state.items.find((i) => i.id === "b")?.unread).toBe(false);
  });
});

describe("v2 token-input behavior", () => {
  const catalog: TriggerOption[] = [
    { id: "f1", kind: "file", value: "src/app.ts", label: "app.ts" },
    { id: "n1", kind: "note", value: "Notes/RFC.md", label: "RFC.md" },
    { id: "b1", kind: "branch", value: "feat/v2", label: "feat/v2" },
    { id: "c1", kind: "command", value: "review", label: "/review" },
  ];

  it("detects triggers including paths/branches with /, keeps token IDs unique, and supports 1-delete + Cmd+A", () => {
    expect(detectTrigger("Check @Notes/rf")).toEqual({
      char: "@",
      query: "Notes/rf",
      startOffset: 6,
    });
    expect(detectTrigger("Diff #feat/v2")).toEqual({
      char: "#",
      query: "feat/v2",
      startOffset: 5,
    });
    let state = createTokenInputState();
    state = tokenInputReducer(state, { type: "set-draft", text: "Check @Notes/rf" });
    const matches = filterTriggerOptions(state.trigger, catalog);
    expect(matches.map((m) => m.id)).toEqual(["n1"]);

    state = tokenInputReducer(state, {
      type: "insert-token",
      option: matches[0]!,
      fromTrigger: true,
    });
    expect(state.trigger).toBeNull();
    expect(serializeTokenInput(state).text).toBe("Check @Notes/RFC.md");

    // Monotonic IDs prevent duplicate React keys after deleting an earlier token.
    state = tokenInputReducer(state, { type: "insert-token", option: catalog[0]! });
    const firstId = state.segments.find((s) => s.type === "token")!.token.id;
    state = tokenInputReducer(state, { type: "remove-token", id: firstId });
    state = tokenInputReducer(state, { type: "insert-token", option: catalog[0]! });
    const tokenIds = state.segments.filter((s) => s.type === "token").map((s) => s.token.id);
    expect(new Set(tokenIds).size).toBe(tokenIds.length);

    // Single-press Backspace immediately deletes the preceding token (even with trailing draftText).
    const countBefore = state.segments.length;
    state = tokenInputReducer(state, { type: "set-draft", text: "keep" });
    state = tokenInputReducer(state, { type: "backspace-at-start" });
    expect(state.segments).toHaveLength(countBefore - 1);
    expect(state.draftText).toBe("keep");
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.segments).toHaveLength(countBefore);

    // Backspace across a trailing text segment merges and trims cleanly.
    let textMerge = createTokenInputState();
    textMerge = tokenInputReducer(textMerge, { type: "set-draft", text: "alpha" });
    textMerge = tokenInputReducer(textMerge, { type: "insert-token", option: catalog[0]! });
    textMerge = tokenInputReducer(textMerge, { type: "backspace-at-start" });
    textMerge = tokenInputReducer(textMerge, { type: "backspace-at-start" });
    expect(textMerge.segments).toHaveLength(0);
    expect(textMerge.draftText).toBe("alph");

    // Cmd+A select-all + Backspace/replace-all clears tokens and text together, undoable via Cmd+Z.
    state = tokenInputReducer(state, { type: "set-draft", text: "tail" });
    state = tokenInputReducer(state, { type: "select-all" });
    expect(state.allSelected).toBe(true);
    state = tokenInputReducer(state, { type: "backspace-at-start" });
    expect(state.allSelected).toBe(false);
    expect(state.segments).toHaveLength(0);
    expect(state.draftText).toBe("");
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.segments).toHaveLength(countBefore);
    expect(state.draftText).toBe("tail");
    state = tokenInputReducer(state, { type: "select-all" });
    state = tokenInputReducer(state, { type: "replace-all", text: "fresh" });
    expect(state.segments).toHaveLength(0);
    expect(state.draftText).toBe("fresh");
  });

  it("supports Cmd+Z undo and Cmd+Shift+Z redo across text and tokens", () => {
    let state = createTokenInputState();
    state = tokenInputReducer(state, { type: "set-draft", text: "Review" });
    state = tokenInputReducer(state, { type: "set-draft", text: "Review " });
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "@" });
    state = tokenInputReducer(state, {
      type: "insert-token",
      option: catalog[0]!,
      fromTrigger: true,
    });
    expect(serializeTokenInput(state).text).toBe("Review @src/app.ts");
    expect(state.segments.filter((s) => s.type === "token")).toHaveLength(1);

    // Type trailing text, then undo trailing text, then undo token insertion cleanly without dangling "@".
    state = tokenInputReducer(state, { type: "set-draft", text: "now" });
    expect(serializeTokenInput(state).text).toBe("Review @src/app.ts now");

    state = tokenInputReducer(state, { type: "undo" });
    expect(serializeTokenInput(state).text).toBe("Review @src/app.ts");
    expect(state.draftText).toBe("");

    state = tokenInputReducer(state, { type: "undo" });
    expect(state.segments).toHaveLength(0);
    expect(state.draftText).toBe("Review ");
    expect(state.trigger).toBeNull();

    // Redo restores the token and then the trailing text.
    state = tokenInputReducer(state, { type: "redo" });
    expect(serializeTokenInput(state).text).toBe("Review @src/app.ts");
    state = tokenInputReducer(state, { type: "redo" });
    expect(serializeTokenInput(state).text).toBe("Review @src/app.ts now");

    // Deleting a token via remove-token is undoable.
    const tokenId = state.segments.find((s) => s.type === "token")!.token.id;
    state = tokenInputReducer(state, { type: "remove-token", id: tokenId });
    expect(state.segments.filter((s) => s.type === "token")).toHaveLength(0);
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.segments.filter((s) => s.type === "token")).toHaveLength(1);
  });

  it("toggles and swaps triggers idempotently without spamming @@@", () => {
    let state = createTokenInputState([], "Inspect");
    // First click opens "@" trigger.
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "@" });
    expect(state.draftText).toBe("Inspect @");
    expect(state.trigger?.char).toBe("@");

    // Second click on "@" dismisses and removes the lone "@" instead of appending "@@".
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "@" });
    expect(state.draftText).toBe("Inspect ");
    expect(state.trigger).toBeNull();

    // Opening "@" then clicking "#" swaps cleanly to "#".
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "@" });
    expect(state.draftText).toBe("Inspect @");
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "#" });
    expect(state.draftText).toBe("Inspect #");
    expect(state.trigger?.char).toBe("#");

    // Pressing Escape leaves "#", clicking "@" reuses/swaps it without duplicating.
    state = tokenInputReducer(state, { type: "dismiss-trigger" });
    expect(state.trigger).toBeNull();
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "@" });
    expect(state.draftText).toBe("Inspect @");
    expect(state.trigger?.char).toBe("@");

    // Undoing after toggle-trigger restores prior draft cleanly and clears stale redo stack.
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.draftText).toBe("Inspect #");
    state = tokenInputReducer(state, { type: "toggle-trigger", char: "/" });
    expect(state.future).toHaveLength(0);
    expect(state.draftText).toBe("Inspect /");
  });

  it("handles empty clear, mid-string edits, and same-length replacements in undo history", () => {
    // Clearing an already-empty buffer without resetHistory preserves past undo entries.
    let state = createTokenInputState([], "hello");
    state = tokenInputReducer(state, { type: "set-draft", text: "" });
    expect(state.past.length).toBeGreaterThan(0);
    state = tokenInputReducer(state, { type: "clear" });
    expect(state.past.length).toBeGreaterThan(0);
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.draftText).toBe("hello");

    // Same-length replacement (e.g. pasting over selected text) records an undo boundary.
    state = tokenInputReducer(state, { type: "set-draft", text: "world", caret: 5 });
    state = tokenInputReducer(state, { type: "undo" });
    expect(state.draftText).toBe("hello");

    // Mid-string typing before trailing space does not snapshot every single character.
    state = createTokenInputState([], "ab ");
    state = tokenInputReducer(state, { type: "set-draft", text: "axb ", caret: 2 });
    const depthAfterFirst = state.past.length;
    state = tokenInputReducer(state, { type: "set-draft", text: "axyb ", caret: 3 });
    expect(state.past.length).toBe(depthAfterFirst);
  });
});

describe("v2 scroll-anchor behaviors", () => {
  it("never auto-pins scroll on stream append and searches backward from bottom by default", () => {
    let anchor = createScrollAnchorState();
    anchor = scrollAnchorReducer(anchor, {
      type: "user-scroll",
      metrics: { scrollTop: 120, scrollHeight: 1000, clientHeight: 400 },
    });
    expect(anchor.atBottom).toBe(false);
    expect(anchor.lastScrollTop).toBe(120);

    // Stream appends new height: scrollTop stays preserved and unseenBelow increments.
    anchor = scrollAnchorReducer(anchor, {
      type: "stream-appended",
      metrics: { scrollTop: 120, scrollHeight: 1300, clientHeight: 400 },
    });
    expect(anchor.lastScrollTop).toBe(120);
    expect(anchor.unseenBelow).toBe(1);

    // Backward-first find returns newest turn first.
    const matches = findMatchesBackward(
      [
        { id: "t1", text: "alpha first" },
        { id: "t2", text: "beta" },
        { id: "t3", text: "alpha newest" },
      ],
      "alpha",
    );
    expect(matches.map((m) => m.turnId)).toEqual(["t3", "t1"]);

    // Virtual window slice check.
    const win = computeVirtualWindow([100, 100, 100, 100, 100], 200, 150, 0);
    expect(win).toEqual({ startIndex: 1, endIndex: 3, topSpacer: 100, bottomSpacer: 100 });
  });
});

describe("v2 separated comments", () => {
  it("keeps local agent comments and connector-gated GitHub reviews strictly separate", () => {
    let agent: readonly AgentCommentThread[] = [];
    agent = agentCommentsReducer(agent, {
      type: "add-draft",
      id: "c1",
      path: "src/a.ts",
      line: 10,
      body: "Check edge case",
      createdAt: "14:00",
    });
    expect(agent[0]?.status).toBe("draft");
    agent = agentCommentsReducer(agent, { type: "send-to-agent" });
    expect(agent[0]?.status).toBe("sent");
    agent = agentCommentsReducer(agent, {
      type: "agent-reply",
      threadId: "c1",
      replyId: "r1",
      agentName: "Claude",
      body: "Fixed!",
      createdAt: "14:01",
    });
    expect(agent[0]?.status).toBe("replied");

    // Disconnected GitHub connector refuses remote comment mutations.
    let gh: GitHubReviewState = {
      connectorReady: false,
      host: "github.enterprise.corp",
      viewerLogin: "zsheng",
      threads: [],
    };
    gh = githubReviewReducer(gh, {
      type: "add-pending",
      id: "g1",
      prNumber: 418,
      path: "src/a.ts",
      line: 10,
      body: "Remote note",
      createdAt: "14:02",
    });
    expect(gh.threads).toHaveLength(0);

    // Once connected, pending comments batch and submit cleanly.
    gh = githubReviewReducer(gh, { type: "set-connector", ready: true, viewerLogin: "zsheng" });
    gh = githubReviewReducer(gh, {
      type: "add-pending",
      id: "g1",
      prNumber: 418,
      path: "src/a.ts",
      line: 10,
      body: "Remote note",
      createdAt: "14:02",
    });
    expect(gh.threads[0]?.state).toBe("pending");
    gh = githubReviewReducer(gh, { type: "submit-review", event: "APPROVE", submittedAt: "14:03" });
    expect(gh.threads[0]?.state).toBe("submitted");
    expect(gh.lastSubmitted).toEqual({ event: "APPROVE", count: 1, at: "14:03" });

    // Resolving and reopening a draft agent comment preserves its draft status.
    agent = agentCommentsReducer(agent, {
      type: "add-draft",
      id: "c2",
      path: "src/b.ts",
      line: 5,
      body: "Draft note",
      createdAt: "14:02",
    });
    agent = agentCommentsReducer(agent, { type: "toggle-resolve", threadId: "c2" });
    expect(agent[1]?.status).toBe("resolved");
    agent = agentCommentsReducer(agent, { type: "toggle-resolve", threadId: "c2" });
    expect(agent[1]?.status).toBe("draft");

    // Pending GitHub comments cannot be resolved until submitted, so they are never dropped.
    gh = githubReviewReducer(gh, {
      type: "add-pending",
      id: "g2",
      prNumber: 418,
      path: "src/b.ts",
      line: 7,
      body: "Pending note",
      createdAt: "14:04",
    });
    gh = githubReviewReducer(gh, { type: "toggle-resolve", threadId: "g2" });
    expect(gh.threads.find((t) => t.id === "g2")?.state).toBe("pending");
  });

  it("terminates cleanly when parsing partial headings and fenced code info strings", () => {
    const { blocks, headings } = parseMarkdown(
      '# \n## \n```ts title="app.ts"\nconst x = 1;\n```\nHello',
    );
    expect(headings).toEqual([]);
    expect(blocks.map((block) => block.node.tagName)).toEqual(["pre", "p"]);
    const code = blocks[0]!.node.children[0] as MarkdownElement;
    expect(languageOf(code)).toBe("ts");
    expect(textOf(blocks[0]!.node)).toBe("const x = 1;\n");
    expect(textOf(blocks[1]!.node)).toBe("Hello");
  });
});

describe("v2 sidebar menu mutations, virtualization, and daemon adapter", () => {
  it("supports rename, toggle-unread, archive/unarchive, delete, and replace-items", () => {
    const items: SidebarItem[] = [
      {
        id: "t1",
        title: "First",
        repoId: "r1",
        repoName: "workbench",
        branch: "main",
        pinned: true,
        unread: false,
        activity: "idle",
        agent: "claude",
        updatedAt: 200,
      },
      {
        id: "t2",
        title: "Second",
        repoId: "r1",
        repoName: "workbench",
        branch: "feat",
        pinned: false,
        unread: true,
        activity: "idle",
        agent: "codex",
        updatedAt: 100,
      },
    ];
    let state = createSidebarListState(items, "t1");
    state = sidebarListReducer(state, { type: "rename", id: "t1", title: "Renamed first" });
    expect(state.items[0]?.title).toBe("Renamed first");

    state = sidebarListReducer(state, { type: "toggle-unread", id: "t1" });
    expect(state.items[0]?.unread).toBe(true);

    state = sidebarListReducer(state, { type: "archive", id: "t1" });
    expect(selectSidebarSections(state).archived.map((i) => i.id)).toEqual(["t1"]);
    expect(state.selectedId).toBe("t2");

    state = sidebarListReducer(state, { type: "unarchive", id: "t1" });
    expect(selectSidebarSections(state).archived).toHaveLength(0);
    expect(state.items.find((i) => i.id === "t1")?.pinned).toBe(false);

    state = sidebarListReducer(state, { type: "delete", id: "t2" });
    expect(state.items.map((i) => i.id)).toEqual(["t1"]);
    expect(state.selectedId).toBe("t1");

    state = sidebarListReducer(state, { type: "replace-items", items });
    expect(state.items.map((i) => i.id)).toEqual(["t1", "t2"]);
    expect(state.selectedId).toBe("t1");
  });

  it("virtualizes 500-turn transcripts into a bounded slice with exact spacers", () => {
    const heights = Array.from({ length: 500 }, () => 120);
    const win = computeVirtualWindow(heights, 24000, 600, 360);
    expect(win.startIndex).toBe(196);
    expect(win.endIndex).toBe(208);
    expect(win.topSpacer).toBe(196 * 120);
    expect(win.bottomSpacer).toBe((500 - 209) * 120);
  });

  it("maps live daemon threads, snapshots, and unified diffs cleanly while excluding Superagent", () => {
    const baseThread = (overrides: Partial<Thread>): Thread => ({
      id: "claude-abc",
      kind: "session",
      title: "Work",
      createdAt: "2026-12-05T00:00:00Z",
      updatedAt: 5000,
      repository: { id: "r1", name: "workbench", path: "/tmp/wb" },
      branch: "main",
      agent: "claude",
      state: "idle",
      reviews: [],
      ...overrides,
    });

    const threads: Thread[] = [
      baseThread({ id: "claude-super", title: "Super", superagent: true }),
      baseThread({ id: "claude-p2", title: "Pin 2", pinned: 2, updatedAt: 100 }),
      baseThread({ id: "claude-p1", title: "Pin 1", pinned: 1, updatedAt: 50 }),
      baseThread({ id: "codex-r1", title: "Recent older", agent: "codex", updatedAt: 200 }),
      baseThread({
        id: "pi-r2",
        title: "Recent newer",
        agent: "pi",
        updatedAt: 900,
        seen: 500,
        state: "waiting",
      }),
    ];

    expect(threadToSidebarItem(threads[0]!)).toBeNull();
    const mapped = threadsToSidebarItems(threads);
    expect(mapped.map((m) => m.id)).toEqual(["claude-p1", "claude-p2", "pi-r2", "codex-r1"]);
    expect(mapped[2]?.activity).toBe("needs-input");
    expect(mapped[2]?.unread).toBe(true);

    const snapshot: SessionSnapshot = {
      running: true,
      toolCalls: 1,
      plan: [],
      items: [
        { kind: "user", id: "u1", at: 1000, content: [{ type: "text", text: "Check server.ts" }] },
        {
          kind: "tool",
          id: "tool-1",
          at: 1001,
          call: {
            toolCallId: "tc1",
            title: "Read server.ts",
            kind: "read",
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "line 1" } }],
            locations: [],
            tool: "Read",
          },
          items: [],
        },
        { kind: "agent", id: "a1", at: 1002, text: "Found the lock issue." },
      ],
    };

    const store = sessionSnapshotToStreamStore("claude-p1", snapshot, {
      streamingReplies: [{ id: "delta", text: "Drafting the fix now…" }],
      agentLabel: "Claude Opus",
    });
    expect(store.status).toBe("streaming");
    expect(store.turns).toHaveLength(2);
    expect(store.turns[1]?.blocks.map((b) => b.kind)).toEqual(["tool", "markdown", "markdown"]);

    const patch = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 111..222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -10,3 +10,4 @@ function demo() {",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
    ].join("\n");
    const files = parseUnifiedPatchToDiffFiles(patch);
    expect(files).toHaveLength(1);
    expect(files[0]?.added).toBe(2);
    expect(files[0]?.removed).toBe(1);
    expect(files[0]?.lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ["context", 10, 10],
      ["del", 11, undefined],
      ["add", undefined, 11],
      ["add", undefined, 12],
    ]);
  });

  it("archivableRecent keeps pinned, working, and needs-input threads and archive-many updates selection", () => {
    const items: SidebarItem[] = [
      {
        id: "pinned-idle",
        title: "Pinned idle",
        repoId: "r1",
        repoName: "tide",
        pinned: true,
        unread: false,
        activity: "idle",
        updatedAt: 500,
      },
      {
        id: "recent-idle",
        title: "Recent idle",
        repoId: "r1",
        repoName: "tide",
        pinned: false,
        unread: false,
        activity: "idle",
        updatedAt: 400,
      },
      {
        id: "recent-working",
        title: "Recent working",
        repoId: "r1",
        repoName: "tide",
        pinned: false,
        unread: false,
        activity: "working",
        updatedAt: 300,
      },
      {
        id: "recent-needs",
        title: "Recent needs input",
        repoId: "r1",
        repoName: "tide",
        pinned: false,
        unread: true,
        activity: "needs-input",
        updatedAt: 200,
      },
    ];
    expect(archivableRecent(items).map((i) => i.id)).toEqual(["recent-idle"]);
    let state = createSidebarListState(items, "recent-idle");
    state = sidebarListReducer(state, {
      type: "archive-many",
      ids: archivableRecent(state.items).map((i) => i.id),
    });
    expect(selectSidebarSections(state).archived.map((i) => i.id)).toEqual(["recent-idle"]);
    expect(selectSidebarSections(state).visibleOrder).toEqual([
      "pinned-idle",
      "recent-working",
      "recent-needs",
    ]);
    expect(state.selectedId).toBe("pinned-idle");
  });
});

it("a Find step belongs to a turn even when newer matches arrive", () => {
  const start = scrollAnchorReducer(createScrollAnchorState(), {
    type: "set-find-query",
    query: "harbour",
    first: "a",
  });
  const single = [{ turnId: "a", index: 0 }];
  const again = scrollAnchorReducer(start, {
    type: "step-match",
    direction: "older",
    matches: single,
  });
  expect(again.findTarget).toEqual(start.findTarget);
  expect(again.findTarget).not.toBe(start.findTarget);
  const after = scrollAnchorReducer(again, {
    type: "stream-appended",
    metrics: { scrollTop: 0, scrollHeight: 1000, clientHeight: 300 },
  });
  expect(after.findTarget).toBe(again.findTarget);
  const matches = [{ turnId: "b", index: 1 }, ...single];
  expect(
    scrollAnchorReducer(after, { type: "step-match", direction: "newer", matches }).findTarget
      ?.turnId,
  ).toBe("b");
  expect(
    scrollAnchorReducer(createScrollAnchorState(), {
      type: "step-match",
      direction: "older",
      matches,
    }).findTarget?.turnId,
  ).toBe("b");
});

describe("v2 turn work fold", () => {
  const turn: SessionTurn = {
    id: "a1",
    role: "assistant",
    createdAt: "10:45 AM",
    blocks: [
      { id: "t0", kind: "tool", name: "Thought", summary: "Plan", status: "done" },
      { id: "m0", kind: "markdown", text: "I will read the file first." },
      { id: "t1", kind: "tool", name: "Read", summary: "src/search.ts", status: "done" },
      { id: "t2", kind: "tool", name: "Bash", summary: "bun test", status: "error" },
      { id: "m1", kind: "markdown", text: "Search now ignores case." },
      {
        id: "r1",
        kind: "review-card",
        reviewId: "r_1",
        title: "Forgiving station search",
        summary: "",
        files: 4,
        added: 59,
        removed: 2,
        comments: 0,
        revision: 1,
      },
    ],
  };

  it("find reveals only the work needed to read the current result", () => {
    const log: SessionTurn = {
      ...turn,
      blocks: [
        {
          id: "read",
          kind: "tool",
          name: "Read",
          summary: "src/cli.ts",
          detail: "Search now ignores case.\nNo flags set.",
          status: "done",
        },
        { id: "answer", kind: "markdown", text: "Search now ignores case." },
      ],
    };
    expect(findInTurn(log, "search", false)).toEqual({
      id: "answer",
      folded: false,
      detail: false,
    });
    expect(findInTurn(log, "cli", false)).toEqual({ id: "read", folded: true, detail: false });
    expect(findInTurn(log, " FLAGS ", false)).toEqual({ id: "read", folded: true, detail: true });
    expect(findInTurn(log, "flags", true)).toEqual({ id: "read", folded: false, detail: true });
    expect(findInTurn(log, "  ", true)).toBeUndefined();
  });

  it("groups adjacent commands while keeping failures, edits and commentary visible", () => {
    const script = {
      kind: "tool",
      name: "exec",
      id: "one",
      summary: "Run a script",
      status: "done",
    } as const;
    const second = { ...script, id: "two", status: "running", detail: "found a match" } as const;
    const failed = { ...script, id: "error", status: "error" } as const;
    const edit = { ...script, id: "edit", summary: "Edit ferry.ts" };
    const reply = { kind: "markdown", id: "reply", text: "Checking the pier." } as const;
    expect(groupCommands([script, second, failed, script, edit, second, reply, second])).toEqual([
      { kind: "commands", id: "one", calls: [script, second] },
      failed,
      script,
      edit,
      second,
      reply,
      second,
    ]);
  });

  it("folds a finished turn's work and keeps the reply, failures and review cards in view", () => {
    const folded = foldTurn(turn, false);
    expect(folded.work.map((block) => block.id)).toEqual(["t0", "m0", "t1"]);
    expect(folded.shown.map((block) => block.id)).toEqual(["t2", "m1", "r1"]);
  });

  it("does not fold the turn that runs, a user turn, or a turn with no work", () => {
    expect(foldTurn(turn, true)).toEqual({ work: [], shown: turn.blocks });
    const user: SessionTurn = { ...turn, role: "user" };
    expect(foldTurn(user, false).work).toEqual([]);
    const reply: SessionTurn = { ...turn, blocks: [turn.blocks[4]!] };
    expect(foldTurn(reply, false)).toEqual({ work: [], shown: reply.blocks });
  });

  it("never takes a notice for the reply, and keeps an error notice in view", () => {
    const noticed: SessionTurn = {
      ...turn,
      blocks: [
        turn.blocks[0]!,
        { id: "n0", kind: "markdown", text: "> **Retrying**", notice: "warning" },
        turn.blocks[4]!,
        { id: "n1", kind: "markdown", text: "> **Interrupted**", notice: "info" },
      ],
    };
    expect(replyIndex(noticed)).toBe(2);
    const folded = foldTurn(noticed, false);
    expect(folded.work.map((block) => block.id)).toEqual(["t0", "n0"]);
    expect(folded.shown.map((block) => block.id)).toEqual(["m1", "n1"]);

    const failed: SessionTurn = {
      ...turn,
      blocks: [
        turn.blocks[2]!,
        { id: "n2", kind: "markdown", text: "> **API error**", notice: "error" },
      ],
    };
    expect(replyIndex(failed)).toBe(-1);
    expect(foldTurn(failed, false).shown.map((block) => block.id)).toEqual(["n2"]);
  });

  it("words the fold row as classic Med does", () => {
    expect(formatWorked(891_000, 0)).toBe("Worked for 14m 51s");
    expect(formatWorked(24 * 60_000, 8)).toBe("Worked for 24 min · 8 tool calls");
    expect(formatWorked(65_000, 1)).toBe("Worked for 1m 05s · 1 tool call");
    expect(formatWorked(42_000, 0)).toBe("Worked for 42s");
    expect(formatWorked(3_900_000, 12)).toBe("Worked for 1h 05m · 12 tool calls");
    expect(formatWorked(400, 2)).toBe("Worked · 2 tool calls");
  });

  it("words a reply's age as classic Med does", () => {
    const at = Date.UTC(2026, 11, 5, 12);
    expect(relativeTime(at, at + 59_000)).toBe("just now");
    expect(relativeTime(at, at + 27 * 60_000 + 30_000)).toBe("27 min ago");
    expect(relativeTime(at, at + 2 * 3_600_000)).toBe("2 hr ago");
    expect(relativeTime(at, at + 24 * 3_600_000)).toBe("1 day ago");
    expect(relativeTime(at, at + 3 * 24 * 3_600_000)).toBe("3 days ago");
    expect(relativeTime(at, at - 5 * 60_000)).toBe("in 5 min");
  });

  it("shows a plain work heading and keeps the original text for Find", () => {
    const lines = ["**Check the dock**\r\nRead the sample.", "Use **bold** here", "**/src/**"];
    const store = sessionSnapshotToStreamStore("codex-t", {
      running: false,
      toolCalls: 0,
      plan: [],
      items: lines.map((text, i) => ({ kind: "thought", id: String(i), at: i + 1, text })),
    });
    expect(store.turns[0]?.blocks).toMatchObject([
      { summary: "Check the dock", detail: lines[0] },
      { summary: lines[1], detail: lines[1] },
      { summary: lines[2], detail: lines[2] },
    ]);
  });

  it("times each turn and counts its tool calls as classic Med's fold does", () => {
    const tool = (
      id: string,
      at: number,
      endedAt: number,
      items: SessionSnapshot["items"] = [],
    ): SessionSnapshot["items"][number] => ({
      kind: "tool",
      id,
      at,
      endedAt,
      call: {
        toolCallId: id,
        title: `Run ${id}`,
        kind: "execute",
        status: "completed",
        content: [],
        locations: [],
        tool: "Bash",
      },
      items,
    });
    const T = 1_800_000_000_000;
    const snapshot: SessionSnapshot = {
      running: false,
      toolCalls: 4,
      plan: [],
      items: [
        { kind: "user", id: "u1", at: T, content: [{ type: "text", text: "Fix search" }] },
        { kind: "thought", id: "th1", at: T + 1_000, text: "Read the file first." },
        tool("c1", T + 2_000, T + 3_000),
        // A subagent's two calls count with the call that started it.
        tool("c2", T + 4_000, T + 60_000, [
          tool("c2a", T + 5_000, T + 6_000),
          { kind: "thought", id: "th2", at: T + 7_000, text: "Nested thought." },
          tool("c2b", T + 8_000, T + 9_000),
        ]),
        { kind: "compaction", id: "cp1", at: T + 61_000, summary: "Earlier work" },
        { kind: "agent", id: "a1", at: T + 65_000, text: "Search is fixed.", endsTurn: true },
        // Work without a prompt, and without a reply: from its first item to its last end.
        tool("c3", T + 100_000, T + 130_000),
        // A queued message does not split the turn that runs; it shows after it.
        {
          kind: "user",
          id: "u2",
          at: T + 105_000,
          queued: true,
          content: [{ type: "text", text: "Also the accents" }],
        },
        { kind: "thought", id: "th3", at: T + 110_000, text: "Still going." },
      ],
    };
    const store = sessionSnapshotToStreamStore("claude-t", snapshot);
    expect(store.turns.map((turn) => turn.role)).toEqual([
      "user",
      "assistant",
      "assistant",
      "user",
    ]);
    const [prompt, first, second, queued] = store.turns;
    expect(prompt?.at).toBe(T);
    expect(prompt?.delivery).toBeUndefined();
    // From the prompt to the final reply; thoughts and the compaction are not calls.
    expect(first?.work).toEqual({ durationMs: 65_000, toolCalls: 4 });
    expect(first?.at).toBe(T + 65_000);
    expect(second?.work).toEqual({ durationMs: 30_000, toolCalls: 1 });
    expect(second?.at).toBe(T + 110_000);
    expect(second?.blocks.map((block) => block.id)).toEqual(["c3", "th3"]);
    expect(queued?.delivery).toEqual({ text: "Queued", waits: true });
    expect(queued?.blocks).toEqual([{ id: "u2:md", kind: "markdown", text: "Also the accents" }]);

    // The row's words come from the turn's own figures.
    const folded = foldTurn(first!, false);
    expect(folded.shown.map((block) => block.id)).toEqual(["a1:md"]);
    expect(formatWorked(first!.work!.durationMs, first!.work!.toolCalls)).toBe(
      "Worked for 1m 05s · 4 tool calls",
    );
  });

  it("validates http(s) URLs and deduplicates linked pull requests for a thread", () => {
    expect(safeHttpUrl("https://github.com/org/repo/pull/42")).toBe(
      "https://github.com/org/repo/pull/42",
    );
    expect(safeHttpUrl("http://ghe.internal/org/repo/pull/7")).toBe(
      "http://ghe.internal/org/repo/pull/7",
    );
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("data:text/html,hi")).toBeUndefined();
    expect(safeHttpUrl("file:///etc/passwd")).toBeUndefined();
    expect(safeHttpUrl("not a url")).toBeUndefined();
    expect(safeHttpUrl(undefined)).toBeUndefined();

    const baseThread: Thread = {
      id: "t-pr",
      kind: "session",
      title: "PR thread",
      agent: "claude",
      state: "idle",
      open: true,
      createdAt: "2026-12-15T00:00:00Z",
      updatedAt: 1000,
      pullRequestUrl: "https://github.com/org/repo/pull/99",
      reviews: [
        {
          id: "r1",
          title: "Merged PR review",
          createdAt: "2026-12-15T00:00:00Z",
          updatedAt: 900,
          pullRequest: {
            number: 42,
            title: "Tighten parser",
            url: "https://github.com/org/repo/pull/42",
            state: "merged",
          },
        },
        {
          id: "r2",
          title: "Duplicate PR review",
          createdAt: "2026-12-15T00:01:00Z",
          updatedAt: 950,
          pullRequest: {
            number: 42,
            title: "Duplicate",
            url: "https://github.com/org/repo/pull/42",
            state: "open",
          },
        },
        {
          id: "r3",
          title: "Draft PR review",
          createdAt: "2026-12-15T00:02:00Z",
          updatedAt: 960,
          pullRequest: {
            number: 43,
            title: "Draft work",
            url: "https://github.com/org/repo/pull/43",
            state: "draft",
          },
        },
        {
          id: "r4",
          title: "Unsafe scheme PR",
          createdAt: "2026-12-15T00:03:00Z",
          updatedAt: 970,
          pullRequest: {
            number: 44,
            title: "Bad link",
            url: "javascript:alert(1)",
            state: "open",
          },
        },
      ],
    };

    expect(linkedPullsOf(baseThread)).toEqual([
      {
        url: "https://github.com/org/repo/pull/42",
        title: "Tighten parser",
        icon: "merged",
        detail: "#42",
      },
      {
        url: "https://github.com/org/repo/pull/43",
        title: "Draft work",
        icon: "pr-draft",
        detail: "#43",
      },
      {
        url: "https://github.com/org/repo/pull/99",
        title: "Pull request #99",
        icon: "pr",
        detail: "#99",
      },
    ]);

    // When top-level pullRequestUrl matches an existing review PR, it is not duplicated.
    expect(
      linkedPullsOf({ ...baseThread, pullRequestUrl: "https://github.com/org/repo/pull/42" }),
    ).toHaveLength(2);
    // Unsafe top-level pullRequestUrl is ignored.
    expect(linkedPullsOf({ ...baseThread, pullRequestUrl: "javascript:void(0)" })).toHaveLength(2);
  });
});
