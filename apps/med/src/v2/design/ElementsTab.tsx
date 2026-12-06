import * as stylex from "@stylexjs/stylex";
import { useMemo, useReducer, useRef, useState } from "react";
import { usePlayhead } from "@/v2/design/use-playhead";
import { useUnmount } from "@/v2/effects/use-unmount";
import {
  agentCommentsReducer,
  githubReviewReducer,
  type AgentCommentThread,
} from "@/v2/behaviors/comments";
import { patchOfFiles } from "@/v2/behaviors/diff";
import { diffsOfPatch } from "@/v2/behaviors/diff-lines";
import { createSidebarListState, sidebarListReducer } from "@/v2/behaviors/sidebar-list";
import { createTokenInputState, tokenInputReducer } from "@/v2/behaviors/token-input";
import {
  SAMPLE_AGENT_COMMENTS,
  SAMPLE_COMMENTED_DOCUMENT,
  SAMPLE_COMMIT_DIFF,
  SAMPLE_DASHBOARD,
  SAMPLE_DIFF_FILES,
  SAMPLE_GITHUB_REVIEW,
  SAMPLE_GUIDED_REVIEW,
  SAMPLE_OBSIDIAN_NOTES,
  SAMPLE_PR_DETAIL,
  SAMPLE_SIDEBAR_ITEMS,
  SAMPLE_TRIGGER_OPTIONS,
} from "@/v2/design/fixtures";
import { SAMPLE_REVIEW_FILE, SAMPLE_REVIEW_PATCH } from "@/v2/design/review-fixture";
import { AgentCommentCard, GitHubCommentCard } from "@/v2/primitives/CommentCards";
import { Button, FloatingPill, IconButton } from "@/v2/primitives/controls";
import { BranchDiffView, CommitDiffView, GuidedReviewView } from "@/v2/primitives/DiffViewer";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { DocumentView } from "@/v2/primitives/markdown/DocumentView";
import { DashboardPanel } from "@/v2/primitives/DashboardPanel";
import { PullRequestView } from "@/v2/primitives/PullRequestView";
import { SidebarList } from "@/v2/primitives/SidebarList";
import { TokenInput } from "@/v2/primitives/TokenInput";
import { V2Icon } from "@/v2/theme/icons";
import { motion, text } from "@/v2/theme/shared";
import {
  MOTION_CURVES,
  PALETTE_RAMP,
  type MedThemeMode,
  type MotionCurveSpec,
} from "@/v2/theme/tokens";
import { paletteBand } from "@/v2/theme/markers.stylex";
import { ease, radius, tokens } from "@/v2/theme/tokens.stylex";

