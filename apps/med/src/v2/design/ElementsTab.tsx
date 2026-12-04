import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  agentCommentsReducer,
  githubReviewReducer,
  type AgentCommentThread,
} from "../behaviors/comments";
import { createSidebarListState, sidebarListReducer } from "../behaviors/sidebar-list";
import {
  createTokenInputState,
  serializeTokenInput,
  tokenInputReducer,
} from "../behaviors/token-input";
import { AgentCommentCard, GitHubCommentCard } from "../primitives/CommentCards";
import { BranchDiffView, CommitDiffView, GuidedReviewView } from "../primitives/DiffViewer";
import { MarkdownSurface } from "../primitives/MarkdownSurface";
import { DashboardPanel } from "../primitives/PaletteAndDashboard";
import { SidebarList } from "../primitives/SidebarList";
import { TokenInput } from "../primitives/TokenInput";
import { V2Icon } from "../theme/icons";
import {
  MOTION_CURVES,
  PALETTE_RAMP,
  type MedThemeMode,
  type MotionCurveSpec,
} from "../theme/tokens";
import {
  SAMPLE_AGENT_COMMENTS,
  SAMPLE_COMMIT_DIFF,
  SAMPLE_DASHBOARD,
  SAMPLE_DIFF_FILES,
  SAMPLE_GITHUB_REVIEW,
  SAMPLE_GUIDED_REVIEW,
  SAMPLE_OBSIDIAN_NOTES,
  SAMPLE_SIDEBAR_ITEMS,
  SAMPLE_TRIGGER_OPTIONS,
} from "./fixtures";

/** Evaluates a cubic-bezier(p1x, p1y, p2x, p2y) curve at parameter t in [0, 1]. */
function evalCubicBezier(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

/** Interactive SVG cubic-bezier visualizer with synchronized live playhead dot. */
function MotionCurveGraph({ curve, playToken }: { curve: MotionCurveSpec; playToken: number }) {
  const [progress, setProgress] = useState(1);
  const [localPlay, setLocalPlay] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const start = performance.now();
    const duration = Math.max(curve.durationMs * 2.6, 520);
    let active = true;
    const tick = (now: number) => {
      if (!active) return;
      const elapsed = now - start;
      const t = Math.min(1, elapsed / duration);
      setProgress(t);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    setProgress(0);
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [curve.durationMs, playToken, localPlay]);

  const pad = 12;
  const size = 104;
  const x0 = pad;
  const y0 = pad + size;
  const x1 = pad + size;
  const y1 = pad;

  const c1x = x0 + curve.p1x * size;
  const c1y = y0 - curve.p1y * size;
  const c2x = x0 + curve.p2x * size;
  const c2y = y0 - curve.p2y * size;

  const bx = evalCubicBezier(progress, curve.p1x, curve.p2x);
  const by = evalCubicBezier(progress, curve.p1y, curve.p2y);
  const dotX = x0 + bx * size;
  const dotY = y0 - by * size;
  const trackX = x0 + by * size;

  return (
    <button
      type="button"
      onClick={() => setLocalPlay((n) => n + 1)}
      title={`Replay ${curve.token} (${curve.durationMs}ms)`}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
        padding: 0,
        border: 0,
        background: "transparent",
        cursor: "pointer",
        color: "var(--v2-text)",
        minWidth: 0,
      }}
    >
      <svg
        viewBox="0 0 128 144"
        style={{ width: "100%", maxWidth: 136, height: "auto", overflow: "visible" }}
      >
        {/* Axes */}
        <path
          d={`M${x0} ${y1} V${y0} H${x1}`}
          fill="none"
          stroke="var(--v2-line-strong)"
          strokeWidth={1}
        />
        {/* Linear reference */}
        <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--v2-line)" strokeWidth={1} />
        {/* Bezier curve */}
        <path
          d={`M${x0} ${y0} C${c1x} ${c1y}, ${c2x} ${c2y}, ${x1} ${y1}`}
          fill="none"
          stroke="var(--v2-accent)"
          strokeWidth={1.75}
          strokeLinecap="round"
        />
        {/* Curve playhead */}
        <circle cx={dotX} cy={dotY} r={3.8} fill="var(--v2-accent)" />
        <circle cx={dotX} cy={dotY} r={7} fill="var(--v2-accent)" opacity={0.18} />

        {/* Synchronized horizontal motion track */}
        <line x1={x0} y1={134} x2={x1} y2={134} stroke="var(--v2-line-strong)" strokeWidth={1} />
        <circle cx={trackX} cy={134} r={3.5} fill="var(--v2-accent)" />
      </svg>
      <span className="v2-mono" style={{ fontSize: 11, color: "var(--v2-muted)" }}>
        {curve.token}
      </span>
    </button>
  );
}

