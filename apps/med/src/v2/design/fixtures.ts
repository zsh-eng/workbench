import type { AgentCommentThread, GitHubReviewState } from "@/v2/behaviors/comments";
import type { DashboardSpec } from "@/v2/behaviors/dashboard";
import type { PullRequestDetail } from "@/v2/behaviors/pull-request";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import type { SessionTurn } from "@/v2/behaviors/stream-store";
import type { TriggerOption } from "@/v2/behaviors/token-input";
import type { WorkspaceContext } from "@/v2/behaviors/workspace-shell";
import type { CommitDiffData, DiffFile, GuidedReviewData } from "@/v2/primitives/DiffViewer";

export const SAMPLE_SIDEBAR_ITEMS: readonly SidebarItem[] = [
  {
    id: "ws-restart",
    title: "Fast daemon restart & prebound HTTP",
    repoId: "workbench",
    repoName: "workbench",
    branch: "feat/fast-restart",
    pinned: true,
    unread: false,
    activity: "idle",
    diffStat: { added: 184, removed: 42 },
    agent: "claude",
    updatedAt: 1733350000,
  },
  {
    id: "ws-pr-timeline",
    title: "PR timeline & Enterprise gh host",
    repoId: "ledger",
    repoName: "ledger",
    branch: "feat/pr-timeline",
    pinned: true,
    unread: true,
    activity: "needs-input",
    diffStat: { added: 312, removed: 67 },
    agent: "codex",
    updatedAt: 1733349000,
  },
  {
    id: "ws-scroll",
    title: "Decouple thread scroll anchor",
    repoId: "workbench",
    repoName: "workbench",
    branch: "fix/scroll-anchor",
    pinned: false,
    unread: false,
    activity: "working",
    diffStat: { added: 94, removed: 118 },
    agent: "pi",
    updatedAt: 1733348000,
  },
  {
    id: "ws-tokens",
    title: "Token input primitive & trigger menu",
    repoId: "workbench",
    repoName: "workbench",
    branch: "feat/token-input",
    pinned: false,
    unread: true,
    activity: "idle",
    diffStat: { added: 221, removed: 14 },
    agent: "claude",
    updatedAt: 1733347000,
  },
  {
    id: "ws-notes",
    title: "Obsidian architecture RFC sync",
    repoId: "notes",
    repoName: "obsidian-notes",
    branch: "main",
    pinned: false,
    unread: false,
    activity: "idle",
    agent: "pi",
    updatedAt: 1733346000,
  },
];

export const SAMPLE_WORKSPACES: readonly WorkspaceContext[] = [
  {
    id: "ws-restart",
    repoId: "workbench",
    branch: "feat/fast-restart",
    mainView: { kind: "thread", threadId: "ws-restart" },
    rightSidebarOpen: true,
    rightPanel: "inspector",
    activeReviewId: "rev-prebound-1",
  },
  {
    id: "ws-pr-timeline",
    repoId: "ledger",
    branch: "feat/pr-timeline",
    mainView: {
      kind: "pull-request",
      host: "github.enterprise.corp",
      owner: "platform",
      repo: "ledger",
      number: 418,
    },
    rightSidebarOpen: false,
    rightPanel: "pr",
  },
  {
    id: "ws-scroll",
    repoId: "workbench",
    branch: "fix/scroll-anchor",
    mainView: { kind: "thread", threadId: "ws-scroll" },
    rightSidebarOpen: true,
    rightPanel: "changes",
  },
  {
    id: "ws-tokens",
    repoId: "workbench",
    branch: "feat/token-input",
    mainView: { kind: "diff", mode: "branch" },
    rightSidebarOpen: true,
    rightPanel: "dashboard",
  },
  {
    id: "ws-notes",
    repoId: "notes",
    branch: "main",
    mainView: { kind: "note", sourceId: "obsidian", path: "Architecture/Clean-Slate-Med.md" },
    rightSidebarOpen: false,
    rightPanel: "files",
  },
];