/** Evaluates a cubic-bezier(p1x, p1y, p2x, p2y) curve at parameter t in [0, 1]. */
function evalCubicBezier(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

/** Interactive SVG cubic-bezier visualizer with synchronized live playhead dot. */
function MotionCurveGraph({ curve, playToken }: { curve: MotionCurveSpec; playToken: number }) {
  const [localPlay, setLocalPlay] = useState(0);
  const progress = usePlayhead(Math.max(curve.durationMs * 2.6, 520), playToken + localPlay);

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
      {...stylex.props(styles.curve)}
    >
      <svg viewBox="0 0 128 144" {...stylex.props(styles.curveGraph)}>
        <path
          d={`M${x0} ${y1} V${y0} H${x1}`}
          fill="none"
          strokeWidth={1}
          {...stylex.props(styles.curveAxis)}
        />
        <line
          x1={x0}
          y1={y0}
          x2={x1}
          y2={y1}
          strokeWidth={1}
          {...stylex.props(styles.curveLinear)}
        />
        <path
          d={`M${x0} ${y0} C${c1x} ${c1y}, ${c2x} ${c2y}, ${x1} ${y1}`}
          fill="none"
          strokeWidth={1.75}
          strokeLinecap="round"
          {...stylex.props(styles.curveLine)}
        />
        <circle cx={dotX} cy={dotY} r={3.6} {...stylex.props(styles.curveDot)} />
        <circle cx={dotX} cy={dotY} r={6.8} opacity={0.18} {...stylex.props(styles.curveDot)} />
        <line
          x1={x0}
          y1={134}
          x2={x1}
          y2={134}
          strokeWidth={1}
          {...stylex.props(styles.curveAxis)}
        />
        <circle cx={trackX} cy={134} r={3.3} {...stylex.props(styles.curveDot)} />
      </svg>
      <span {...stylex.props(text.mono, styles.curveToken)}>{curve.token}</span>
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
      "Verify undo and select-all",
    ),
  );
  const [agentComments, dispatchAgent] = useReducer(agentCommentsReducer, SAMPLE_AGENT_COMMENTS);
  const [ghReview, dispatchGh] = useReducer(githubReviewReducer, SAMPLE_GITHUB_REVIEW);
  // The pull request cell has its own review, so the comment cell does not change with it.
  const [prReview, dispatchPr] = useReducer(githubReviewReducer, SAMPLE_GITHUB_REVIEW);
  const [diffMode, setDiffMode] = useState<"guided" | "branch" | "commit">("guided");
  const [branchFiles, setBranchFiles] = useState(SAMPLE_DIFF_FILES);
  const [clickedWiki, setClickedWiki] = useState<string | null>(null);
  // The comments are in the text: a reply is a new text.
  const [commented, setCommented] = useState(SAMPLE_COMMENTED_DOCUMENT);
  const [review, setReview] = useState(SAMPLE_REVIEW_FILE);
  const reviewDiffs = useMemo(() => diffsOfPatch(SAMPLE_REVIEW_PATCH), []);
  // The sample files have no patch: Pierre reads one that is made from them.
  const sampleDiffs = useMemo(() => diffsOfPatch(patchOfFiles(SAMPLE_DIFF_FILES)), []);
  const replyTimersRef = useRef<number[]>([]);

  useUnmount(() => {
    for (const id of replyTimersRef.current) window.clearTimeout(id);
  });

  const sendToAgent = (threadId: string) => {
    dispatchAgent({ type: "send-to-agent", ids: [threadId] });
    const timer = window.setTimeout(() => {
      dispatchAgent({
        type: "agent-reply",
        threadId,
        replyId: `ar-${Date.now()}`,
        agentName: "Claude Opus",
        body: "Updated and covered with regression tests.",
        createdAt: "just now",
      });
    }, 320);
    replyTimersRef.current.push(timer);
  };

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.grid)}>
        {/* ROW 1 LEFT: Controls (5 cols) */}
        <section {...stylex.props(styles.card, styles.span5, styles.cardFirstRow)}>
          <div {...stylex.props(styles.controls)}>
            <div {...stylex.props(styles.controlsBar)}>
              <IconButton
                title="Toggle left sidebar"
                aria-label="Toggle left sidebar"
                xstyle={styles.roundIconButton}
              >
                <V2Icon name="sidebar-left" size={14} />
              </IconButton>

              <FloatingPill onClick={() => setAgentLive((live) => !live)}>
                <span
                  {...stylex.props(
                    styles.agentDot,
                    agentLive && styles.agentDotLive,
                    agentLive && motion.pulse,
                  )}
                />
                <span>{agentLive ? "Claude Opus · streaming" : "Claude Opus · ready"}</span>
              </FloatingPill>

              <IconButton
                title="Toggle right panel"
                aria-label="Toggle right panel"
                xstyle={styles.roundIconButton}
              >
                <V2Icon name="sidebar-right" size={14} />
              </IconButton>
            </div>

            <div {...stylex.props(styles.controlsActions)}>
              <div {...stylex.props(styles.pillSegments)}>
                {(["unified", "split"] as const).map((mode) => (
                  <Button
                    key={mode}
                    variant="ghost"
                    pill
                    onClick={() => setDiffDisplay(mode)}
                    xstyle={[
                      styles.segment,
                      styles.segmentInPill,
                      diffDisplay === mode && styles.segmentActive,
                    ]}
                  >
                    {mode === "unified" ? "Unified" : "Split"}
                  </Button>
                ))}
              </div>

              <Button
                variant="primary"
                pill
                xstyle={styles.send}
                onClick={() => setAgentLive((live) => !live)}
              >
                {agentLive ? "Running" : "Send"}
              </Button>

              <Button variant="primary" aria-label="Send" xstyle={styles.sendRound}>
                <V2Icon name="arrow-up" size={14} />
              </Button>
            </div>
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Controls</strong>
          </div>
        </section>

        {/* ROW 1 RIGHT: Seamless Color Ramp (7 cols) */}
        <section
          {...stylex.props(styles.card, styles.cardFlush, styles.span7, styles.cardFirstRow)}
        >
          <div aria-label={`Med ${theme} color ramp`} {...stylex.props(styles.paletteStrip)}>
            {PALETTE_RAMP.map((band) => {
              const hex = theme === "dark" ? band.dark : band.light;
              const ink = theme === "dark" ? band.inkDark : band.inkLight;
              return (
                <div
                  key={band.cssVar}
                  title={`${band.name} · ${hex}`}
                  {...stylex.props(
                    styles.paletteBand,
                    styles.paletteBandColor(hex, ink),
                    paletteBand,
                  )}
                >
                  <div {...stylex.props(styles.paletteBandLabel)}>
                    <div>{band.name}</div>
                    <div {...stylex.props(text.mono, styles.paletteBandHex)}>{hex}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ROW 2 LEFT: Typography (5 cols) */}
        <section {...stylex.props(styles.card, styles.span5, styles.cardSecondRow)}>
          <div {...stylex.props(styles.type)}>
            <div>
              <div {...stylex.props(styles.typeHero)}>Aa</div>
              <div {...stylex.props(text.mono, styles.typeFamily)}>Geist</div>
            </div>

            <div {...stylex.props(styles.typeSamples)}>
              <div>
                <div {...stylex.props(styles.typeSample, styles.typeSampleRegular)}>Aa</div>
                <div {...stylex.props(styles.typeSampleLabel)}>420</div>
              </div>
              <div>
                <div {...stylex.props(styles.typeSample, styles.typeSampleSemibold)}>Aa</div>
                <div {...stylex.props(styles.typeSampleLabel)}>600</div>
              </div>
              <div>
                <div {...stylex.props(text.mono, styles.typeSample, styles.typeSampleMono)}>01</div>
                <div {...stylex.props(styles.typeSampleLabel)}>Paper Mono</div>
              </div>
              <div>
                <div {...stylex.props(text.mono, styles.typeSample, styles.typeSampleTabular)}>
                  +42
                </div>
                <div {...stylex.props(styles.typeSampleLabel)}>Tabular</div>
              </div>
            </div>
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Typography</strong>
          </div>
        </section>

        {/* ROW 2 RIGHT: Motion Curves (7 cols) */}
        <section {...stylex.props(styles.card, styles.span7, styles.cardSecondRow)}>
          <div {...stylex.props(styles.curves)}>
            {MOTION_CURVES.map((curve) => (
              <MotionCurveGraph key={curve.id} curve={curve} playToken={motionPlay} />
            ))}
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Motion</strong>
            <Button
              variant="ghost"
              xstyle={styles.replay}
              onClick={() => setMotionPlay((n) => n + 1)}
            >
              <V2Icon name="refresh" size={11} />
              Replay
            </Button>
          </div>
        </section>

        {/* ROW 3 LEFT: Token Input floating in open space (7 cols) */}
        <section {...stylex.props(styles.card, styles.span7, styles.cardUnclipped)}>
          <div {...stylex.props(styles.tokenInput)}>
            <TokenInput
              state={tokenState}
              dispatch={dispatchToken}
              options={SAMPLE_TRIGGER_OPTIONS}
            />
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Token input</strong>
          </div>
        </section>

        {/* ROW 3 RIGHT: Flat Discreet Sidebar (5 cols) */}
        <section {...stylex.props(styles.card, styles.span5)}>
          <div {...stylex.props(styles.sidebar)}>
            <SidebarList state={sidebarState} dispatch={dispatchSidebar} />
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Sidebar</strong>
          </div>
        </section>

        {/* ROW 4 LEFT: Local Agent Comments (6 cols) */}
        <section {...stylex.props(styles.card, styles.span6)}>
          <div {...stylex.props(styles.threads)}>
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

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Agent comments</strong>
          </div>
        </section>

        {/* ROW 4 RIGHT: GitHub PR Comments — flat Slack threads + collapsed resolved (6 cols) */}
        <section {...stylex.props(styles.card, styles.span6)}>
          <div {...stylex.props(styles.threads)}>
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

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>GitHub comments</strong>
          </div>
        </section>

        {/* ROW 5 FULL WIDTH: Diff Modes (12 cols) */}
        <section {...stylex.props(styles.card, styles.span12)}>
          <div {...stylex.props(styles.diffModes)}>
            <div {...stylex.props(styles.segments)}>
              {(
                [
                  { id: "guided", label: "Guided review" },
                  { id: "branch", label: "Branch diff" },
                  { id: "commit", label: "Commit diff" },
                ] as const
              ).map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  xstyle={[styles.segment, diffMode === item.id && styles.segmentActive]}
                  onClick={() => setDiffMode(item.id)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
          </div>

          {diffMode === "guided" && (
            <GuidedReviewView
              review={SAMPLE_GUIDED_REVIEW}
              diffs={sampleDiffs}
              agentComments={agentComments}
              onAddAgentComment={(at, body) =>
                dispatchAgent({
                  type: "add-draft",
                  id: `ac-${Date.now()}`,
                  ...at,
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
              diffs={sampleDiffs}
              onToggleStage={(path) =>
                setBranchFiles((prev) =>
                  prev.map((f) => (f.path === path ? { ...f, staged: !f.staged } : f)),
                )
              }
              onCommit={() => {
                setBranchFiles((prev) => prev.map((f) => ({ ...f, staged: false })));
              }}
            />
          )}

          {diffMode === "commit" && (
            <CommitDiffView commit={SAMPLE_COMMIT_DIFF} diffs={sampleDiffs} />
          )}

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Diffs</strong>
          </div>
        </section>

        {/* ROW 6 LEFT: Prose & Diagrams (7 cols) */}
        <section {...stylex.props(styles.card, styles.span7)}>
          <div {...stylex.props(styles.fill)}>
            <MarkdownSurface
              markdown={SAMPLE_OBSIDIAN_NOTES[0]?.markdown ?? ""}
              onWikiLink={(target) => setClickedWiki(target)}
            />
            {clickedWiki && <div {...stylex.props(styles.wikiNote)}>Opened {clickedWiki}</div>}
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Prose & diagrams</strong>
          </div>
        </section>

        {/* ROW 6 RIGHT: Dashboard (5 cols) */}
        <section {...stylex.props(styles.card, styles.span5)}>
          <div {...stylex.props(styles.fill)}>
            <DashboardPanel spec={SAMPLE_DASHBOARD} />
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Dashboard</strong>
          </div>
        </section>

        {/* ROW 7: a document that holds its comments (12 cols) */}
        <section {...stylex.props(styles.card, styles.cardFlush, styles.span12)}>
          <div {...stylex.props(styles.documentBox)}>
            <DocumentView markdown={commented} onChange={setCommented} />
          </div>
          <div {...stylex.props(styles.caption, styles.captionInFlush)}>
            <strong {...stylex.props(styles.captionTitle)}>Document with comments</strong>
          </div>
        </section>

        {/* ROW 7b: a review as one Markdown file, with the diffs of its change (12 cols) */}
        <section {...stylex.props(styles.card, styles.cardFlush, styles.span12)}>
          <div {...stylex.props(styles.reviewBox)}>
            <DocumentView markdown={review} onChange={setReview} diffs={reviewDiffs} />
          </div>
          <div {...stylex.props(styles.caption, styles.captionInFlush)}>
            <strong {...stylex.props(styles.captionTitle)}>Review file</strong>
          </div>
        </section>

        {/* ROW 8: the pull request page, which the window does not have yet (12 cols) */}
        <section {...stylex.props(styles.card, styles.span12)}>
          <div {...stylex.props(styles.fill)}>
            <PullRequestView
              pr={SAMPLE_PR_DETAIL}
              files={SAMPLE_DIFF_FILES}
              diffs={sampleDiffs}
              review={prReview}
              onToggleConnector={() =>
                dispatchPr({
                  type: "set-connector",
                  ready: !prReview.connectorReady,
                  viewerLogin: "zsheng",
                })
              }
              onAddGitHubComment={(at, body) =>
                dispatchPr({
                  type: "add-pending",
                  id: `gh-${Date.now()}`,
                  prNumber: SAMPLE_PR_DETAIL.number,
                  ...at,
                  body,
                  createdAt: "just now",
                })
              }
              onReplyGitHub={(threadId, body) =>
                dispatchPr({
                  type: "reply",
                  threadId,
                  replyId: `gh-r-${Date.now()}`,
                  body,
                  createdAt: "just now",
                })
              }
              onToggleResolveGitHub={(threadId) => dispatchPr({ type: "toggle-resolve", threadId })}
              onSubmitReview={(event) =>
                dispatchPr({ type: "submit-review", event, submittedAt: "just now" })
              }
              // The page has no thread to open; the handler is here so that the button shows.
              onOpenInThread={() => {}}
            />
          </div>

          <div {...stylex.props(styles.caption)}>
            <strong {...stylex.props(styles.captionTitle)}>Pull request</strong>
          </div>
        </section>
      </div>
    </div>
  );
}

const narrow = "@container (max-width: 860px)";

const styles = stylex.create({
  // The motion-curve graph: a button that replays its own curve.
  curve: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 6,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
    color: tokens.text,
    minWidth: 0,
  },
  curveGraph: { width: "100%", maxWidth: 132, height: "auto", overflow: "visible" },
  curveAxis: { stroke: tokens.lineStrong },
  curveLinear: { stroke: tokens.line },
  curveLine: { stroke: tokens.accent },
  curveDot: { fill: tokens.accent },
  curveToken: { fontSize: 11, color: tokens.muted },

  // The bento: a stage that is a container, a 12-column grid, and its cards.
  stage: {
    containerType: "inline-size",
    backgroundColor: tokens.bentoBg,
    paddingTop: 36,
    paddingInline: 32,
    paddingBottom: 64,
  },
  grid: {
    maxWidth: 1180,
    marginBlock: 0,
    marginInline: "auto",
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
    gap: { default: 20, [narrow]: 16 },
  },
  span5: { gridColumn: { default: "span 5", [narrow]: "span 12" } },
  span6: { gridColumn: { default: "span 6", [narrow]: "span 12" } },
  span7: { gridColumn: { default: "span 7", [narrow]: "span 12" } },
  span12: { gridColumn: "span 12" },
  card: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    borderRadius: radius.xl,
    backgroundColor: tokens.bentoCard,
    boxShadow: tokens.shadowCard,
    paddingTop: 30,
    paddingInline: 32,
    paddingBottom: 22,
    overflow: "hidden",
    minWidth: 0,
  },
  cardFlush: { paddingTop: 0, paddingInline: 0, paddingBottom: 0 },
  // A document scrolls in its own box, as it does in the window.
  documentBox: { height: 760 },
  reviewBox: { height: 900 },
  captionInFlush: { paddingTop: 14, paddingInline: 32, paddingBottom: 22 },
  cardFirstRow: { minHeight: 224 },
  cardSecondRow: { minHeight: 244 },
  // The token input's menu opens past the card's edge.
  cardUnclipped: { overflow: "visible" },
  caption: {
    marginTop: "auto",
    paddingTop: 22,
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
    fontSize: 12,
    color: tokens.faint,
  },
  captionTitle: { fontWeight: 500, color: tokens.muted },
  fill: { flex: "1" },

  // Controls.
  controls: {
    flex: "1",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 22,
    paddingBlock: 8,
  },
  controlsBar: { display: "flex", alignItems: "center", gap: 14 },
  controlsActions: { display: "flex", alignItems: "center", gap: 10 },
  roundIconButton: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: tokens.fill,
  },
  agentDot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: tokens.green,
  },
  agentDotLive: { backgroundColor: tokens.accent },
  pillSegments: {
    display: "inline-flex",
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: tokens.fill,
  },
  segments: {
    display: "inline-flex",
    gap: 2,
    padding: 2,
    borderRadius: 8,
    backgroundColor: tokens.fill,
  },
  // Plain values: a segment does not change when it is hovered.
  segment: {
    height: 26,
    paddingInline: 10,
    fontSize: 12,
    backgroundColor: "transparent",
    color: tokens.muted,
    boxShadow: "none",
  },
  segmentInPill: { paddingInline: 11 },
  segmentActive: {
    backgroundColor: tokens.menu,
    color: tokens.text,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.14)",
  },
  send: { height: 32, paddingInline: 15, fontSize: 12.5 },
  sendRound: { width: 32, height: 32, paddingInline: 0, borderRadius: radius.pill },
  replay: { height: 22, paddingInline: 7, fontSize: 11.5 },

  // The colour ramp: full-bleed bands; a band's label shows when it is hovered.
  paletteStrip: {
    display: "grid",
    gridAutoFlow: "column",
    gridAutoColumns: "1fr",
    width: "100%",
    height: "100%",
    minHeight: 176,
  },
  paletteBand: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
    paddingBlock: 12,
    paddingInline: 10,
    cursor: "default",
  },
  paletteBandColor: (bg: string, ink: string) => ({ backgroundColor: bg, color: ink }),
  paletteBandLabel: {
    fontSize: 10.5,
    fontWeight: 500,
    letterSpacing: "0.01em",
    opacity: { default: 0, [stylex.when.ancestor(":hover", paletteBand)]: 1 },
    transform: {
      default: "translateY(3px)",
      [stylex.when.ancestor(":hover", paletteBand)]: "translateY(0)",
    },
    transitionProperty: "opacity, transform",
    transitionDuration: "150ms",
    transitionTimingFunction: ease.out,
  },
  paletteBandHex: { fontSize: 9.5, opacity: 0.78 },

  // Typography.
  type: {
    flex: "1",
    display: "grid",
    gridTemplateColumns: "1.15fr 1fr",
    gap: 18,
    alignItems: "center",
  },
  typeHero: {
    fontSize: 78,
    fontWeight: 650,
    letterSpacing: "-0.05em",
    lineHeight: 0.92,
    color: tokens.text,
  },
  typeFamily: { marginTop: 12, fontSize: 11, color: tokens.faint },
  typeSamples: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    rowGap: 16,
    columnGap: 12,
    alignItems: "end",
  },
  typeSample: { lineHeight: 1.05 },
  typeSampleRegular: { fontSize: 28, fontWeight: 420 },
  typeSampleSemibold: { fontSize: 28, fontWeight: 600 },
  typeSampleMono: { fontSize: 26, fontWeight: 450 },
  typeSampleTabular: { fontSize: 24, fontWeight: 500, color: tokens.green },
  typeSampleLabel: { marginTop: 4, fontSize: 10.5, color: tokens.faint },

  // Motion.
  curves: {
    flex: "1",
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: 16,
    alignItems: "center",
    justifyItems: "center",
  },

  tokenInput: {
    flex: "1",
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    paddingBlock: 24,
    paddingInline: 8,
  },
  sidebar: {
    flex: "1",
    borderRadius: 12,
    backgroundColor: tokens.panel,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    paddingTop: 10,
    paddingInline: 8,
    paddingBottom: 12,
  },
  threads: { flex: "1", display: "flex", flexDirection: "column", gap: 12 },
  diffModes: { marginBottom: 18 },
  wikiNote: { marginTop: 10, fontSize: 12, color: tokens.muted },
});
