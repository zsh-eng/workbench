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
    label: "4. GitHub PR (Enterprise gh)",
    note: "Timeline, commits, CI check logs, Files Changed, and remote GitHub review comments on github.enterprise.corp.",
  },
  {
    id: "obsidian-palette",
    label: "5. Obsidian Notes & Palettes",
    note: "Open Obsidian notes anytime via [[wikilinks]] or the extensible ⌘K plugin palette; Dashboard panel in right sidebar.",
  },
];

const RIGHT_PANELS: readonly { id: RightPanelKind; icon: V2IconName; label: string }[] = [
  { id: "changes", icon: "changes", label: "Changes" },
  { id: "review", icon: "review", label: "Review" },
  { id: "pr", icon: "pr", label: "PR" },
  { id: "comments", icon: "comments", label: "Comments" },
  { id: "dashboard", icon: "dashboard", label: "Dashboard" },
  { id: "files", icon: "files", label: "Notes" },
];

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

      {/* Live App Shell Frame (preserving Med's clean spatial hierarchy without extra clutter) */}
      <div
        data-slot="v2-app-shell"
        style={{
          position: "relative",
          height: 680,
          borderRadius: "var(--v2-radius-lg)",
          border: "1px solid var(--v2-line-strong)",
          background: "var(--v2-canvas)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Top quiet workspace bar */}
        <header
          style={{
            height: 40,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "0 10px",
            borderBottom: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="v2-icon-btn"
              data-active={shell.leftSidebarOpen ? "true" : "false"}
              aria-label="Toggle sidebar"
              onClick={() => dispatchShell({ type: "toggle-left-sidebar" })}
            >
              <V2Icon name="sidebar-left" size={15} />
            </button>

            {/* Deterministic Repo + Branch pickers (immune to right-panel switches) */}
            <select
              aria-label="Active repository"
              value={ws.repoId}
              onChange={(event) => {
                const repo =
                  SAMPLE_REPOS.find((r) => r.id === event.target.value) ?? SAMPLE_REPOS[0];
                dispatchShell({ type: "set-repo", repoId: repo.id, branch: repo.branches[0] });
              }}
              style={{
                height: 26,
                padding: "0 8px",
                borderRadius: 6,
                border: 0,
                background: "var(--v2-fill)",
                color: "var(--v2-text)",
                fontFamily: "var(--v2-font-ui)",
                fontSize: 12.5,
                fontWeight: 520,
                cursor: "pointer",
                outline: "none",
              }}
            >
              {SAMPLE_REPOS.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Active branch"
              value={ws.branch}
              onChange={(event) =>
                dispatchShell({ type: "set-branch", branch: event.target.value })
              }
              className="v2-mono"
              style={{
                height: 26,
                padding: "0 8px",
                borderRadius: 6,
                border: 0,
                background: "transparent",
                color: "var(--v2-muted)",
                fontSize: 11.5,
                cursor: "pointer",
                outline: "none",
              }}
            >
              {currentRepo.branches.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </select>
          </div>

          {/* Right sidebar panel icon strip — decoupled from repo/branch */}
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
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
                  <V2Icon name={panel.icon} size={14} />
                </button>
              );
            })}
            <span style={{ width: 1, height: 16, background: "var(--v2-line)", margin: "0 4px" }} />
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

        {/* Body: Left Sidebar + Focused Main + Independent Right Sidebar */}
        <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
          {shell.leftSidebarOpen && (
            <aside
              style={{
                width: 264,
                flexShrink: 0,
                borderRight: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
                padding: 10,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <SidebarList
                state={sidebar}
                dispatch={dispatchSidebar}
                compact
                onSelect={(item) =>
                  dispatchShell({ type: "select-workspace", workspaceId: item.id })
                }
              />

              {/* Quiet footer shortcuts matching Med's existing calm design */}
              <div
                style={{
                  borderTop: "1px solid var(--v2-line)",
                  paddingTop: 8,
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  className="v2-btn v2-btn-ghost"
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => applyPreset("github-pr")}
                >
                  <V2Icon name="pr" size={13} />
                  Pull requests
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn-ghost"
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => dispatchShell({ type: "open-palette", pluginId: "obsidian" })}
                >
                  <V2Icon name="note" size={13} />
                  Obsidian notes
                </button>
              </div>
            </aside>
          )}

          {/* Main focused canvas */}
          <main style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: "auto" }}>
            {ws.mainView.kind === "thread" && (
              <SessionThreadView
                store={stream}
                triggerOptions={SAMPLE_TRIGGER_OPTIONS}
                height="100%"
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
                style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 12 }}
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
                        gap: 5,
                        fontWeight: 550,
                        color: "var(--v2-purple)",
                      }}
                    >
                      <V2Icon name="note" size={12} />
                      {activeNote.sourceName}
                    </span>
                    <span className="v2-mono" style={{ color: "var(--v2-muted)" }}>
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
                width: 440,
                flexShrink: 0,
                borderLeft: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
                padding: 12,
                overflowY: "auto",
              }}
            >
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
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>Session Agent Comments</div>
                  {agentComments.map((thread) => (
                    <AgentCommentCard
                      key={thread.id}
                      thread={thread}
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
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>Linked Enterprise PR</div>
                  <div
                    style={{
                      padding: 12,
                      borderRadius: "var(--v2-radius-md)",
                      border: "1px solid var(--v2-gh-border)",
                      background: "var(--v2-gh-bg)",
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      #{SAMPLE_PR_DETAIL.number} {SAMPLE_PR_DETAIL.title}
                    </div>
                    <div
                      className="v2-mono"
                      style={{ fontSize: 11, color: "var(--v2-muted)", marginBottom: 10 }}
                    >
                      {SAMPLE_PR_DETAIL.host}/{SAMPLE_PR_DETAIL.owner}/{SAMPLE_PR_DETAIL.repo}
                    </div>
                    <button
                      type="button"
                      className="v2-btn v2-btn-primary"
                      onClick={() => applyPreset("github-pr")}
                    >
                      Open full PR view
                    </button>
                  </div>
                </div>
              )}
              {ws.rightPanel === "files" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                    Obsidian Notes
                  </div>
                  {SAMPLE_OBSIDIAN_NOTES.map((note) => (
                    <button
                      key={note.path}
                      type="button"
                      onClick={() => openNoteByName(note.path)}
                      style={{
                        padding: "8px 10px",
                        borderRadius: "var(--v2-radius-sm)",
                        border: "1px solid var(--v2-line)",
                        background: "var(--v2-canvas)",
                        color: "var(--v2-text)",
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 550 }}>{note.title}</div>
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

        {/* Quiet Bottom Bar */}
        <footer
          style={{
            height: 26,
            flexShrink: 0,
            padding: "0 12px",
            borderTop: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 11,
            color: "var(--v2-muted)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span
                style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--v2-green)" }}
              />
              Connected
            </span>
            <span className="v2-mono">
              {currentRepo.name} · {ws.branch}
            </span>
            {statusBanner && <span style={{ color: "var(--v2-accent)" }}>· {statusBanner}</span>}
          </div>
          <div className="v2-mono" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span>right panel: {ws.rightSidebarOpen ? ws.rightPanel : "hidden"}</span>
            <span>gh: {ghReview.connectorReady ? ghReview.host : "off"}</span>
          </div>
        </footer>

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