export const SAMPLE_REPOS = [
  {
    id: "workbench",
    name: "workbench",
    branches: ["main", "feat/fast-restart", "fix/scroll-anchor", "feat/token-input"],
  },
  { id: "ledger", name: "ledger", branches: ["main", "feat/pr-timeline", "hotfix/retry-lock"] },
  { id: "notes", name: "obsidian-notes", branches: ["main"] },
] as const;

export const SAMPLE_TRIGGER_OPTIONS: readonly TriggerOption[] = [
  {
    id: "f1",
    kind: "file",
    value: "src/v2/behaviors/workspace-shell.ts",
    label: "workspace-shell.ts",
    meta: "src/v2/behaviors",
  },
  {
    id: "f2",
    kind: "file",
    value: "src/v2/behaviors/scroll-anchor.ts",
    label: "scroll-anchor.ts",
    meta: "src/v2/behaviors",
  },
  { id: "f3", kind: "file", value: "src/cli/service.ts", label: "service.ts", meta: "src/cli" },
  {
    id: "n1",
    kind: "note",
    value: "Architecture/Clean-Slate-Med.md",
    label: "Clean-Slate-Med.md",
    meta: "Obsidian · Architecture",
  },
  {
    id: "n2",
    kind: "note",
    value: "Runbooks/Enterprise-GH.md",
    label: "Enterprise-GH.md",
    meta: "Obsidian · Runbooks",
  },
  {
    id: "r1",
    kind: "review",
    value: "rev-prebound-1",
    label: "Prebound bootstrap review (r2)",
    meta: "Guided review",
  },
  {
    id: "b1",
    kind: "branch",
    value: "feat/fast-restart",
    label: "feat/fast-restart",
    meta: "workbench",
  },
  {
    id: "b2",
    kind: "branch",
    value: "feat/pr-timeline",
    label: "feat/pr-timeline",
    meta: "ledger",
  },
  {
    id: "c1",
    kind: "command",
    value: "review",
    label: "/review",
    meta: "Create or update session-scoped guided review",
  },
  {
    id: "c2",
    kind: "command",
    value: "compact",
    label: "/compact",
    meta: "Summarize context window",
  },
];

export const SAMPLE_THREAD_TURNS: readonly SessionTurn[] = [
  {
    id: "t1",
    role: "user",
    createdAt: "14:02",
    blocks: [
      {
        id: "t1:md",
        kind: "markdown",
        text: "Make `med restart` finish in under 200 ms and ensure the review stays attached to this thread instead of opening an orphan window. See [[Clean-Slate-Med]] for constraints.",
      },
    ],
  },
  {
    id: "t2",
    role: "assistant",
    agentLabel: "Claude Opus",
    createdAt: "14:03",
    // The turn folds into "Worked for 1m 05s · 1 tool call".
    work: { durationMs: 65_000, toolCalls: 1 },
    blocks: [
      {
        id: "t2:tool-1",
        kind: "tool",
        name: "benchmark",
        summary: "Profiled CLI & daemon startup across 10 sources",
        detail:
          "baseline stop && web: 1,826 ms\nprebound bootstrap + node:net client: 118 ms (Bun) / 249 ms (Node)",
        status: "done",
      },
      {
        id: "t2:md-1",
        kind: "markdown",
        text: [
          "Split startup into a **prebound control-plane HTTP server** that binds the TCP socket and answers `/api/service/status` before parsing the full host bundle:",
          "",
          "```mermaid",
          "flowchart LR",
          '  CLI["med restart"] -->|node:net POST| Old["Old Daemon"]',
          '  CLI -->|spawn replace-pid| New["Prebound Bootstrap"]',
          '  New -->|15ms listen| Ready["Ready under 150ms"]',
          '  New -.->|async| Full["Full Host Attach"]',
          "```",
          "",
          "I also attached a session-scoped guided review below so you can inspect the handoff without leaving this thread.",
        ].join("\n"),
      },
      {
        id: "t2:rev",
        kind: "review-card",
        reviewId: "rev-prebound-1",
        title: "Prebound bootstrap & lock-safe restart",
        summary: "2 sections · control-plane bind order, socket drain, and service.lock handoff",
        files: 3,
        added: 184,
        removed: 42,
        comments: 1,
        revision: 2,
      },
    ],
  },
  {
    id: "t3",
    role: "user",
    createdAt: "14:06",
    blocks: [
      {
        id: "t3:md",
        kind: "markdown",
        text: "Nice — can you also double check that toggling the right sidebar never resets the active repository or branch?",
      },
    ],
  },
  {
    id: "t4",
    role: "assistant",
    agentLabel: "Claude Opus",
    createdAt: "14:06",
    blocks: [
      {
        id: "t4:md",
        kind: "markdown",
        text: "Confirmed. In `workspace-shell.ts`, `select-right-panel` and `toggle-right-sidebar` only update `rightSidebarOpen` and `rightPanel` on the active workspace record — `repoId` and `branch` are untouched by construction.",
      },
    ],
  },
];

