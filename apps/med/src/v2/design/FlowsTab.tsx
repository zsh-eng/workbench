import * as stylex from "@stylexjs/stylex";
import { useCallback, useMemo, useReducer, useRef, useState } from "react";
import { useWindowEvent } from "@/v2/effects/use-event";
import { useUnmount } from "@/v2/effects/use-unmount";
import { agentCommentsReducer, githubReviewReducer } from "@/v2/behaviors/comments";
import {
  selectSidebarSections,
  createSidebarListState,
  sidebarListReducer,
} from "@/v2/behaviors/sidebar-list";
import { createStreamStore, streamStoreReducer } from "@/v2/behaviors/stream-store";
import {
  activeWorkspace,
  createShellState,
  shellReducer,
  type RightPanelKind,
} from "@/v2/behaviors/workspace-shell";
import { AgentCommentCard } from "@/v2/primitives/CommentCards";
import { Button, IconButton } from "@/v2/primitives/controls";
import { BranchDiffView, CommitDiffView, GuidedReviewView } from "@/v2/primitives/DiffViewer";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { CommandPalette, type CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import { DashboardPanel } from "@/v2/primitives/DashboardPanel";
import { PullRequestView } from "@/v2/primitives/PullRequestView";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { SidebarList } from "@/v2/primitives/SidebarList";
import {
  ArchivedView,
  NotificationsView,
  type V2NotificationItem,
} from "@/v2/primitives/SidebarViews";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, tokens } from "@/v2/theme/tokens.stylex";
import {
  SAMPLE_AGENT_COMMENTS,
  SAMPLE_COMMIT_DIFF,
  SAMPLE_DASHBOARD,
  SAMPLE_DIFF_FILES,
  SAMPLE_GITHUB_REVIEW,
  SAMPLE_GUIDED_REVIEW,
  SAMPLE_OBSIDIAN_NOTES,
  SAMPLE_PR_DETAIL,
  SAMPLE_REPOS,
  SAMPLE_SIDEBAR_ITEMS,
  SAMPLE_THREAD_TURNS,
  SAMPLE_TRIGGER_OPTIONS,
  SAMPLE_WORKSPACES,
  STREAM_REPLAY_CHUNKS,
} from "@/v2/design/fixtures";

type FlowPresetId = "session" | "guided-review" | "diff-commit" | "github-pr" | "obsidian-palette";

const FLOW_PRESETS: readonly { id: FlowPresetId; label: string; note: string }[] = [
  {
    id: "session",
    label: "1. Streaming Session",
    note: "Scroll up and click Stream reply: scroll never auto-pins; Escape never stops; Cmd+F searches bottom-up.",
  },
  {
    id: "guided-review",
    label: "2. Guided Review in Session",
    note: "Session-attached review opens inside the right sidebar with narrative, rearranged hunks, and Agent comments.",
  },
  {
    id: "diff-commit",
    label: "3. Branch & Commit Diff",
    note: "Switch repo/branch and toggle right panels — workspace FSM guarantees zero jump-back.",
  },
  {
    id: "github-pr",
    label: "4. GitHub PR",
    note: "Timeline, commits, CI check logs, Files Changed, and remote GitHub review comments.",
  },
  {
    id: "obsidian-palette",
    label: "5. Obsidian Notes & Palettes",
    note: "Open Obsidian notes anytime via [[wikilinks]] or the extensible ⌘K plugin palette; Dashboard panel in right sidebar.",
  },
];

const RIGHT_PANELS: readonly { id: RightPanelKind; icon: V2IconName; label: string }[] = [
  { id: "inspector", icon: "thread", label: "Thread inspector" },
  { id: "review", icon: "review", label: "Review" },
  { id: "changes", icon: "changes", label: "Changes" },
  { id: "pr", icon: "pr", label: "PR" },
  { id: "comments", icon: "comments", label: "Comments" },
  { id: "dashboard", icon: "dashboard", label: "Dashboard" },
  { id: "files", icon: "files", label: "Notes" },
];

const INSPECTOR_REVIEWS = [
  {
    id: "rev-prebound-1",
    title: "Prebound bootstrap & restart",
    meta: "3 files new",
    unread: true,
  },
  { id: "rev-scroll", title: "Decouple thread scroll anchor", meta: "Today", unread: true },
  { id: "rev-tokens", title: "Token input undo & select-all", meta: "Yesterday", unread: true },
  { id: "rev-sidebar", title: "Sidebar lift-up drag & glide", meta: "2 Dec", unread: false },
  { id: "rev-comments", title: "Foldable Slack-style comments", meta: "1 Dec", unread: false },
  { id: "rev-pr", title: "GitHub PR timeline & checks", meta: "29 Nov", unread: false },
] as const;

const INITIAL_NOTIFICATIONS: readonly V2NotificationItem[] = [
  {
    id: "n-pr-needs",
    threadId: "ws-pr-timeline",
    title: "PR timeline & Enterprise gh host",
    detail: "Needs input · Approve gh api call for github.enterprise.corp",
    age: "3m",
    unread: true,
    kind: "needs-you",
  },
  {
    id: "n-reply-lock",
    threadId: "ws-restart",
    title: "Fast daemon restart & prebound HTTP",
    detail: "Claude replied on server.ts:144 · Prebound socket handoff verified",
    age: "12m",
    unread: true,
    kind: "reply",
  },
  {
    id: "n-review-ready",
    threadId: "ws-tokens",
    title: "Token input primitive & trigger menu",
    detail: "Guided review ready · 4 files, +221 -14",
    age: "1h",
    unread: false,
    kind: "review",
  },
];

