import { describe, expect, it } from "vitest";
import {
  agentCommentsReducer,
  githubReviewReducer,
  type AgentCommentThread,
  type GitHubReviewState,
} from "../../src/v2/behaviors/comments";
import { ghCommandEnv } from "../../src/v2/behaviors/connectors";
import { parseBlocks } from "../../src/v2/primitives/MarkdownSurface";
import {
  computeVirtualWindow,
  createScrollAnchorState,
  findMatchesBackward,
  scrollAnchorReducer,
} from "../../src/v2/behaviors/scroll-anchor";
import {
  createSidebarListState,
  selectSidebarSections,
  sidebarListReducer,
  type SidebarItem,
} from "../../src/v2/behaviors/sidebar-list";
import { createStreamStore, streamStoreReducer } from "../../src/v2/behaviors/stream-store";
import {
  createTokenInputState,
  detectTrigger,
  filterTriggerOptions,
  serializeTokenInput,
  tokenInputReducer,
  type TriggerOption,
} from "../../src/v2/behaviors/token-input";
import {
  activeWorkspace,
  createShellState,
  shellReducer,
  type RightPanelKind,
} from "../../src/v2/behaviors/workspace-shell";

describe("v2 workspace-shell FSM", () => {
  it("never resets repoId or branch across arbitrary right-sidebar toggles and panel switches", () => {
    let state = createShellState([
      {
        id: "w1",
        repoId: "workbench",
        branch: "feat/fast-restart",
        mainView: { kind: "thread", threadId: "w1" },
        rightSidebarOpen: false,
        rightPanel: "changes",
      },
      {
        id: "w2",
        repoId: "ledger",
        branch: "feat/pr-timeline",
        mainView: { kind: "thread", threadId: "w2" },
        rightSidebarOpen: true,
        rightPanel: "review",
      },
    ]);

    state = shellReducer(state, { type: "set-repo", repoId: "ledger", branch: "hotfix/lock" });
    const panels: RightPanelKind[] = [
      "inspector",
      "review",
      "changes",
      "pr",
      "comments",
      "dashboard",
      "files",
    ];
    for (let i = 0; i < 60; i++) {
      state =
        i % 3 === 0
          ? shellReducer(state, { type: "toggle-right-sidebar" })
          : shellReducer(state, { type: "select-right-panel", panel: panels[i % panels.length]! });
      const ws = activeWorkspace(state)!;
      expect(ws.repoId).toBe("ledger");
      expect(ws.branch).toBe("hotfix/lock");
    }

    // Switching workspace and returning preserves chosen repo/branch and panel state.
    const savedOpen = activeWorkspace(state)!.rightSidebarOpen;
    const savedPanel = activeWorkspace(state)!.rightPanel;
    state = shellReducer(state, { type: "select-workspace", workspaceId: "w2" });
    expect(activeWorkspace(state)!.branch).toBe("feat/pr-timeline");
    state = shellReducer(state, { type: "select-workspace", workspaceId: "w1" });
    expect(activeWorkspace(state)).toMatchObject({
      repoId: "ledger",
      branch: "hotfix/lock",
      rightSidebarOpen: savedOpen,
      rightPanel: savedPanel,
    });
  });

  it("attaches guided reviews directly into the active workspace panel", () => {
    let state = createShellState([
      {
        id: "w1",
        repoId: "workbench",
        branch: "main",
        mainView: { kind: "thread", threadId: "w1" },
        rightSidebarOpen: false,
        rightPanel: "changes",
      },
    ]);
    state = shellReducer(state, { type: "attach-review", reviewId: "rev-42", openPanel: true });
    expect(activeWorkspace(state)).toMatchObject({
      activeReviewId: "rev-42",
      rightSidebarOpen: true,
      rightPanel: "review",
      repoId: "workbench",
      branch: "main",
    });
  });
});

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
    state = sidebarListReducer(state, { type: "drag-start", id: "c" });
    state = sidebarListReducer(state, {
      type: "drag-over",
      overId: "a",
      placement: "before",
      targetSection: "pinned",
    });
    state = sidebarListReducer(state, { type: "drag-end", commit: true });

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

describe("v2 stream-store and scroll-anchor behaviors", () => {
  it("accumulates streaming deltas and updates review cards in place", () => {
    let store = createStreamStore("t1");
    store = streamStoreReducer(store, { type: "assistant-start", id: "a1", createdAt: "14:00" });
    store = streamStoreReducer(store, {
      type: "text-delta",
      turnId: "a1",
      blockId: "b1",
      delta: "Hello ",
    });
    store = streamStoreReducer(store, {
      type: "text-delta",
      turnId: "a1",
      blockId: "b1",
      delta: "world",
    });
    store = streamStoreReducer(store, {
      type: "review-upsert",
      turnId: "a1",
      blockId: "rev",
      reviewId: "r1",
      title: "Draft",
      summary: "v1",
      files: 1,
      added: 10,
      removed: 2,
      comments: 0,
      revision: 1,
    });
    store = streamStoreReducer(store, {
      type: "review-upsert",
      turnId: "a1",
      blockId: "rev-2",
      reviewId: "r1",
      title: "Final",
      summary: "v2",
      files: 2,
      added: 20,
      removed: 4,
      comments: 1,
      revision: 2,
    });
    expect(store.turns[0]?.blocks).toHaveLength(2);
    expect(store.turns[0]?.blocks[0]).toMatchObject({ kind: "markdown", text: "Hello world" });
    expect(store.turns[0]?.blocks[1]).toMatchObject({
      kind: "review-card",
      title: "Final",
      revision: 2,
    });
  });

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

describe("v2 separated comments & enterprise gh connector", () => {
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

    // Multi-host gh CLI uses GH_HOST env for Enterprise domains (works across all gh subcommands).
    expect(ghCommandEnv("github.com", ["pr", "view", "1"])).toEqual({
      args: ["pr", "view", "1"],
      env: {},
    });
    expect(ghCommandEnv("github.enterprise.corp", ["pr", "view", "418"])).toEqual({
      args: ["pr", "view", "418"],
      env: { GH_HOST: "github.enterprise.corp" },
    });
  });

  it("terminates cleanly when parsing partial headings and fenced code info strings", () => {
    const blocks = parseBlocks('# \n## \n```ts title="app.ts"\nconst x = 1;\n```\nHello');
    expect(blocks).toEqual([
      { kind: "code", lang: "ts", code: "const x = 1;" },
      { kind: "paragraph", text: "Hello" },
    ]);
  });
});