export const STREAM_REPLAY_CHUNKS: readonly string[] = [
  "Running a deterministic check across all 6 right-sidebar panels (`changes`, `review`, `pr`, `files`, `comments`, `dashboard`)…\n\n",
  "- **Scroll anchor invariant:** Appending streamed blocks never calls `scrollTo` or pins the viewport.\n",
  "- **Find-in-thread:** Searches bottom-up so the newest match highlights first.\n",
  "- **Stop affordance:** Only the explicit **Stop** button halts a turn; `Escape` stays safe for dismissing menus.\n\n",
  "All 18 behavior state-machine assertions passed in **4 ms**.",
];

export const SAMPLE_DIFF_FILES: readonly DiffFile[] = [
  {
    path: "apps/med/src/cli/service.ts",
    status: "modified",
    added: 48,
    removed: 12,
    staged: true,
    hunkHeader: "@@ -502,9 +502,14 @@ export async function serve(stateDir, port, replacePid)",
    lines: [
      { kind: "context", oldLine: 502, newLine: 502, text: "const deferred: (() => void)[] = [];" },
      {
        kind: "context",
        oldLine: 503,
        newLine: 503,
        text: "const result = await manager.request(action, body, (w) => deferred.push(w));",
      },
      { kind: "del", oldLine: 504, text: 'response.once("finish", run);' },
      { kind: "add", newLine: 504, text: 'response.setHeader("connection", "close");' },
      { kind: "add", newLine: 505, text: 'response.once("finish", () => {' },
      { kind: "add", newLine: 506, text: "  const sock = response.socket;" },
      {
        kind: "add",
        newLine: 507,
        text: '  if (sock && !sock.destroyed) sock.once("close", run);',
      },
      { kind: "add", newLine: 508, text: "  setTimeout(run, 20).unref();" },
      { kind: "add", newLine: 509, text: "});" },
      { kind: "context", oldLine: 505, newLine: 510, text: "writeJson(response, 200, result);" },
    ],
  },
  {
    path: "apps/med/src/v2/behaviors/workspace-shell.ts",
    status: "added",
    added: 86,
    removed: 0,
    staged: false,
    hunkHeader: "@@ -0,0 +91,10 @@ export function shellReducer(state, action)",
    lines: [
      { kind: "add", newLine: 91, text: 'case "select-right-panel":' },
      { kind: "add", newLine: 92, text: "  return updateActive(state, (ws) => {" },
      {
        kind: "add",
        newLine: 93,
        text: "    if (ws.rightSidebarOpen && ws.rightPanel === action.panel)",
      },
      { kind: "add", newLine: 94, text: "      return { ...ws, rightSidebarOpen: false };" },
      {
        kind: "add",
        newLine: 95,
        text: "    return { ...ws, rightSidebarOpen: true, rightPanel: action.panel };",
      },
      { kind: "add", newLine: 96, text: "  });" },
    ],
  },
];

