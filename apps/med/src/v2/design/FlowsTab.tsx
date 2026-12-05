import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { agentCommentsReducer, githubReviewReducer } from "../behaviors/comments";
import type { PalettePlugin } from "../behaviors/connectors";
import { createSidebarListState, sidebarListReducer } from "../behaviors/sidebar-list";
import { createStreamStore, streamStoreReducer } from "../behaviors/stream-store";
import {
  activeWorkspace,
  createShellState,
  shellReducer,
  type RightPanelKind,
} from "../behaviors/workspace-shell";
import { AgentCommentCard } from "../primitives/CommentCards";
import { BranchDiffView, CommitDiffView, GuidedReviewView } from "../primitives/DiffViewer";
import { MarkdownSurface } from "../primitives/MarkdownSurface";
import { DashboardPanel, PaletteOverlay } from "../primitives/PaletteAndDashboard";
import { PullRequestView } from "../primitives/PullRequestView";
import { SessionThreadView } from "../primitives/SessionThreadView";
import { SidebarList } from "../primitives/SidebarList";
import { V2Icon, type V2IconName } from "../theme/icons";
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
} from "./fixtures";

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

export function FlowsTab() {
  const [preset, setPreset] = useState<FlowPresetId>("session");
  const [shell, dispatchShell] = useReducer(shellReducer, undefined, () =>
    createShellState(SAMPLE_WORKSPACES, "ws-restart"),
  );
  const [sidebar, dispatchSidebar] = useReducer(sidebarListReducer, undefined, () =>
    createSidebarListState(SAMPLE_SIDEBAR_ITEMS, "ws-restart"),
  );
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

  useEffect(() => {
    const replyTimers = replyTimersRef.current;
    return () => {
      if (streamTimerRef.current !== null) window.clearInterval(streamTimerRef.current);
      for (const timer of replyTimers) window.clearTimeout(timer);
    };
  }, []);

  // Keyboard shortcut Cmd+K opens extensible Plugin Palette.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        dispatchShell({ type: shell.paletteOpen ? "close-palette" : "open-palette" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shell.paletteOpen]);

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

  const palettePlugins: readonly PalettePlugin[] = useMemo(
    () => [
      {
        id: "core",
        title: "Commands",
        placeholder: "Run a Med command, open a PR, or switch view…",
        items: (q) => {
          const all = [
            {
              id: "cmd-pr",
              title: "Open Enterprise PR #418 (ledger)",
              subtitle: "github.enterprise.corp/platform/ledger",
              badge: "gh",
              kind: "pr" as const,
              run: () => applyPreset("github-pr"),
            },
            {
              id: "cmd-review",
              title: "Open session Guided Review",
              subtitle: "Prebound bootstrap & lock-safe restart (r2)",
              badge: "Review",
              kind: "command" as const,
              run: () =>
                dispatchShell({
                  type: "attach-review",
                  reviewId: "rev-prebound-1",
                  openPanel: true,
                }),
            },
            {
              id: "cmd-dash",
              title: "Toggle Dashboard panel",
              subtitle: "Provider-agnostic runtime health dashboard",
              badge: "Panel",
              kind: "command" as const,
              run: () => dispatchShell({ type: "select-right-panel", panel: "dashboard" }),
            },
            {
              id: "cmd-restart",
              title: "Restart Med daemon",
              subtitle: "Prebound handoff (<150 ms on Bun)",
              badge: "Daemon",
              kind: "command" as const,
              run: () => setStatusBanner("Daemon restarted in 118 ms (PID 76968)."),
            },
          ];
          const needle = q.trim().toLowerCase();
          return needle
            ? all.filter(
                (i) =>
                  i.title.toLowerCase().includes(needle) ||
                  (i.subtitle?.toLowerCase().includes(needle) ?? false),
              )
            : all;
        },
      },
      {
        id: "obsidian",
        title: "Obsidian Notes (Plugin)",
        keyword: "note",
        placeholder: "Jump to any Obsidian note written by you or your agents…",
        items: (q) => {
          const needle = q.trim().toLowerCase();
          return SAMPLE_OBSIDIAN_NOTES.filter(
            (n) =>
              !needle ||
              n.title.toLowerCase().includes(needle) ||
              n.path.toLowerCase().includes(needle) ||
              n.excerpt.toLowerCase().includes(needle),
          ).map((note) => ({
            id: `note:${note.path}`,
            title: note.title,
            subtitle: `${note.path} · ${note.updatedAt}`,
            badge: "Obsidian",
            kind: "note" as const,
            run: () =>
              dispatchShell({
                type: "set-main-view",
                view: { kind: "note", sourceId: note.sourceId, path: note.path },
              }),
          }));
        },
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
    <div style={{ padding: "16px 20px 28px", display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Flow scenario switcher */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            padding: 2,
            borderRadius: 9,
            background: "var(--v2-fill)",
            gap: 2,
            flexWrap: "wrap",
          }}
        >
          {FLOW_PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="v2-btn v2-btn-ghost"
                style={{
                  height: 26,
                  padding: "0 10px",
                  fontSize: 12,
                  background: active ? "var(--v2-menu)" : "transparent",
                  color: active ? "var(--v2-text)" : "var(--v2-muted)",
                  boxShadow: active ? "0 1px 2px rgb(0 0 0 / 0.14)" : "none",
                }}
                onClick={() => applyPreset(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {ws.mainView.kind === "thread" && (
            <button type="button" className="v2-btn" onClick={startStreamReplay}>
              <V2Icon name="sparkle" size={12} />
              Stream reply
            </button>
          )}
          <button
            type="button"
            className="v2-btn"
            onClick={() => dispatchShell({ type: "open-palette", pluginId: "obsidian" })}
          >
            <V2Icon name="command" size={12} />
            Palette (⌘K)
          </button>
        </div>
      </div>

      <div style={{ fontSize: 12, color: "var(--v2-muted)" }}>{activePresetInfo.note}</div>

      {/* 1:1 Original Med App Shell Frame (full-height left sidebar, 44px top workspace bar, zero bottom rail) */}
      <div
        data-slot="v2-app-shell"
        style={{
          position: "relative",
          height: 700,
          borderRadius: 12,
          border: "1px solid var(--v2-line-strong)",
          background: "var(--v2-canvas)",
          overflow: "hidden",
          display: "flex",
        }}
      >
        {/* Full-height Left Sidebar matching original Med */}
        {shell.leftSidebarOpen && (
          <aside
            style={{
              width: 244,
              flexShrink: 0,
              borderRight: "1px solid var(--v2-line)",
              background: "var(--v2-panel)",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            {/* Sidebar top row aligned with 44px workspace bar */}
            <div
              style={{
                height: 44,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                gap: 2,
                padding: "0 10px",
                color: "var(--v2-muted)",
              }}
            >
              <button
                type="button"
                className="v2-icon-btn"
                aria-label="Hide sidebar"
                onClick={() => dispatchShell({ type: "toggle-left-sidebar" })}
              >
                <V2Icon name="sidebar-left" size={15} />
              </button>
              <button type="button" className="v2-icon-btn" aria-label="Back" disabled>
                <V2Icon name="arrow-left" size={14} />
              </button>
              <button type="button" className="v2-icon-btn" aria-label="Forward" disabled>
                <V2Icon name="arrow-right" size={14} />
              </button>
            </div>

            {/* Quiet top actions (+ New, Notifications — no Superagent) */}
            <div style={{ padding: "0 8px 6px", display: "flex", flexDirection: "column", gap: 1 }}>
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                style={{
                  height: 32,
                  padding: "0 10px",
                  justifyContent: "flex-start",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--v2-text)",
                }}
                onClick={() => applyPreset("session")}
              >
                <V2Icon name="plus" size={14} style={{ color: "var(--v2-muted)" }} />
                <span>New</span>
              </button>
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                style={{
                  height: 32,
                  padding: "0 10px",
                  justifyContent: "flex-start",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--v2-text)",
                }}
                onClick={() => dispatchShell({ type: "open-palette" })}
              >
                <V2Icon name="bell" size={14} style={{ color: "var(--v2-muted)" }} />
                <span style={{ flex: 1, textAlign: "left" }}>Notifications</span>
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: "var(--v2-accent)",
                  }}
                />
              </button>
            </div>

            {/* Flat Pinned + Recent list with 1:1 pointer lift-up drag-and-drop */}
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 8px" }}>
              <SidebarList
                state={sidebar}
                dispatch={dispatchSidebar}
                onSelect={(item) =>
                  dispatchShell({ type: "select-workspace", workspaceId: item.id })
                }
              />
            </div>

            {/* Bottom quiet navigation links (matching original Med — no bottom status rail) */}
            <div
              style={{ padding: "8px 8px 10px", display: "flex", flexDirection: "column", gap: 1 }}
            >
              {(
                [
                  {
                    icon: "history",
                    label: "Archived",
                    run: () => dispatchShell({ type: "open-palette" }),
                  },
                  { icon: "pr", label: "Pull requests", run: () => applyPreset("github-pr") },
                  {
                    icon: "dashboard",
                    label: "Dashboards",
                    run: () => dispatchShell({ type: "open-right-panel", panel: "dashboard" }),
                  },
                  {
                    icon: "note",
                    label: "Notes",
                    run: () => dispatchShell({ type: "open-palette", pluginId: "obsidian" }),
                  },
                  {
                    icon: "settings",
                    label: "Settings",
                    run: () => dispatchShell({ type: "open-palette" }),
                  },
                ] as const
              ).map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  className="v2-btn v2-btn-ghost"
                  style={{
                    height: 30,
                    padding: "0 10px",
                    justifyContent: "flex-start",
                    gap: 9,
                    fontSize: 13,
                    color: "var(--v2-muted)",
                  }}
                  onClick={entry.run}
                >
                  <V2Icon name={entry.icon} size={14} />
                  <span>{entry.label}</span>
                </button>
              ))}
            </div>
          </aside>
        )}

        {/* Right Workspace Area: 44px Top Bar + Main Canvas + Right Sidebar */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          <header
            style={{
              height: 44,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "0 14px",
              borderBottom: "1px solid var(--v2-line)",
              background: "var(--v2-canvas)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              {!shell.leftSidebarOpen && (
                <button
                  type="button"
                  className="v2-icon-btn"
                  aria-label="Show sidebar"
                  onClick={() => dispatchShell({ type: "toggle-left-sidebar" })}
                >
                  <V2Icon name="sidebar-left" size={15} />
                </button>
              )}

              {/* Quiet inline repo + branch header matching original Med */}
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                aria-label={`Repository: ${currentRepo.name}`}
                title="Switch repository"
                style={{
                  height: 28,
                  padding: "0 6px",
                  fontSize: 13,
                  fontWeight: 560,
                  color: "var(--v2-text)",
                }}
                onClick={() => {
                  const idx = SAMPLE_REPOS.findIndex((r) => r.id === ws.repoId);
                  const next = SAMPLE_REPOS[(idx + 1) % SAMPLE_REPOS.length]!;
                  dispatchShell({ type: "set-repo", repoId: next.id, branch: next.branches[0] });
                }}
              >
                {currentRepo.name}
              </button>
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                aria-label={`Branch: ${ws.branch}`}
                title="Switch branch"
                style={{
                  height: 28,
                  padding: "0 6px",
                  fontSize: 12.5,
                  color: "var(--v2-muted)",
                  gap: 5,
                }}
                onClick={() => {
                  const branches: readonly string[] = currentRepo.branches;
                  const idx = branches.indexOf(ws.branch);
                  const next = branches[(idx + 1) % branches.length]!;
                  dispatchShell({ type: "set-branch", branch: next });
                }}
              >
                <V2Icon name="branch" size={13} style={{ color: "var(--v2-faint)" }} />
                <span>{ws.branch}</span>
              </button>
              {statusBanner && (
                <span style={{ fontSize: 12, color: "var(--v2-accent)" }}>· {statusBanner}</span>
              )}
            </div>

            {/* Quiet borderless icon strip matching original Med top-right */}
            <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
              {RIGHT_PANELS.map((panel) => {
                const active = ws.rightSidebarOpen && ws.rightPanel === panel.id;
                return (
                  <button
                    key={panel.id}
                    type="button"
                    className="v2-icon-btn"
                    data-active={active ? "true" : "false"}
                    title={panel.label}
                    aria-label={`${panel.label} panel`}
                    onClick={() => dispatchShell({ type: "select-right-panel", panel: panel.id })}
                  >
                    <V2Icon name={panel.icon} size={15} />
                  </button>
                );
              })}
              <span
                style={{ width: 1, height: 15, background: "var(--v2-line)", margin: "0 4px" }}
              />
              <button
                type="button"
                className="v2-icon-btn"
                data-active={ws.rightSidebarOpen ? "true" : "false"}
                aria-label="Toggle secondary sidebar"
                onClick={() => dispatchShell({ type: "toggle-right-sidebar" })}
              >
                <V2Icon name="sidebar-right" size={15} />
              </button>
            </div>
          </header>

          {/* Main + Right Sidebar body (stretches cleanly to bottom — zero bottom rail!) */}
          <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
            <main style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: "auto" }}>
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
                <div style={{ padding: "18px 22px" }}>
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
                <div
                  style={{
                    padding: "16px 20px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className={`v2-btn ${diffSubMode === "branch" ? "v2-btn-primary" : ""}`}
                      onClick={() => setDiffSubMode("branch")}
                    >
                      Working / Branch Diff
                    </button>
                    <button
                      type="button"
                      className={`v2-btn ${diffSubMode === "commit" ? "v2-btn-primary" : ""}`}
                      onClick={() => setDiffSubMode("commit")}
                    >
                      Commit Diff
                    </button>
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
                <div style={{ padding: "18px 24px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingBottom: 10,
                      marginBottom: 14,
                      borderBottom: "1px solid var(--v2-line)",
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontWeight: 520,
                          color: "var(--v2-text)",
                        }}
                      >
                        <V2Icon name="note" size={13} style={{ color: "var(--v2-muted)" }} />
                        {activeNote.sourceName}
                      </span>
                      <span className="v2-mono" style={{ color: "var(--v2-faint)" }}>
                        {activeNote.path}
                      </span>
                    </div>
                    <span style={{ color: "var(--v2-faint)" }}>{activeNote.updatedAt}</span>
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
                style={{
                  width: ws.rightPanel === "inspector" ? 284 : 440,
                  flexShrink: 0,
                  borderLeft: "1px solid var(--v2-line)",
                  background:
                    ws.rightPanel === "inspector" ? "var(--v2-canvas)" : "var(--v2-panel)",
                  padding: ws.rightPanel === "inspector" ? "14px 14px 12px" : 12,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {ws.rightPanel === "inspector" && (
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      gap: 18,
                      fontSize: 13,
                    }}
                  >
                    {/* Thread section */}
                    <div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: "var(--v2-muted)",
                          marginBottom: 8,
                        }}
                      >
                        Thread
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <V2Icon name="repo" size={14} style={{ color: "var(--v2-faint)" }} />
                          <span>{currentRepo.name}</span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <V2Icon name="branch" size={14} style={{ color: "var(--v2-faint)" }} />
                          <span style={{ color: "var(--v2-text)" }}>{ws.branch}</span>
                        </div>
                      </div>
                    </div>

                    {/* Agent section */}
                    <div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: "var(--v2-muted)",
                          marginBottom: 8,
                        }}
                      >
                        Agent
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <V2Icon name="sparkle" size={14} style={{ color: "var(--v2-muted)" }} />
                        <span style={{ flex: 1 }}>Claude Opus</span>
                        <span style={{ fontSize: 12, color: "var(--v2-faint)" }}>
                          {stream.status === "streaming" ? "Running" : "Not running"}
                        </span>
                      </div>
                    </div>

                    {/* Reviews list matching original Med right rail */}
                    <div style={{ flex: 1, minHeight: 0 }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: "var(--v2-muted)",
                          marginBottom: 6,
                        }}
                      >
                        Reviews
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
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
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                height: 30,
                                padding: "0 8px",
                                marginInline: -8,
                                border: 0,
                                borderRadius: 7,
                                background: isCurrent ? "var(--v2-fill)" : "transparent",
                                color: "var(--v2-text)",
                                fontFamily: "var(--v2-font-ui)",
                                fontSize: 12.5,
                                textAlign: "left",
                                cursor: "pointer",
                              }}
                            >
                              <V2Icon
                                name="review"
                                size={13}
                                style={{ color: "var(--v2-faint)" }}
                              />
                              <span
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {rev.title}
                              </span>
                              <span
                                style={{
                                  fontSize: 11.5,
                                  color: "var(--v2-faint)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {rev.meta}
                              </span>
                              {rev.unread && !isCurrent && (
                                <span
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: "50%",
                                    background: "var(--v2-accent)",
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Spend footer inside right inspector */}
                    <div
                      style={{
                        borderTop: "1px solid var(--v2-line)",
                        paddingTop: 10,
                        fontSize: 12,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          marginBottom: 4,
                        }}
                      >
                        <span style={{ color: "var(--v2-muted)", fontWeight: 500 }}>Spend</span>
                        <span className="v2-num" style={{ color: "var(--v2-text)" }}>
                          $14.20
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          fontSize: 11.5,
                          color: "var(--v2-faint)",
                        }}
                      >
                        <span>Claude Opus</span>
                        <span className="v2-num">$14.20</span>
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
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 550 }}>Comments</div>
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
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 550 }}>Pull request</div>
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: "1px solid var(--v2-gh-border)",
                        background: "var(--v2-gh-bg)",
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ fontWeight: 550, marginBottom: 4 }}>
                        #{SAMPLE_PR_DETAIL.number} {SAMPLE_PR_DETAIL.title}
                      </div>
                      <div
                        className="v2-mono"
                        style={{ fontSize: 11, color: "var(--v2-faint)", marginBottom: 10 }}
                      >
                        {SAMPLE_PR_DETAIL.owner}/{SAMPLE_PR_DETAIL.repo}
                      </div>
                      <button
                        type="button"
                        className="v2-btn v2-btn-primary"
                        onClick={() => applyPreset("github-pr")}
                      >
                        Open PR
                      </button>
                    </div>
                  </div>
                )}
                {ws.rightPanel === "files" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 550, marginBottom: 4 }}>Notes</div>
                    {SAMPLE_OBSIDIAN_NOTES.map((note) => (
                      <button
                        key={note.path}
                        type="button"
                        onClick={() => openNoteByName(note.path)}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 8,
                          border: "1px solid var(--v2-line)",
                          background: "var(--v2-canvas)",
                          color: "var(--v2-text)",
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 520 }}>{note.title}</div>
                        <div className="v2-mono" style={{ fontSize: 11, color: "var(--v2-faint)" }}>
                          {note.path}
                        </div>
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
          <PaletteOverlay
            plugins={palettePlugins}
            initialPluginId={shell.palettePluginId}
            onClose={() => dispatchShell({ type: "close-palette" })}
          />
        )}
      </div>
    </div>
  );
}