export function FlowsTab() {
  const [preset, setPreset] = useState<FlowPresetId>("session");
  const [sidebarView, setSidebarView] = useState<"threads" | "notifications" | "archived">(
    "threads",
  );
  const [notifications, setNotifications] =
    useState<readonly V2NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [shell, dispatchShell] = useReducer(shellReducer, undefined, () =>
    createShellState(SAMPLE_WORKSPACES, "ws-restart"),
  );
  const [sidebar, dispatchSidebar] = useReducer(sidebarListReducer, undefined, () =>
    createSidebarListState(
      [
        ...SAMPLE_SIDEBAR_ITEMS,
        {
          id: "ws-archived-icons",
          title: "Pierre icon adapter & contrast audit",
          repoId: "workbench",
          repoName: "workbench",
          branch: "chore/icons",
          pinned: false,
          unread: false,
          archived: true,
          activity: "idle",
          agent: "claude",
          updatedAt: 1733300000,
        },
        {
          id: "ws-archived-bench",
          title: "Benchmark Bun daemon boot latency",
          repoId: "workbench",
          repoName: "workbench",
          branch: "perf/boot",
          pinned: false,
          unread: false,
          archived: true,
          activity: "idle",
          agent: "codex",
          updatedAt: 1733290000,
        },
      ],
      "ws-restart",
    ),
  );
  const archivedItems = useMemo(() => selectSidebarSections(sidebar).archived, [sidebar]);
  const unreadNotifications = notifications.filter((n) => n.unread).length;
  const [stream, dispatchStream] = useReducer(streamStoreReducer, undefined, () =>
    createStreamStore("ws-restart", SAMPLE_THREAD_TURNS, "idle"),
  );
  const [agentComments, dispatchAgent] = useReducer(agentCommentsReducer, SAMPLE_AGENT_COMMENTS);
  const [ghReview, dispatchGh] = useReducer(githubReviewReducer, SAMPLE_GITHUB_REVIEW);
  const [branchFiles, setBranchFiles] = useState(SAMPLE_DIFF_FILES);
  const [diffSubMode, setDiffSubMode] = useState<"branch" | "commit">("branch");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const replyTimersRef = useRef<number[]>([]);

  const ws = activeWorkspace(shell) ?? SAMPLE_WORKSPACES[0]!;
  const currentRepo = SAMPLE_REPOS.find((r) => r.id === ws.repoId) ?? SAMPLE_REPOS[0];

  const stopReplay = () => {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    dispatchStream({ type: "assistant-done", turnId: "t-stream", status: "interrupted" });
  };

  const startStreamReplay = () => {
    if (streamTimerRef.current !== null) window.clearInterval(streamTimerRef.current);
    const turnId = `t-stream-${Date.now()}`;
    const blockId = `${turnId}:md`;
    dispatchStream({
      type: "assistant-start",
      id: turnId,
      createdAt: "just now",
      agentLabel: "Claude Opus",
    });
    let idx = 0;
    streamTimerRef.current = window.setInterval(() => {
      if (idx >= STREAM_REPLAY_CHUNKS.length) {
        if (streamTimerRef.current !== null) window.clearInterval(streamTimerRef.current);
        streamTimerRef.current = null;
        dispatchStream({ type: "assistant-done", turnId, status: "idle" });
        return;
      }
      dispatchStream({
        type: "text-delta",
        turnId,
        blockId,
        delta: STREAM_REPLAY_CHUNKS[idx]!,
      });
      idx++;
    }, 450);
  };

  useUnmount(() => {
    if (streamTimerRef.current !== null) window.clearInterval(streamTimerRef.current);
    for (const timer of replyTimersRef.current) window.clearTimeout(timer);
  });

  // Keyboard shortcut Cmd+K opens extensible Plugin Palette.
  useWindowEvent("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      dispatchShell({ type: shell.paletteOpen ? "close-palette" : "open-palette" });
    }
  });

  const applyPreset = useCallback((id: FlowPresetId) => {
    setPreset(id);
    setStatusBanner(null);
    if (id === "session") {
      dispatchShell({ type: "select-workspace", workspaceId: "ws-restart" });
      dispatchSidebar({ type: "select", id: "ws-restart" });
      dispatchShell({ type: "set-main-view", view: { kind: "thread", threadId: "ws-restart" } });
      dispatchShell({ type: "open-right-panel", panel: "inspector" });
    } else if (id === "guided-review") {
      dispatchShell({ type: "select-workspace", workspaceId: "ws-restart" });
      dispatchSidebar({ type: "select", id: "ws-restart" });
      dispatchShell({ type: "set-main-view", view: { kind: "thread", threadId: "ws-restart" } });
      dispatchShell({ type: "attach-review", reviewId: "rev-prebound-1", openPanel: true });
    } else if (id === "diff-commit") {
      dispatchShell({ type: "select-workspace", workspaceId: "ws-tokens" });
      dispatchSidebar({ type: "select", id: "ws-tokens" });
      dispatchShell({ type: "set-main-view", view: { kind: "diff", mode: "branch" } });
      setDiffSubMode("branch");
    } else if (id === "github-pr") {
      dispatchShell({ type: "select-workspace", workspaceId: "ws-pr-timeline" });
      dispatchSidebar({ type: "select", id: "ws-pr-timeline" });
      dispatchShell({
        type: "set-main-view",
        view: {
          kind: "pull-request",
          host: "github.enterprise.corp",
          owner: "platform",
          repo: "ledger",
          number: 418,
        },
      });
    } else if (id === "obsidian-palette") {
      dispatchShell({ type: "select-workspace", workspaceId: "ws-notes" });
      dispatchSidebar({ type: "select", id: "ws-notes" });
      dispatchShell({
        type: "set-main-view",
        view: { kind: "note", sourceId: "obsidian", path: "Architecture/Clean-Slate-Med.md" },
      });
      dispatchShell({ type: "open-right-panel", panel: "dashboard" });
    }
  }, []);

  const openNoteByName = (target: string) => {
    const found =
      SAMPLE_OBSIDIAN_NOTES.find(
        (n) =>
          n.path.toLowerCase().includes(target.toLowerCase()) ||
          n.title.toLowerCase().includes(target.toLowerCase()),
      ) ?? SAMPLE_OBSIDIAN_NOTES[0]!;
    dispatchShell({
      type: "set-main-view",
      view: { kind: "note", sourceId: found.sourceId, path: found.path },
    });
  };

  const palettePlugins: readonly CommandPalettePlugin[] = useMemo(
    () => [
      {
        id: "core",
        title: "Commands",
        placeholder: "Search commands…",
        noun: "commands",
        items: () => [
          {
            id: "cmd-pr",
            group: "Go to",
            icon: "pr",
            title: "Open pull request #418",
            aside: "platform/ledger",
            keywords: "github enterprise",
            run: () => applyPreset("github-pr"),
          },
          { id: "cmd-notes", group: "Go to", icon: "note", title: "Open note", opens: "obsidian" },
          {
            id: "cmd-review",
            group: "View",
            icon: "review",
            title: "Show Review",
            shortcut: "⌥↵",
            run: () =>
              dispatchShell({
                type: "attach-review",
                reviewId: "rev-prebound-1",
                openPanel: true,
              }),
          },
          {
            id: "cmd-dash",
            group: "View",
            icon: "dashboard",
            title: "Show Dashboard",
            run: () => dispatchShell({ type: "select-right-panel", panel: "dashboard" }),
          },
          {
            id: "cmd-restart",
            group: "Settings",
            icon: "refresh",
            title: "Restart Med",
            keywords: "daemon",
            run: () => setStatusBanner("Daemon restarted in 118 ms (PID 76968)."),
          },
        ],
      },
      {
        id: "obsidian",
        title: "Notes",
        placeholder: "Find a note…",
        noun: "notes",
        items: () =>
          SAMPLE_OBSIDIAN_NOTES.map((note) => ({
            id: `note:${note.path}`,
            icon: "note" as const,
            title: note.title,
            aside: note.path.split("/").slice(0, -1).join("/"),
            keywords: `${note.path} ${note.excerpt}`,
            run: () =>
              dispatchShell({
                type: "set-main-view",
                view: { kind: "note", sourceId: note.sourceId, path: note.path },
              }),
          })),
      },
    ],
    [applyPreset],
  );

  const activeNotePath = ws.mainView.kind === "note" ? ws.mainView.path : undefined;
  const activeNote =
    (activeNotePath ? SAMPLE_OBSIDIAN_NOTES.find((n) => n.path === activeNotePath) : undefined) ??
    SAMPLE_OBSIDIAN_NOTES[0]!;

  const activePresetInfo = FLOW_PRESETS.find((p) => p.id === preset)!;

  return (
    <div {...stylex.props(styles.page)}>
      {/* Flow scenario switcher */}
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(styles.presets)}>
          {FLOW_PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <Button
                key={item.id}
                variant="ghost"
                xstyle={[styles.preset, active && styles.presetActive]}
                onClick={() => applyPreset(item.id)}
              >
                {item.label}
              </Button>
            );
          })}
        </div>
        <div {...stylex.props(styles.buttonRow)}>
          {ws.mainView.kind === "thread" && (
            <Button onClick={startStreamReplay}>
              <V2Icon name="sparkle" size={12} />
              Stream reply
            </Button>
          )}
          <Button onClick={() => dispatchShell({ type: "open-palette", pluginId: "obsidian" })}>
            <V2Icon name="command" size={12} />
            Palette (⌘K)
          </Button>
        </div>
      </div>

      <div {...stylex.props(styles.presetNote)}>{activePresetInfo.note}</div>

      {/* 1:1 Original Med App Shell Frame (full-height left sidebar, 44px top workspace bar, zero bottom rail) */}
      <div data-slot="v2-app-shell" {...stylex.props(styles.shell)}>
        {/* Full-height Left Sidebar matching original Med */}
        {shell.leftSidebarOpen && (
          <aside {...stylex.props(styles.leftSidebar)}>
            {/* Sidebar top row aligned with 44px workspace bar */}
            <div {...stylex.props(styles.leftSidebarBar)}>
              <IconButton
                aria-label="Hide sidebar"
                onClick={() => dispatchShell({ type: "toggle-left-sidebar" })}
              >
                <V2Icon name="sidebar-left" size={15} />
              </IconButton>
              <IconButton aria-label="Back" disabled>
                <V2Icon name="arrow-left" size={14} />
              </IconButton>
              <IconButton aria-label="Forward" disabled>
                <V2Icon name="arrow-right" size={14} />
              </IconButton>
            </div>

            {/* Quiet top actions (+ New, Notifications — no Superagent) */}
            <div {...stylex.props(styles.topActions)}>
              <Button
                variant="ghost"
                xstyle={[styles.navRow, styles.actionRow]}
                onClick={() => applyPreset("session")}
              >
                <V2Icon name="plus" size={14} xstyle={styles.muted} />
                <span>New</span>
              </Button>
              <Button
                variant="ghost"
                xstyle={[
                  styles.navRow,
                  styles.actionRow,
                  sidebarView === "notifications" ? styles.navRowActive : styles.navRowStill,
                ]}
                onClick={() =>
                  setSidebarView((v) => (v === "notifications" ? "threads" : "notifications"))
                }
              >
                <V2Icon name="bell" size={14} xstyle={styles.muted} />
                <span {...stylex.props(styles.navLabel)}>Notifications</span>
                {unreadNotifications > 0 && <span {...stylex.props(styles.unreadDot)} />}
              </Button>
            </div>

            {/* Sidebar body: Threads (Pinned + Recent), Notifications, or Archived */}
            <div {...stylex.props(styles.leftSidebarBody)}>
              {sidebarView === "notifications" ? (
                <NotificationsView
                  items={notifications}
                  onBack={() => setSidebarView("threads")}
                  onSelect={(item) => {
                    setNotifications((prev) =>
                      prev.map((entry) =>
                        entry.id === item.id ? { ...entry, unread: false } : entry,
                      ),
                    );
                    dispatchSidebar({ type: "select", id: item.threadId });
                    dispatchShell({ type: "select-workspace", workspaceId: item.threadId });
                    setSidebarView("threads");
                  }}
                  onMarkAllRead={() =>
                    setNotifications((prev) => prev.map((entry) => ({ ...entry, unread: false })))
                  }
                />
              ) : sidebarView === "archived" ? (
                <ArchivedView
                  items={archivedItems}
                  onBack={() => setSidebarView("threads")}
                  onRestore={(item) => {
                    dispatchSidebar({ type: "unarchive", id: item.id });
                    setSidebarView("threads");
                  }}
                  onDelete={(item) => dispatchSidebar({ type: "delete", id: item.id })}
                />
              ) : (
                <SidebarList
                  state={sidebar}
                  dispatch={dispatchSidebar}
                  onSelect={(item) =>
                    dispatchShell({ type: "select-workspace", workspaceId: item.id })
                  }
                />
              )}
            </div>

            {/* Bottom quiet navigation links (matching original Med — no bottom status rail) */}
            <div {...stylex.props(styles.bottomLinks)}>
              {(
                [
                  {
                    icon: "history",
                    label: "Archived",
                    active: sidebarView === "archived",
                    run: () => setSidebarView((v) => (v === "archived" ? "threads" : "archived")),
                  },
                  {
                    icon: "pr",
                    label: "Pull requests",
                    active: false,
                    run: () => applyPreset("github-pr"),
                  },
                  {
                    icon: "dashboard",
                    label: "Dashboards",
                    active: false,
                    run: () => dispatchShell({ type: "open-right-panel", panel: "dashboard" }),
                  },
                  {
                    icon: "note",
                    label: "Notes",
                    active: false,
                    run: () => dispatchShell({ type: "open-palette", pluginId: "obsidian" }),
                  },
                  {
                    icon: "settings",
                    label: "Settings",
                    active: false,
                    run: () => dispatchShell({ type: "open-palette" }),
                  },
                ] as const
              ).map((entry) => (
                <Button
                  key={entry.label}
                  variant="ghost"
                  xstyle={[styles.navRow, styles.linkRow, entry.active && styles.navRowActive]}
                  onClick={entry.run}
                >
                  <V2Icon name={entry.icon} size={14} />
                  <span>{entry.label}</span>
                </Button>
              ))}
            </div>
          </aside>
        )}

        {/* Right Workspace Area: 44px Top Bar + Main Canvas + Right Sidebar */}
        <div {...stylex.props(styles.workspace)}>
          <header {...stylex.props(styles.workspaceBar)}>
            <div {...stylex.props(styles.workspaceBarStart)}>
              {!shell.leftSidebarOpen && (
                <IconButton
                  aria-label="Show sidebar"
                  onClick={() => dispatchShell({ type: "toggle-left-sidebar" })}
                >
                  <V2Icon name="sidebar-left" size={15} />
                </IconButton>
              )}

              {/* Quiet inline repo + branch header matching original Med */}
              <Button
                variant="ghost"
                aria-label={`Repository: ${currentRepo.name}`}
                title="Switch repository"
                xstyle={[styles.crumb, styles.crumbRepo]}
                onClick={() => {
                  const idx = SAMPLE_REPOS.findIndex((r) => r.id === ws.repoId);
                  const next = SAMPLE_REPOS[(idx + 1) % SAMPLE_REPOS.length]!;
                  dispatchShell({ type: "set-repo", repoId: next.id, branch: next.branches[0] });
                }}
              >
                {currentRepo.name}
              </Button>
              <Button
                variant="ghost"
                aria-label={`Branch: ${ws.branch}`}
                title="Switch branch"
                xstyle={[styles.crumb, styles.crumbBranch]}
                onClick={() => {
                  const branches: readonly string[] = currentRepo.branches;
                  const idx = branches.indexOf(ws.branch);
                  const next = branches[(idx + 1) % branches.length]!;
                  dispatchShell({ type: "set-branch", branch: next });
                }}
              >
                <V2Icon name="branch" size={13} xstyle={styles.faint} />
                <span>{ws.branch}</span>
              </Button>
              {statusBanner && <span {...stylex.props(styles.statusBanner)}>· {statusBanner}</span>}
            </div>

            {/* Quiet borderless icon strip matching original Med top-right */}
            <div {...stylex.props(styles.panelToggles)}>
              {RIGHT_PANELS.map((panel) => {
                const active = ws.rightSidebarOpen && ws.rightPanel === panel.id;
                return (
                  <IconButton
                    key={panel.id}
                    active={active}
                    data-active={active ? "true" : "false"}
                    title={panel.label}
                    aria-label={`${panel.label} panel`}
                    onClick={() => dispatchShell({ type: "select-right-panel", panel: panel.id })}
                  >
                    <V2Icon name={panel.icon} size={15} />
                  </IconButton>
                );
              })}
              <span {...stylex.props(styles.panelTogglesRule)} />
              <IconButton
                active={ws.rightSidebarOpen}
                data-active={ws.rightSidebarOpen ? "true" : "false"}
                aria-label="Toggle secondary sidebar"
                onClick={() => dispatchShell({ type: "toggle-right-sidebar" })}
              >
                <V2Icon name="sidebar-right" size={15} />
              </IconButton>
            </div>
          </header>

          {/* Main + Right Sidebar body (stretches cleanly to bottom — zero bottom rail!) */}
          <div {...stylex.props(styles.workspaceBody)}>
            <main {...stylex.props(styles.main)}>
              {ws.mainView.kind === "thread" && (
                <SessionThreadView
                  store={stream}
                  triggerOptions={SAMPLE_TRIGGER_OPTIONS}
                  height="100%"
                  reviewDock={{
                    reviewId: "rev-prebound-1",
                    files: 3,
                    added: 142,
                    removed: 28,
                  }}
                  onSend={(payload) => {
                    dispatchStream({
                      type: "user-turn",
                      id: `u-${Date.now()}`,
                      createdAt: "just now",
                      text: payload.text,
                    });
                    startStreamReplay();
                  }}
                  onStop={stopReplay}
                  onOpenReview={(reviewId) =>
                    dispatchShell({ type: "attach-review", reviewId, openPanel: true })
                  }
                  onWikiLink={openNoteByName}
                />
              )}

              {ws.mainView.kind === "pull-request" && (
                <div {...stylex.props(styles.pullRequestView)}>
                  <PullRequestView
                    pr={SAMPLE_PR_DETAIL}
                    files={SAMPLE_DIFF_FILES}
                    review={ghReview}
                    onToggleConnector={() =>
                      dispatchGh({
                        type: "set-connector",
                        ready: !ghReview.connectorReady,
                        viewerLogin: "zsheng",
                      })
                    }
                    onAddGitHubComment={(path, line, body) =>
                      dispatchGh({
                        type: "add-pending",
                        id: `gh-${Date.now()}`,
                        prNumber: SAMPLE_PR_DETAIL.number,
                        path,
                        line,
                        body,
                        createdAt: "just now",
                      })
                    }
                    onReplyGitHub={(threadId, body) =>
                      dispatchGh({
                        type: "reply",
                        threadId,
                        replyId: `gh-r-${Date.now()}`,
                        body,
                        createdAt: "just now",
                      })
                    }
                    onToggleResolveGitHub={(threadId) =>
                      dispatchGh({ type: "toggle-resolve", threadId })
                    }
                    onSubmitReview={(event) =>
                      dispatchGh({ type: "submit-review", event, submittedAt: "just now" })
                    }
                    onOpenInThread={() => applyPreset("session")}
                  />
                </div>
              )}

              {ws.mainView.kind === "diff" && (
                <div {...stylex.props(styles.diffView)}>
                  <div {...stylex.props(styles.buttonRow)}>
                    <Button
                      variant={diffSubMode === "branch" ? "primary" : "outline"}
                      onClick={() => setDiffSubMode("branch")}
                    >
                      Working / Branch Diff
                    </Button>
                    <Button
                      variant={diffSubMode === "commit" ? "primary" : "outline"}
                      onClick={() => setDiffSubMode("commit")}
                    >
                      Commit Diff
                    </Button>
                  </div>
                  {diffSubMode === "branch" ? (
                    <BranchDiffView
                      baseRef="main"
                      headRef={ws.branch}
                      files={branchFiles}
                      onToggleStage={(path) =>
                        setBranchFiles((prev) =>
                          prev.map((f) => (f.path === path ? { ...f, staged: !f.staged } : f)),
                        )
                      }
                      onCommit={(msg) => {
                        setStatusBanner(`Committed "${msg}" on ${ws.branch}`);
                        setBranchFiles((prev) => prev.map((f) => ({ ...f, staged: false })));
                      }}
                    />
                  ) : (
                    <CommitDiffView commit={SAMPLE_COMMIT_DIFF} />
                  )}
                </div>
              )}

              {ws.mainView.kind === "note" && (
                <div {...stylex.props(styles.noteView)}>
                  <div {...stylex.props(styles.noteHead)}>
                    <div {...stylex.props(styles.inlineRow)}>
                      <span {...stylex.props(styles.noteSource)}>
                        <V2Icon name="note" size={13} xstyle={styles.muted} />
                        {activeNote.sourceName}
                      </span>
                      <span {...stylex.props(text.mono, styles.faint)}>{activeNote.path}</span>
                    </div>
                    <span {...stylex.props(styles.faint)}>{activeNote.updatedAt}</span>
                  </div>
                  <MarkdownSurface markdown={activeNote.markdown} onWikiLink={openNoteByName} />
                </div>
              )}
            </main>

            {/* Independent Right Secondary Sidebar */}
            {ws.rightSidebarOpen && (
              <aside
                data-slot="right-sidebar"
                data-panel={ws.rightPanel}
                {...stylex.props(
                  styles.rightSidebar,
                  ws.rightPanel === "inspector"
                    ? styles.rightSidebarInspector
                    : styles.rightSidebarPanel,
                )}
              >
                {ws.rightPanel === "inspector" && (
                  <div {...stylex.props(styles.inspector)}>
                    {/* Thread section */}
                    <div>
                      <div {...stylex.props(styles.sectionLabel)}>Thread</div>
                      <div {...stylex.props(styles.panelStackTight)}>
                        <div {...stylex.props(styles.inlineRow)}>
                          <V2Icon name="repo" size={14} xstyle={styles.faint} />
                          <span>{currentRepo.name}</span>
                        </div>
                        <div {...stylex.props(styles.inlineRow)}>
                          <V2Icon name="branch" size={14} xstyle={styles.faint} />
                          <span {...stylex.props(styles.value)}>{ws.branch}</span>
                        </div>
                      </div>
                    </div>

                    {/* Agent section */}
                    <div>
                      <div {...stylex.props(styles.sectionLabel)}>Agent</div>
                      <div {...stylex.props(styles.inlineRow)}>
                        <V2Icon name="sparkle" size={14} xstyle={styles.muted} />
                        <span {...stylex.props(styles.agentName)}>Claude Opus</span>
                        <span {...stylex.props(styles.agentState)}>
                          {stream.status === "streaming" ? "Running" : "Not running"}
                        </span>
                      </div>
                    </div>

                    {/* Reviews list matching original Med right rail */}
                    <div {...stylex.props(styles.reviews)}>
                      <div {...stylex.props(styles.sectionLabel, styles.sectionLabelTight)}>
                        Reviews
                      </div>
                      <div {...stylex.props(styles.reviewList)}>
                        {INSPECTOR_REVIEWS.map((rev, idx) => {
                          const isCurrent = ws.activeReviewId
                            ? ws.activeReviewId === rev.id
                            : idx === 0;
                          return (
                            <button
                              key={rev.id}
                              type="button"
                              onClick={() =>
                                dispatchShell({
                                  type: "attach-review",
                                  reviewId: rev.id,
                                  openPanel: true,
                                })
                              }
                              {...stylex.props(
                                styles.reviewRow,
                                isCurrent && styles.reviewRowCurrent,
                              )}
                            >
                              <V2Icon name="review" size={13} xstyle={styles.faint} />
                              <span {...stylex.props(text.truncate, styles.reviewTitle)}>
                                {rev.title}
                              </span>
                              <span {...stylex.props(styles.reviewMeta)}>{rev.meta}</span>
                              {rev.unread && !isCurrent && (
                                <span {...stylex.props(styles.unreadDot, styles.unreadDotFixed)} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Spend footer inside right inspector */}
                    <div {...stylex.props(styles.spend)}>
                      <div {...stylex.props(styles.spendRow, styles.spendTotal)}>
                        <span {...stylex.props(styles.spendLabel)}>Spend</span>
                        <span {...stylex.props(text.num, styles.value)}>$14.20</span>
                      </div>
                      <div {...stylex.props(styles.spendRow, styles.spendShare)}>
                        <span>Claude Opus</span>
                        <span {...stylex.props(text.num)}>$14.20</span>
                      </div>
                    </div>
                  </div>
                )}

                {ws.rightPanel === "review" && (
                  <GuidedReviewView
                    review={SAMPLE_GUIDED_REVIEW}
                    agentComments={agentComments}
                    onAddAgentComment={(path, line, body) =>
                      dispatchAgent({
                        type: "add-draft",
                        id: `ac-${Date.now()}`,
                        path,
                        line,
                        body,
                        createdAt: "just now",
                      })
                    }
                    onSendAgentComment={(id) => {
                      dispatchAgent({ type: "send-to-agent", ids: [id] });
                      const timer = window.setTimeout(() => {
                        dispatchAgent({
                          type: "agent-reply",
                          threadId: id,
                          replyId: `reply-${Date.now()}`,
                          agentName: "Claude Opus",
                          body: "Updated and verified via unit tests.",
                          createdAt: "just now",
                        });
                      }, 300);
                      replyTimersRef.current.push(timer);
                    }}
                    onUserReplyAgent={(threadId, body) =>
                      dispatchAgent({
                        type: "user-reply",
                        threadId,
                        replyId: `u-${Date.now()}`,
                        body,
                        createdAt: "just now",
                      })
                    }
                    onToggleResolveAgent={(threadId) =>
                      dispatchAgent({ type: "toggle-resolve", threadId })
                    }
                  />
                )}
                {ws.rightPanel === "changes" && (
                  <BranchDiffView
                    baseRef="main"
                    headRef={ws.branch}
                    files={branchFiles}
                    onToggleStage={(path) =>
                      setBranchFiles((prev) =>
                        prev.map((f) => (f.path === path ? { ...f, staged: !f.staged } : f)),
                      )
                    }
                  />
                )}
                {ws.rightPanel === "dashboard" && <DashboardPanel spec={SAMPLE_DASHBOARD} />}
                {ws.rightPanel === "comments" && (
                  <div {...stylex.props(styles.panelStack)}>
                    <div {...stylex.props(styles.panelHeading)}>Comments</div>
                    {agentComments.map((thread) => (
                      <AgentCommentCard
                        key={thread.id}
                        thread={thread}
                        showLocation
                        onSendToAgent={(id) => dispatchAgent({ type: "send-to-agent", ids: [id] })}
                        onToggleResolve={(id) =>
                          dispatchAgent({ type: "toggle-resolve", threadId: id })
                        }
                      />
                    ))}
                  </div>
                )}
                {ws.rightPanel === "pr" && (
                  <div {...stylex.props(styles.panelStack)}>
                    <div {...stylex.props(styles.panelHeading)}>Pull request</div>
                    <div {...stylex.props(styles.pullRequestCard)}>
                      <div {...stylex.props(styles.pullRequestTitle)}>
                        #{SAMPLE_PR_DETAIL.number} {SAMPLE_PR_DETAIL.title}
                      </div>
                      <div {...stylex.props(text.mono, styles.path, styles.pullRequestRepo)}>
                        {SAMPLE_PR_DETAIL.owner}/{SAMPLE_PR_DETAIL.repo}
                      </div>
                      <Button variant="primary" onClick={() => applyPreset("github-pr")}>
                        Open PR
                      </Button>
                    </div>
                  </div>
                )}
                {ws.rightPanel === "files" && (
                  <div {...stylex.props(styles.panelStackTight)}>
                    <div {...stylex.props(styles.panelHeading, styles.panelHeadingSpaced)}>
                      Notes
                    </div>
                    {SAMPLE_OBSIDIAN_NOTES.map((note) => (
                      <button
                        key={note.path}
                        type="button"
                        onClick={() => openNoteByName(note.path)}
                        {...stylex.props(styles.noteLink)}
                      >
                        <div {...stylex.props(styles.noteLinkTitle)}>{note.title}</div>
                        <div {...stylex.props(text.mono, styles.path)}>{note.path}</div>
                      </button>
                    ))}
                  </div>
                )}
              </aside>
            )}
          </div>
        </div>

        {/* Extensible Plugin Command Palette */}
        {shell.paletteOpen && (
          <CommandPalette
            plugins={palettePlugins}
            initialPluginId={shell.palettePluginId}
            onClose={() => dispatchShell({ type: "close-palette" })}
          />
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  page: {
    paddingTop: 16,
    paddingInline: 20,
    paddingBottom: 28,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },

  // The row above the shell: the flow presets and the fixture actions.
  toolbar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap",
  },
  presets: {
    display: "inline-flex",
    padding: 2,
    borderRadius: 9,
    backgroundColor: tokens.fill,
    gap: 2,
    flexWrap: "wrap",
  },
  // Plain values: a preset does not change on hover.
  preset: {
    height: 26,
    paddingBlock: 0,
    paddingInline: 10,
    fontSize: 12,
    backgroundColor: "transparent",
    color: tokens.muted,
    boxShadow: "none",
  },
  presetActive: {
    backgroundColor: tokens.menu,
    color: tokens.text,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.14)",
  },
  buttonRow: { display: "flex", gap: 6 },
  presetNote: { fontSize: 12, color: tokens.muted },

  shell: {
    position: "relative",
    height: 700,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    backgroundColor: tokens.canvas,
    overflow: "hidden",
    display: "flex",
  },

  leftSidebar: {
    width: 244,
    flexShrink: 0,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: tokens.line,
    backgroundColor: tokens.panel,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
  },
  leftSidebarBar: {
    height: 44,
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 2,
    paddingBlock: 0,
    paddingInline: 10,
    color: tokens.muted,
  },
  topActions: {
    paddingTop: 0,
    paddingInline: 8,
    paddingBottom: 6,
    display: "flex",
    flexDirection: "column",
    gap: 1,
  },
  leftSidebarBody: {
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: 0,
    paddingInline: 8,
  },
  bottomLinks: {
    paddingTop: 8,
    paddingInline: 8,
    paddingBottom: 10,
    display: "flex",
    flexDirection: "column",
    gap: 1,
  },

  // A full-width row in the left sidebar: an icon, then a label.
  navRow: {
    paddingBlock: 0,
    paddingInline: 10,
    justifyContent: "flex-start",
    gap: 9,
    fontSize: 13,
  },
  // A top action keeps the text colour; it takes the ghost button's hover fill.
  actionRow: { height: 32, color: tokens.text },
  // A bottom link is muted and does not change on hover.
  linkRow: { height: 30, color: tokens.muted, backgroundColor: "transparent" },
  navRowActive: { color: tokens.text, backgroundColor: tokens.fill },
  // Notifications, when its view is closed, does not fill on hover.
  navRowStill: { backgroundColor: "transparent" },
  navLabel: { flex: "1", textAlign: "left" },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  unreadDotFixed: { flexShrink: 0 },

  // Tones for an icon or a short piece of text.
  muted: { color: tokens.muted },
  faint: { color: tokens.faint },
  value: { color: tokens.text },
  // An icon or a name and the text after it, on one line.
  inlineRow: { display: "flex", alignItems: "center", gap: 8 },
  // A path under a title, in code type.
  path: { fontSize: 11, color: tokens.faint },

  workspace: { flex: "1", minWidth: 0, display: "flex", flexDirection: "column" },
  workspaceBar: {
    height: 44,
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingBlock: 0,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    backgroundColor: tokens.canvas,
  },
  workspaceBarStart: { display: "flex", alignItems: "center", gap: 10, minWidth: 0 },
  // The repository and the branch in the bar. Each keeps its colour on hover.
  crumb: { height: 28, paddingBlock: 0, paddingInline: 6 },
  crumbRepo: { fontSize: 13, fontWeight: 560, color: tokens.text },
  crumbBranch: { fontSize: 12.5, color: tokens.muted, gap: 5 },
  statusBanner: { fontSize: 12, color: tokens.accent },
  panelToggles: { display: "flex", alignItems: "center", gap: 2 },
  panelTogglesRule: {
    width: 1,
    height: 15,
    backgroundColor: tokens.line,
    marginBlock: 0,
    marginInline: 4,
  },
  workspaceBody: { flex: "1", minHeight: 0, display: "flex" },
  main: { flex: "1", minWidth: 0, minHeight: 0, overflowY: "auto" },

  pullRequestView: { paddingBlock: 18, paddingInline: 22 },
  diffView: {
    paddingBlock: 16,
    paddingInline: 20,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  noteView: { paddingBlock: 18, paddingInline: 24 },
  noteHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 12,
  },
  noteSource: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontWeight: 520,
    color: tokens.text,
  },

  rightSidebar: {
    flexShrink: 0,
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.line,
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
  },
  rightSidebarInspector: {
    width: 284,
    backgroundColor: tokens.canvas,
    paddingTop: 14,
    paddingInline: 14,
    paddingBottom: 12,
  },
  rightSidebarPanel: {
    width: 440,
    backgroundColor: tokens.panel,
    padding: 12,
  },

  inspector: {
    flex: "1",
    display: "flex",
    flexDirection: "column",
    gap: 18,
    fontSize: 13,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: 500,
    color: tokens.muted,
    marginBottom: 8,
  },
  sectionLabelTight: { marginBottom: 6 },
  agentName: { flex: "1" },
  agentState: { fontSize: 12, color: tokens.faint },
  reviews: { flex: "1", minHeight: 0 },
  reviewList: { display: "flex", flexDirection: "column", gap: 1 },
  reviewRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: 30,
    paddingBlock: 0,
    paddingInline: 8,
    marginInline: -8,
    borderWidth: 0,
    borderRadius: 7,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    textAlign: "left",
    cursor: "pointer",
  },
  reviewRowCurrent: { backgroundColor: tokens.fill },
  reviewTitle: { flex: "1", minWidth: 0 },
  reviewMeta: { fontSize: 11.5, color: tokens.faint, whiteSpace: "nowrap" },
  spend: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
    paddingTop: 10,
    fontSize: 12,
  },
  spendRow: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  spendTotal: { marginBottom: 4 },
  spendShare: { fontSize: 11.5, color: tokens.faint },
  spendLabel: { color: tokens.muted, fontWeight: 500 },

  // The other right panels: a heading over a column of cards.
  panelStack: { display: "flex", flexDirection: "column", gap: 10 },
  panelStackTight: { display: "flex", flexDirection: "column", gap: 6 },
  panelHeading: { fontSize: 12.5, fontWeight: 550 },
  panelHeadingSpaced: { marginBottom: 4 },
  pullRequestCard: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.ghBorder,
    backgroundColor: tokens.ghBg,
    fontSize: 12.5,
  },
  pullRequestTitle: { fontWeight: 550, marginBottom: 4 },
  pullRequestRepo: { marginBottom: 10 },
  noteLink: {
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    textAlign: "left",
    cursor: "pointer",
  },
  noteLinkTitle: { fontSize: 12.5, fontWeight: 520 },
});