export const SAMPLE_GUIDED_REVIEW: GuidedReviewData = {
  id: "rev-prebound-1",
  title: "Prebound bootstrap & lock-safe restart",
  summary:
    "Walkthrough ordered by risk: response socket drain first, then workspace panel isolation.",
  revision: 2,
  attachedToSession: "Fast daemon restart",
  sections: [
    {
      id: "sec-1",
      title: "Response socket drain",
      narrative:
        "Wait for the client's response socket to close cleanly after `Connection: close` (with a 20 ms fallback) before destroying active connections, preventing `ECONNRESET` during `med restart`.",
      files: [SAMPLE_DIFF_FILES[0]!],
    },
    {
      id: "sec-2",
      title: "Right-sidebar panel isolation",
      narrative:
        "Switching or toggling secondary panels operates purely on `rightSidebarOpen` and `rightPanel`, leaving `repoId` and `branch` strictly invariant.",
      files: [SAMPLE_DIFF_FILES[1]!],
    },
  ],
};

export const SAMPLE_COMMIT_DIFF: CommitDiffData = {
  sha: "8a395bdb5e4c92a01b7f1c2e4d8a10f9c7b6e5d4",
  shortSha: "8a395bd",
  title: "med: prebound control-plane HTTP bootstrap for <150ms restarts",
  author: "Sheng",
  authoredAt: "18 minutes ago",
  parentSha: "5cd2aa2",
  files: [SAMPLE_DIFF_FILES[0]!],
};

export const SAMPLE_AGENT_COMMENTS: readonly AgentCommentThread[] = [
  {
    id: "ac-1",
    path: "apps/med/src/cli/service.ts",
    line: 507,
    status: "replied",
    replies: [
      {
        id: "ac-1:0",
        author: "You",
        role: "user",
        body: "What if the browser keeps the socket alive longer than 20 ms under heavy load?",
        createdAt: "14:04",
      },
      {
        id: "ac-1:1",
        author: "Claude Opus",
        role: "agent",
        body: "Because we set `Connection: close` on `/api/service/restart`, Node flushes the final packet and closes its side immediately; the 20 ms timer is only a safety net if the peer stalls.",
        createdAt: "14:05",
      },
    ],
  },
  {
    id: "ac-2",
    path: "apps/med/src/v2/behaviors/workspace-shell.ts",
    line: 94,
    status: "draft",
    replies: [
      {
        id: "ac-2:0",
        author: "You",
        role: "user",
        body: "Let's also add a property test checking 50 random panel toggles never alter repoId/branch.",
        createdAt: "14:08",
      },
    ],
  },
];