export function ElementsTab({ theme }: { theme: MedThemeMode }) {
  const [motionPlay, setMotionPlay] = useState(0);
  const [diffDisplay, setDiffDisplay] = useState<"unified" | "split">("unified");
  const [agentLive, setAgentLive] = useState(false);

  const [sidebarState, dispatchSidebar] = useReducer(sidebarListReducer, undefined, () =>
    createSidebarListState(SAMPLE_SIDEBAR_ITEMS, SAMPLE_SIDEBAR_ITEMS[0]?.id ?? null),
  );
  const [tokenState, dispatchToken] = useReducer(tokenInputReducer, undefined, () =>
    createTokenInputState(
      [
        {
          id: "seed-1",
          kind: "file",
          value: "apps/med/src/v2/behaviors/token-input.ts",
          label: "token-input.ts",
        },
        {
          id: "seed-2",
          kind: "note",
          value: "Notes/Clean-Slate-Architecture.md",
          label: "Clean-Slate-Architecture.md",
        },
      ],
      "Add undo stack and verify",
    ),
  );
  const [agentComments, dispatchAgent] = useReducer(agentCommentsReducer, SAMPLE_AGENT_COMMENTS);
  const [ghReview, dispatchGh] = useReducer(githubReviewReducer, SAMPLE_GITHUB_REVIEW);
  const [diffMode, setDiffMode] = useState<"guided" | "branch" | "commit">("guided");
  const [branchFiles, setBranchFiles] = useState(SAMPLE_DIFF_FILES);
  const [clickedWiki, setClickedWiki] = useState<string | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const replyTimersRef = useRef<number[]>([]);

  useEffect(() => {
    const timers = replyTimersRef.current;
    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, []);

  const serializedToken = useMemo(() => serializeTokenInput(tokenState), [tokenState]);

  const sendToAgent = (threadId: string) => {
    dispatchAgent({ type: "send-to-agent", ids: [threadId] });
    const timer = window.setTimeout(() => {
      dispatchAgent({
        type: "agent-reply",
        threadId,
        replyId: `ar-${Date.now()}`,
        agentName: "Claude Opus",
        body: "Updated `GhCliConnector` to accept `GH_HOST` per request with unit test coverage.",
        createdAt: "just now",
      });
    }, 320);
    replyTimersRef.current.push(timer);
  };

  return (
    <div className="v2-bento-stage">
      <div className="v2-bento-grid">
        {/* ROW 1 LEFT: Tactile Controls & Physicality (5 cols) */}
        <section className="v2-bento-card v2-span-5" style={{ minHeight: 204 }}>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 20,
              paddingBlock: 8,
            }}
          >
            {/* Top floating chrome bar */}
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <button
                type="button"
                className="v2-icon-btn"
                title="Toggle left sidebar"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  background: "var(--v2-fill)",
                }}
              >
                <V2Icon name="sidebar-left" size={14} />
              </button>

              <button
                type="button"
                className="v2-floating-pill"
                onClick={() => setAgentLive((live) => !live)}
                title="Toggle live status"
              >
                <span
                  className={agentLive ? "v2-pulse" : undefined}
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: agentLive ? "var(--v2-accent)" : "var(--v2-green)",
                  }}
                />
                <span>{agentLive ? "Claude Opus · streaming" : "Claude Opus · ready"}</span>
              </button>

              <button
                type="button"
                className="v2-icon-btn"
                title="Toggle right panel"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  background: "var(--v2-fill)",
                }}
              >
                <V2Icon name="sidebar-right" size={14} />
              </button>
            </div>

            {/* Bottom tactile action row */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div
                style={{
                  display: "inline-flex",
                  padding: 2,
                  borderRadius: 999,
                  background: "var(--v2-fill)",
                }}
              >
                {(["unified", "split"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className="v2-btn v2-btn-ghost v2-btn-pill"
                    onClick={() => setDiffDisplay(mode)}
                    style={{
                      height: 26,
                      padding: "0 11px",
                      fontSize: 12,
                      background: diffDisplay === mode ? "var(--v2-menu)" : "transparent",
                      color: diffDisplay === mode ? "var(--v2-text)" : "var(--v2-muted)",
                      boxShadow: diffDisplay === mode ? "0 1px 2px rgb(0 0 0 / 0.14)" : "none",
                    }}
                  >
                    {mode === "unified" ? "Unified" : "Split"}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="v2-btn v2-btn-primary v2-btn-pill"
                style={{ height: 32, padding: "0 15px", fontSize: 12.5 }}
                onClick={() => setAgentLive((live) => !live)}
              >
                {agentLive ? "Running" : "Send to agent"}
              </button>

              <button
                type="button"
                className="v2-btn v2-btn-primary"
                aria-label="Send"
                style={{ width: 32, height: 32, padding: 0, borderRadius: 999 }}
              >
                <V2Icon name="arrow-up" size={14} />
              </button>
            </div>
          </div>

          <div className="v2-bento-caption">
            <strong>Controls & Physicality</strong>
            <span className="v2-mono">scale(0.97) · 120ms</span>
          </div>
        </section>

        {/* ROW 1 RIGHT: Seamless Full-Bleed Color Palette Strip (7 cols) */}
        <section className="v2-bento-card v2-bento-card-flush v2-span-7" style={{ minHeight: 204 }}>
          <div className="v2-palette-strip" aria-label={`Med ${theme} color ramp`}>
            {PALETTE_RAMP.map((band) => {
              const hex = theme === "dark" ? band.dark : band.light;
              const ink = theme === "dark" ? band.inkDark : band.inkLight;
              return (
                <div
                  key={band.cssVar}
                  className="v2-palette-band"
                  style={{ background: `var(${band.cssVar})`, color: ink }}
                  title={`${band.name} · ${hex}`}
                >
                  <div className="v2-palette-band-label">
                    <div>{band.name}</div>
                    <div className="v2-mono" style={{ fontSize: 9.5, opacity: 0.78 }}>
                      {hex}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ROW 2 LEFT: Expressive Aa Typography Specimen (5 cols) */}
        <section className="v2-bento-card v2-span-5" style={{ minHeight: 236 }}>
          <div
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: "1.15fr 1fr",
              gap: 16,
              alignItems: "center",
              paddingBlock: 6,
            }}
          >
            <div>
              <div
                style={{
                  fontSize: 78,
                  fontWeight: 650,
                  letterSpacing: "-0.05em",
                  lineHeight: 0.92,
                  color: "var(--v2-text)",
                }}
              >
                Aa
              </div>
              <div
                className="v2-mono"
                style={{ marginTop: 12, fontSize: 11, color: "var(--v2-faint)" }}
              >
                Geist · −0.05em
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "14px 12px",
                alignItems: "end",
              }}
            >
              <div>
                <div style={{ fontSize: 28, fontWeight: 420, lineHeight: 1.05 }}>Aa</div>
                <div style={{ marginTop: 4, fontSize: 10.5, color: "var(--v2-faint)" }}>
                  420 Body
                </div>
              </div>
              <div>
                <div style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.05 }}>Aa</div>
                <div style={{ marginTop: 4, fontSize: 10.5, color: "var(--v2-faint)" }}>
                  600 Title
                </div>
              </div>
              <div>
                <div
                  className="v2-mono"
                  style={{ fontSize: 26, fontWeight: 450, lineHeight: 1.05 }}
                >
                  01
                </div>
                <div style={{ marginTop: 4, fontSize: 10.5, color: "var(--v2-faint)" }}>
                  Paper Mono
                </div>
              </div>
              <div>
                <div
                  className="v2-mono"
                  style={{
                    fontSize: 24,
                    fontWeight: 500,
                    lineHeight: 1.05,
                    color: "var(--v2-green)",
                  }}
                >
                  +42
                </div>
                <div style={{ marginTop: 4, fontSize: 10.5, color: "var(--v2-faint)" }}>
                  Tabular
                </div>
              </div>
            </div>
          </div>

          <div className="v2-bento-caption">
            <strong>Typography</strong>
            <span>Geist UI & Prose · Paper Mono Code</span>
          </div>
        </section>

        {/* ROW 2 RIGHT: Interactive Motion / Easing Curves (7 cols) */}
        <section className="v2-bento-card v2-span-7" style={{ minHeight: 236 }}>
          <div
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: 14,
              alignItems: "center",
              justifyItems: "center",
              paddingBlock: 4,
            }}
          >
            {MOTION_CURVES.map((curve) => (
              <MotionCurveGraph key={curve.id} curve={curve} playToken={motionPlay} />
            ))}
          </div>

          <div className="v2-bento-caption">
            <strong>Motion Curves</strong>
            <button
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{ height: 22, padding: "0 7px", fontSize: 11.5 }}
              onClick={() => setMotionPlay((n) => n + 1)}
            >
              <V2Icon name="refresh" size={11} />
              Replay
            </button>
          </div>
        </section>

        {/* ROW 3 LEFT: Token Input Composer (7 cols) */}
        <section className="v2-bento-card v2-span-7" style={{ overflow: "visible" }}>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 14,
              paddingBlock: 6,
            }}
          >
            <TokenInput
              state={tokenState}
              dispatch={dispatchToken}
              options={SAMPLE_TRIGGER_OPTIONS}
              onSubmit={(payload) => setSubmittedNotice(`Queued: ${payload.text}`)}
            />

            {/* Live serialized prompt & undo history inspector */}
            <div
              style={{
                borderRadius: 12,
                background: "var(--v2-panel)",
                boxShadow: "inset 0 0 0 1px var(--v2-line)",
                padding: "11px 13px",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 11,
                  color: "var(--v2-faint)",
                }}
              >
                <span>Serialized prompt</span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span className="v2-mono">
                    {serializedToken.tokens.length} tokens · {tokenState.past.length} undo
                  </span>
                  <button
                    type="button"
                    className="v2-btn v2-btn-ghost"
                    disabled={tokenState.past.length === 0}
                    onClick={() => dispatchToken({ type: "undo" })}
                    style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                  >
                    Undo ⌘Z
                  </button>
                  <button
                    type="button"
                    className="v2-btn v2-btn-ghost"
                    disabled={tokenState.future.length === 0}
                    onClick={() => dispatchToken({ type: "redo" })}
                    style={{ height: 22, padding: "0 7px", fontSize: 11 }}
                  >
                    Redo ⇧⌘Z
                  </button>
                </div>
              </div>
              <div
                className="v2-mono"
                style={{
                  fontSize: 11.5,
                  lineHeight: 1.55,
                  color: "var(--v2-muted)",
                  wordBreak: "break-word",
                }}
              >
                {submittedNotice ?? (serializedToken.text || "Empty prompt")}
              </div>
            </div>
          </div>

          <div className="v2-bento-caption">
            <strong>Token Input</strong>
            <span>@ # / toggle · ⌘Z undo · 2-step backspace</span>
          </div>
        </section>

        {/* ROW 3 RIGHT: Discreet Sidebar List (5 cols) */}
        <section className="v2-bento-card v2-span-5">
          <div
            style={{
              flex: 1,
              borderRadius: 12,
              background: "var(--v2-panel)",
              boxShadow: "inset 0 0 0 1px var(--v2-line)",
              padding: "10px 8px",
            }}
          >
            <SidebarList
              state={sidebarState}
              dispatch={dispatchSidebar}
              compact
              heading="Threads"
            />
          </div>

          <div className="v2-bento-caption">
            <strong>Sidebar List</strong>
            <span>Hover pin · drag to reorder · / filter</span>
          </div>
        </section>

        {/* ROW 4 LEFT: Local Agent Comment (6 cols) */}
        <section className="v2-bento-card v2-span-6">
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
            {agentComments.map((thread: AgentCommentThread) => (
              <AgentCommentCard
                key={thread.id}
                thread={thread}
                onSendToAgent={sendToAgent}
                onUserReply={(threadId, body) =>
                  dispatchAgent({
                    type: "user-reply",
                    threadId,
                    replyId: `ur-${Date.now()}`,
                    body,
                    createdAt: "just now",
                  })
                }
                onToggleResolve={(threadId) => dispatchAgent({ type: "toggle-resolve", threadId })}
              />
            ))}
          </div>

          <div className="v2-bento-caption">
            <strong>Local Agent Notes</strong>
            <span>Private to session · hover for tools</span>
          </div>
        </section>

        {/* ROW 4 RIGHT: Remote GitHub PR Comment (6 cols) */}
        <section className="v2-bento-card v2-span-6">
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
            {ghReview.threads.map((thread) => (
              <GitHubCommentCard
                key={thread.id}
                thread={thread}
                connectorReady={ghReview.connectorReady}
                onReply={(threadId, body) =>
                  dispatchGh({
                    type: "reply",
                    threadId,
                    replyId: `gr-${Date.now()}`,
                    body,
                    createdAt: "just now",
                  })
                }
                onToggleResolve={(threadId) => dispatchGh({ type: "toggle-resolve", threadId })}
              />
            ))}
          </div>

          <div className="v2-bento-caption">
            <strong>GitHub PR Comments</strong>
            <button
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{ height: 22, padding: "0 7px", fontSize: 11.5 }}
              onClick={() => dispatchGh({ type: "set-connector", ready: !ghReview.connectorReady })}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: ghReview.connectorReady ? "var(--v2-green)" : "var(--v2-faint)",
                }}
              />
              gh: {ghReview.connectorReady ? "connected" : "offline"}
            </button>
          </div>
        </section>

        {/* ROW 5 FULL WIDTH: Three Diff Modes (12 cols) */}
        <section className="v2-bento-card v2-span-12">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 14,
              flexWrap: "wrap",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                gap: 2,
                padding: 2,
                borderRadius: 8,
                background: "var(--v2-fill)",
              }}
            >
              {(
                [
                  { id: "guided", label: "Guided Review" },
                  { id: "branch", label: "Branch / Working Diff" },
                  { id: "commit", label: "Commit Diff" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="v2-btn v2-btn-ghost"
                  style={{
                    height: 26,
                    padding: "0 10px",
                    fontSize: 12,
                    background: diffMode === item.id ? "var(--v2-menu)" : "transparent",
                    color: diffMode === item.id ? "var(--v2-text)" : "var(--v2-muted)",
                    boxShadow: diffMode === item.id ? "0 1px 2px rgb(0 0 0 / 0.14)" : "none",
                  }}
                  onClick={() => setDiffMode(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11.5, color: "var(--v2-faint)" }}>
              Hover any new line to add a comment
            </span>
          </div>

          {diffMode === "guided" && (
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
              onSendAgentComment={sendToAgent}
              onUserReplyAgent={(threadId, body) =>
                dispatchAgent({
                  type: "user-reply",
                  threadId,
                  replyId: `ur-${Date.now()}`,
                  body,
                  createdAt: "just now",
                })
              }
              onToggleResolveAgent={(threadId) =>
                dispatchAgent({ type: "toggle-resolve", threadId })
              }
            />
          )}

          {diffMode === "branch" && (
            <BranchDiffView
              baseRef="main"
              headRef="feat/v2-clean-slate"
              files={branchFiles}
              onToggleStage={(path) =>
                setBranchFiles((prev) =>
                  prev.map((f) => (f.path === path ? { ...f, staged: !f.staged } : f)),
                )
              }
              onCommit={(message) => {
                setSubmittedNotice(`Committed: ${message}`);
                setBranchFiles((prev) => prev.map((f) => ({ ...f, staged: false })));
              }}
            />
          )}

          {diffMode === "commit" && <CommitDiffView commit={SAMPLE_COMMIT_DIFF} />}

          <div className="v2-bento-caption">
            <strong>Diff Surfaces</strong>
            <span>Guided narrative · working tree · immutable commit</span>
          </div>
        </section>

        {/* ROW 6 LEFT: Markdown, Pele Mermaid & Wikilinks (7 cols) */}
        <section className="v2-bento-card v2-span-7">
          <div style={{ flex: 1 }}>
            <MarkdownSurface
              markdown={SAMPLE_OBSIDIAN_NOTES[0]?.markdown ?? ""}
              onWikiLink={(target) => setClickedWiki(target)}
            />
            {clickedWiki && (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--v2-accent)" }}>
                Opened Obsidian note: [[{clickedWiki}]]
              </div>
            )}
          </div>

          <div className="v2-bento-caption">
            <strong>Rendered Prose & Diagrams</strong>
            <span>Markdown · Pele Mermaid · Obsidian [[wikilinks]]</span>
          </div>
        </section>

        {/* ROW 6 RIGHT: Generic Dashboard Connector (5 cols) */}
        <section className="v2-bento-card v2-span-5">
          <div style={{ flex: 1 }}>
            <DashboardPanel spec={SAMPLE_DASHBOARD} />
          </div>

          <div className="v2-bento-caption">
            <strong>Dashboard Connector</strong>
            <span>Provider-agnostic · external loaders & cache</span>
          </div>
        </section>
      </div>

      {/* Quiet studio note */}
      <footer
        style={{
          maxWidth: 1220,
          margin: "24px auto 0",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          paddingInline: 6,
          fontSize: 11.5,
          color: "var(--v2-faint)",
        }}
      >
        <span>Med Design System · Codex Dark &amp; Light</span>
        <span>Icons currently use Med&apos;s Pierre set · high-res custom pass deferred</span>
      </footer>
    </div>
  );
}