export const SAMPLE_PR_DETAIL: PullRequestDetail = {
  host: "github.enterprise.corp",
  owner: "platform",
  repo: "ledger",
  number: 418,
  title: "Add idempotent settlement batching with deterministic retry keys",
  state: "open",
  author: "maya-chen",
  baseBranch: "main",
  headBranch: "feat/settlement-batching",
  createdAt: "3 hours ago",
  updatedAt: "12 minutes ago",
  added: 312,
  removed: 67,
  changedFiles: 2,
  mergeable: "mergeable",
  body: [
    "### Why",
    "Settlement retries occasionally produced duplicate journal entries when a worker restarted mid-flush. This PR introduces deterministic idempotency keys per batch window.",
    "",
    "```mermaid",
    "flowchart LR",
    "  Ingest[Events] --> Batch[Deterministic Key] --> Ledger[(Journal SQLite)]",
    "  Batch -.->|duplicate key| Skip[No-op ACK]",
    "```",
    "",
    "- Zero schema migration required (`idempotency_key` column already indexed)",
    "- Covered by replay soak and property tests across batch windows",
  ].join("\n"),
  reviewers: [
    { login: "alex-r", state: "approved" },
    { login: "devon-k", state: "changes" },
    { login: "zsheng", state: "pending" },
  ],
  checks: [
    {
      id: "chk-1",
      name: "unit-and-property-tests",
      status: "passed",
      duration: "42s",
      logSnippet: "PASS tests/settlement/idempotency.test.ts (34 tests, 0 failures)",
    },
    {
      id: "chk-2",
      name: "typecheck-and-lint",
      status: "passed",
      duration: "14s",
      logSnippet: "oxlint: 0 warnings, 0 errors\ntsc --noEmit: clean",
    },
    {
      id: "chk-3",
      name: "replay-soak-canary",
      status: "failed",
      duration: "2m 11s",
      logSnippet: "WARN: burst peak 184ms exceeded soft budget 150ms (non-blocking advisory)",
    },
  ],
  commits: [
    {
      sha: "a1b2c3d4e5f6",
      shortSha: "a1b2c3d",
      message: "Add deterministic batch key builder",
      author: "maya-chen",
      authoredAt: "3h ago",
      filesChanged: 2,
      added: 190,
      removed: 24,
    },
    {
      sha: "b2c3d4e5f6a7",
      shortSha: "b2c3d4e",
      message: "Handle duplicate ACK without re-entering lock",
      author: "maya-chen",
      authoredAt: "2h ago",
      filesChanged: 1,
      added: 84,
      removed: 31,
    },
    {
      sha: "c3d4e5f6a7b8",
      shortSha: "c3d4e5f",
      message: "Address review: add jittered backoff test",
      author: "maya-chen",
      authoredAt: "22m ago",
      filesChanged: 1,
      added: 38,
      removed: 12,
    },
  ],
  timeline: [
    {
      id: "ev-1",
      kind: "commits",
      at: "3 hours ago",
      commits: [
        {
          sha: "a1b2c3d4e5f6",
          shortSha: "a1b2c3d",
          message: "Add deterministic batch key builder",
          author: "maya-chen",
          authoredAt: "3h ago",
          filesChanged: 2,
          added: 190,
          removed: 24,
        },
        {
          sha: "b2c3d4e5f6a7",
          shortSha: "b2c3d4e",
          message: "Handle duplicate ACK without re-entering lock",
          author: "maya-chen",
          authoredAt: "2h ago",
          filesChanged: 1,
          added: 84,
          removed: 31,
        },
      ],
    },
    {
      id: "ev-2",
      kind: "review",
      at: "1 hour ago",
      author: "devon-k",
      verdict: "CHANGES_REQUESTED",
      body: "Clean approach. Can we cover concurrent duplicate ACKs with a jittered retry test before merging?",
    },
    {
      id: "ev-3",
      kind: "commits",
      at: "22 minutes ago",
      commits: [
        {
          sha: "c3d4e5f6a7b8",
          shortSha: "c3d4e5f",
          message: "Address review: add jittered backoff test",
          author: "maya-chen",
          authoredAt: "22m ago",
          filesChanged: 1,
          added: 38,
          removed: 12,
        },
      ],
    },
    {
      id: "ev-4",
      kind: "review",
      at: "12 minutes ago",
      author: "alex-r",
      verdict: "APPROVED",
      body: "Verified replay safety locally. LGTM once canary budget note is tracked.",
    },
  ],
};

export const SAMPLE_GITHUB_REVIEW: GitHubReviewState = {
  connectorReady: true,
  host: "github.enterprise.corp",
  viewerLogin: "zsheng",
  threads: [
    {
      id: "gh-1",
      host: "github.enterprise.corp",
      prNumber: 418,
      path: "apps/med/src/cli/service.ts",
      line: 506,
      state: "submitted",
      replies: [
        {
          id: "gh-1:0",
          author: "devon-k",
          role: "github-reviewer",
          body: "Should we guard against `sock.destroyed` before attaching the close listener?",
          createdAt: "1h ago",
        },
        {
          id: "gh-1:1",
          author: "maya-chen",
          role: "github-reviewer",
          body: "Good catch — added `!sock.destroyed` in `c3d4e5f`.",
          createdAt: "20m ago",
        },
      ],
    },
    {
      id: "gh-2",
      host: "github.enterprise.corp",
      prNumber: 418,
      path: "apps/med/src/v2/behaviors/workspace-shell.ts",
      line: 93,
      state: "pending",
      replies: [
        {
          id: "gh-2:0",
          author: "zsheng",
          role: "github-reviewer",
          body: "Clean panel toggle guard — ready to approve once checks settle.",
          createdAt: "just now",
        },
      ],
    },
    {
      id: "gh-3",
      host: "github.enterprise.corp",
      prNumber: 418,
      path: "apps/med/src/cli/service.ts",
      line: 504,
      state: "resolved",
      replies: [
        {
          id: "gh-3:0",
          author: "alex-r",
          role: "github-reviewer",
          body: "Should `Connection: close` be set before calling `writeJson`?",
          createdAt: "2h ago",
        },
        {
          id: "gh-3:1",
          author: "maya-chen",
          role: "github-reviewer",
          body: "Yes — moved directly above `response.once('finish')`.",
          createdAt: "1h ago",
        },
      ],
    },
  ],
};

interface SampleNote {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly path: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly excerpt: string;
  readonly markdown: string;
}

export const SAMPLE_OBSIDIAN_NOTES: readonly SampleNote[] = [
  {
    sourceId: "obsidian",
    sourceName: "Obsidian Vault",
    path: "Architecture/Clean-Slate-Med.md",
    title: "Clean-Slate Med Architecture",
    updatedAt: "Today · 00:35",
    excerpt: "Behavior-first decomposition, two crafted themes, multi-host gh connector.",
    markdown: [
      "# Clean-Slate Med Architecture",
      "",
      "Notes written by local agents land directly in Obsidian and open anytime via the `⌘K` **Obsidian Notes** palette plugin or as a normal folder source.",
      "",
      "## Core Principles",
      "- **Behaviors first:** Sidebar Pin/DnD, Token Input, Scroll Anchor, and Workspace Shell live as pure TS state machines.",
      "- **Two crafted themes:** Exceptional Light & Dark grounded in Codex tokens.",
      "- **Explicit connectors:** See [[Enterprise-GH]] for multi-host `gh --hostname` routing and [[Dashboard-Connector]] for custom data loaders.",
      "",
      "```mermaid",
      "flowchart LR",
      '  Behaviors["Pure TS Behaviors"] --> Primitives["React Primitives"] --> Design["/design Workbench"]',
      '  Connectors["gh · Agents · Notes · Dashboards"] --> Primitives',
      "```",
    ].join("\n"),
  },
  {
    sourceId: "obsidian",
    sourceName: "Obsidian Vault",
    path: "Runbooks/Enterprise-GH.md",
    title: "Enterprise GitHub (`gh`) Setup",
    updatedAt: "Yesterday",
    excerpt: "Authenticating gh CLI across github.com and enterprise domains.",
    markdown: [
      "# Enterprise GitHub (`gh`) Setup",
      "",
      "Med's GitHub connector shells out to `gh` with `--hostname <domain>` so work repositories on enterprise domains work alongside `github.com`.",
      "",
      "```bash",
      "gh auth login --hostname github.enterprise.corp",
      "gh auth status",
      "```",
      "",
      "Back to [[Clean-Slate-Med]].",
    ].join("\n"),
  },
];

export const SAMPLE_DASHBOARD: DashboardSpec = {
  id: "local-ops",
  title: "Runtime & queue",
  updatedAt: "4s ago",
  panels: [
    {
      id: "p1",
      title: "med restart (Bun)",
      data: { kind: "stat", value: "118 ms", delta: "−93%", tone: "good" },
    },
    {
      id: "p2",
      title: "Active sessions",
      data: { kind: "stat", value: "3", delta: "1 streaming", tone: "neutral" },
    },
    {
      id: "p3",
      title: "Diff latency (p50)",
      width: "full",
      data: {
        kind: "series",
        unit: "ms",
        points: [
          { x: "10:00", y: 42 },
          { x: "10:15", y: 38 },
          { x: "10:30", y: 55 },
          { x: "10:45", y: 29 },
          { x: "11:00", y: 31 },
          { x: "11:15", y: 26 },
        ],
      },
    },
    {
      id: "p4",
      title: "Connectors",
      width: "full",
      data: {
        kind: "table",
        columns: ["Source", "Target", "State"],
        rows: [
          ["GitHub", "gh CLI", "ready"],
          ["Agents", "Claude · Codex · Pi", "3 ready"],
          ["Obsidian", "~/Notes/Work", "linked"],
        ],
      },
    },
  ],
};
