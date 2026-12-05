import * as stylex from "@stylexjs/stylex";
import { useCallback, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import {
  computeVirtualWindow,
  createScrollAnchorState,
  findMatchesBackward,
  scrollAnchorReducer,
} from "@/v2/behaviors/scroll-anchor";
import {
  extractTurnSearchText,
  type SessionTurn,
  type StreamStoreState,
  type TurnBlock,
} from "@/v2/behaviors/stream-store";
import {
  createTokenInputState,
  tokenInputReducer,
  type PromptToken,
  type TriggerOption,
} from "@/v2/behaviors/token-input";
import { focusOnMount } from "@/v2/effects/focus";
import { useWindowEvent } from "@/v2/effects/use-event";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { foldTurn, formatWorked, relativeTime, replyIndex } from "@/v2/behaviors/turn-work";
import { Button, FloatingPill, IconButton } from "@/v2/primitives/controls";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { TokenInput } from "@/v2/primitives/TokenInput";
import {
  useHeldRow,
  useMeasureOnSwitch,
  useScrollToMatch,
  useStreamAppend,
} from "@/v2/primitives/use-thread-scroll";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

const VIRTUALIZE_THRESHOLD = 24;
const ESTIMATED_TURN_HEIGHT = 110;
/** The thread's column: 768 pixels of text and its 22 pixel sides, as classic Med's. */
const COLUMN = 812;
/** The fade at the top of the message box's dock, which lies over the thread's foot. */
const FADE = 28;

type ToolBlock = Extract<TurnBlock, { kind: "tool" }>;
type MarkdownBlock = Extract<TurnBlock, { kind: "markdown" }>;

/** A turn's reply: the agent's last text. */
const replyOf = (turn: SessionTurn) => turn.blocks[replyIndex(turn)] as MarkdownBlock | undefined;

/** One step of a turn's work: a tool call or a thought. It opens to show its detail. */
function WorkRow({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false);
  // "Read" and "Read src/search.ts" say the verb once.
  const target = block.summary.startsWith(`${block.name} `)
    ? block.summary.slice(block.name.length + 1)
    : block.summary;
  return (
    <>
      <button
        type="button"
        disabled={!block.detail}
        aria-expanded={block.detail ? open : undefined}
        onClick={() => setOpen(!open)}
        {...stylex.props(styles.row)}
      >
        <span
          {...stylex.props(
            styles.rowIcon,
            block.status === "running" && styles.rowIconRunning,
            block.status === "error" && styles.rowIconError,
          )}
        >
          <V2Icon name={block.name === "Thought" ? "review" : "terminal"} size={14} />
        </span>
        <span {...stylex.props(text.truncate, styles.rowLabel)}>
          <span {...stylex.props(styles.rowVerb)}>{block.name}</span> {target}
        </span>
        {block.detail && (
          <V2Icon
            name="chevron"
            size={12}
            xstyle={[styles.chevron, !open && styles.chevronClosed]}
          />
        )}
      </button>
      {open && block.detail && (
        <pre {...stylex.props(text.mono, styles.rowDetail)}>{block.detail}</pre>
      )}
    </>
  );
}

/**
 * Layer B: Pure Turn Renderer — zero scroll logic, zero fetching.
 * As classic Med's thread: the user's message is a bubble at the right; a
 * finished turn's work folds into one "Worked for" row; the reply is bare
 * prose with its actions (copy, quote, fork, age) under it.
 */
export function PureTurnItem({
  turn,
  live = false,
  latest = false,
  highlighted,
  foldOpen = false,
  now,
  onToggleFold,
  onOpenReview,
  onWikiLink,
  onQuoteTurn,
  onForkTurn,
}: {
  turn: SessionTurn;
  /** The agent works on this turn: its steps show as they come, not folded. */
  live?: boolean;
  /** The thread's latest reply: its actions stay in view. */
  latest?: boolean;
  highlighted?: boolean;
  foldOpen?: boolean;
  /** The clock for the reply's age. Without it the turn shows `createdAt`. */
  now?: number;
  /** Opens or folds the turn's work; `row` is the fold's row, which keeps its place. */
  onToggleFold?: (turnId: string, row: HTMLElement) => void;
  onOpenReview?: (reviewId: string) => void;
  onWikiLink?: (target: string) => void;
  onQuoteTurn?: (turn: SessionTurn) => void;
  onForkTurn?: (turnId: string) => void;
}) {
  const [copied, setCopied] = useExpiringState<true>(1200);

  const copyReply = (reply: string) => {
    if (!reply.trim() || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(reply.trim())
      .then(() => setCopied(true))
      .catch(() => {});
  };

  if (turn.role === "user") {
    return (
      <article
        data-slot="session-turn"
        data-role="user"
        data-highlighted={highlighted ? "true" : "false"}
        {...stylex.props(styles.turn, highlighted && styles.turnHighlighted)}
      >
        <div {...stylex.props(styles.unit)}>
          <div {...stylex.props(styles.userRow)}>
            <div {...stylex.props(styles.userBubble)}>
              {turn.blocks.map((block) =>
                block.kind === "markdown" ? (
                  <MarkdownSurface
                    key={block.id}
                    size="thread"
                    markdown={block.text}
                    onWikiLink={onWikiLink}
                  />
                ) : null,
              )}
            </div>
            {turn.delivery && (
              <span
                role={turn.delivery.failed ? "alert" : undefined}
                {...stylex.props(styles.delivery, turn.delivery.failed && styles.deliveryFailed)}
              >
                {turn.delivery.text}
              </span>
            )}
          </div>
        </div>
      </article>
    );
  }

  const folded = foldTurn(turn, live);
  const folds = folded.work.length > 0;
  // An open fold shows the whole turn in its order, under the row.
  const blocks = !folds || foldOpen ? turn.blocks : folded.shown;
  // The turn that runs has no reply yet: its last text can still grow.
  const reply = live ? undefined : replyOf(turn);

  return (
    <article
      data-slot="session-turn"
      data-role="assistant"
      data-highlighted={highlighted ? "true" : "false"}
      {...stylex.props(styles.turn, highlighted && styles.turnHighlighted)}
    >
      {folds && (
        <div {...stylex.props(styles.unit)}>
          <button
            type="button"
            data-slot="turn-work"
            aria-expanded={foldOpen}
            onClick={(event) => onToggleFold?.(turn.id, event.currentTarget)}
            {...stylex.props(styles.row, styles.fold)}
          >
            <span>
              {formatWorked(
                turn.work?.durationMs ?? 0,
                // A turn without figures, as a fixture's, counts the calls that fold.
                turn.work?.toolCalls ?? folded.work.filter((block) => block.kind === "tool").length,
              )}
            </span>
            <V2Icon
              name="chevron"
              size={12}
              xstyle={[styles.chevron, !foldOpen && styles.chevronClosed]}
            />
            <span {...stylex.props(styles.rule)} />
          </button>
        </div>
      )}

      {blocks.map((block) => {
        if (block.kind === "markdown") {
          const isReply = block.id === reply?.id;
          return (
            <div key={block.id} {...stylex.props(styles.unit, isReply && stylex.defaultMarker())}>
              <div {...stylex.props(styles.reply)}>
                <MarkdownSurface size="thread" markdown={block.text} onWikiLink={onWikiLink} />
              </div>
              {isReply && (
                <div
                  data-slot="turn-actions"
                  {...stylex.props(styles.turnActions, latest && styles.turnActionsShown)}
                >
                  <IconButton
                    aria-label="Copy reply"
                    title={copied ? "Copied" : "Copy"}
                    xstyle={styles.turnAction}
                    onClick={() => copyReply(block.text)}
                  >
                    <V2Icon name={copied ? "check" : "copy"} size={13} />
                  </IconButton>
                  {onQuoteTurn && (
                    <IconButton
                      data-slot="quote-turn-btn"
                      aria-label="Quote reply"
                      title="Quote in message"
                      xstyle={styles.turnAction}
                      onClick={() => onQuoteTurn(turn)}
                    >
                      <V2Icon name="reply" size={13} />
                    </IconButton>
                  )}
                  {onForkTurn && (turn.forkId === undefined || turn.forkId.length > 0) && (
                    <IconButton
                      aria-label="Fork thread from here"
                      title="Fork thread"
                      xstyle={styles.turnAction}
                      onClick={() => onForkTurn(turn.forkId ?? turn.id)}
                    >
                      <V2Icon name="fork" size={13} />
                    </IconButton>
                  )}
                  {turn.at !== undefined && now !== undefined ? (
                    <time
                      dateTime={new Date(turn.at).toISOString()}
                      title={new Date(turn.at).toLocaleString()}
                      {...stylex.props(styles.turnTime)}
                    >
                      {relativeTime(turn.at, Math.max(now, turn.at))}
                    </time>
                  ) : (
                    <span {...stylex.props(styles.turnTime)}>{turn.createdAt}</span>
                  )}
                </div>
              )}
            </div>
          );
        }
        if (block.kind === "tool") {
          return (
            <div key={block.id} {...stylex.props(styles.unit)}>
              <WorkRow block={block} />
            </div>
          );
        }
        // Discreet HandoffCard matching apps/med/src/web/components/session/HandoffCard.tsx
        return (
          <div key={block.id} {...stylex.props(styles.unit)}>
            <div data-slot="session-review-card" {...stylex.props(styles.reviewCard)}>
              <span {...stylex.props(styles.reviewIcon)}>
                <V2Icon name="review" size={14} />
              </span>
              <div {...stylex.props(styles.reviewBody)}>
                <div {...stylex.props(styles.reviewTitleRow)}>
                  <span {...stylex.props(text.truncate, styles.reviewTitle)}>{block.title}</span>
                </div>
                <div {...stylex.props(text.mono, styles.reviewStats)}>
                  <span>{block.files} files</span>
                  <span {...stylex.props(styles.added)}>+{block.added}</span>
                  <span {...stylex.props(styles.removed)}>−{block.removed}</span>
                  <span>· {block.comments} notes</span>
                </div>
              </div>
              <Button
                variant="ghost"
                xstyle={styles.openReview}
                onClick={() => onOpenReview?.(block.reviewId)}
              >
                Open
              </Button>
            </div>
          </div>
        );
      })}
    </article>
  );
}

/**
 * Layer C: Viewport Shell layered cleanly ON TOP of StreamStore + PureTurnItem.
 * - Preserves exact scroll position while tokens stream in (never auto-pins).
 * - Automatically virtualizes transcripts beyond `VIRTUALIZE_THRESHOLD` turns
 *   using measured ResizeObserver heights + `computeVirtualWindow`.
 * - Folds each finished turn's work; the row that the reader clicks keeps its place.
 * - Backward-first Cmd+F search (newest match first); a match in folded work opens its fold.
 * - Turn recap (`Option+Enter` shortcut) + quote-reply directly into TokenInput.
 * - Explicit Stop button in composer (Escape never aborts streaming).
 */
export function SessionThreadView({
  store,
  triggerOptions,
  reviewDock,
  composerBanner,
  hideComposer = false,
  placeholder,
  now,
  loading = false,
  onSend,
  onStop,
  onOpenReview,
  onForkTurn,
  onWikiLink,
  height = 520,
}: {
  store: StreamStoreState;
  triggerOptions: readonly TriggerOption[];
  reviewDock?: {
    readonly reviewId: string;
    readonly files: number;
    readonly added: number;
    readonly removed: number;
  };
  composerBanner?: ReactNode;
  hideComposer?: boolean;
  /** What the empty message box says, with the agent's name. */
  placeholder?: string;
  /** The clock for each reply's age, from the app. Without it a reply shows `createdAt`. */
  now?: number;
  /** The thread's first view is on its way: an empty thread says so. */
  loading?: boolean;
  onSend?: (payload: { text: string; tokens: readonly PromptToken[] }) => void;
  onStop?: () => void;
  onOpenReview?: (reviewId: string) => void;
  onForkTurn?: (turnId: string) => void;
  onWikiLink?: (target: string) => void;
  height?: number | string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // The measured height of each turn that was in the window.
  const [measuredHeights, setMeasuredHeights] = useState<Readonly<Record<string, number>>>({});
  const [viewportMetrics, setViewportMetrics] = useState({ scrollTop: 0, clientHeight: 560 });
  const [dismissedReviewId, setDismissedReviewId] = useState<string | null>(null);
  const showReviewDock = Boolean(reviewDock) && dismissedReviewId !== reviewDock?.reviewId;

  const [anchor, dispatchAnchor] = useReducer(
    scrollAnchorReducer,
    undefined,
    createScrollAnchorState,
  );
  const [composer, dispatchComposer] = useReducer(tokenInputReducer, undefined, () =>
    createTokenInputState(),
  );

  // The scroll box: its size is observed while it is mounted, for the virtual window.
  const attachScroll = useCallback((el: HTMLDivElement) => {
    scrollRef.current = el;
    setViewportMetrics({ scrollTop: el.scrollTop, clientHeight: el.clientHeight || 560 });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            setViewportMetrics((prev) =>
              Math.abs(prev.clientHeight - el.clientHeight) > 1
                ? { ...prev, clientHeight: el.clientHeight }
                : prev,
            );
          });
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      scrollRef.current = null;
    };
  }, []);

  // The turn that the agent works on: the last one, past any message that
  // still waits for the agent. It does not fold.
  const liveTurnId = useMemo(() => {
    if (store.status !== "streaming") return undefined;
    for (let index = store.turns.length - 1; index >= 0; index--) {
      const turn = store.turns[index]!;
      if (turn.role === "assistant") return turn.id;
      // A prompt that the agent took, or will take first, starts the next turn.
      if (!turn.delivery?.waits && !turn.delivery?.failed) return undefined;
    }
    return undefined;
  }, [store.status, store.turns]);

  // The latest reply keeps its actions in view; an earlier one shows them under the pointer.
  const latestReplyTurnId = useMemo(
    () =>
      store.turns.findLast(
        (turn) => turn.role === "assistant" && turn.id !== liveTurnId && replyOf(turn),
      )?.id,
    [store.turns, liveTurnId],
  );

  const searchable = useMemo(
    () => store.turns.map((turn) => ({ id: turn.id, text: extractTurnSearchText(turn) })),
    [store.turns],
  );
  const matches = useMemo(
    () => findMatchesBackward(searchable, anchor.findQuery),
    [searchable, anchor.findQuery],
  );
  const activeMatch = matches[anchor.activeMatchIndex];
  const activeMatchTurnId = activeMatch?.turnId;

  // Which folds are open, by turn. A fold stays as the reader left it while
  // its turn is out of the virtual window.
  const [openFolds, setOpenFolds] = useState<Readonly<Record<string, boolean>>>({});

  // Find: a match inside folded work opens that fold when its turn becomes
  // the current match, in the same render, so the view scrolls to the open
  // turn. The fold then stays open until the reader folds it.
  const revealFoldId = useMemo(() => {
    const needle = anchor.findQuery.trim().toLowerCase();
    if (!anchor.findOpen || !needle || !activeMatchTurnId) return undefined;
    const turn = store.turns.find((candidate) => candidate.id === activeMatchTurnId);
    if (!turn) return undefined;
    const { work } = foldTurn(turn, turn.id === liveTurnId);
    const inWork = extractTurnSearchText({ ...turn, blocks: work })
      .toLowerCase()
      .includes(needle);
    return work.length > 0 && inWork ? turn.id : undefined;
  }, [anchor.findOpen, anchor.findQuery, activeMatchTurnId, store.turns, liveTurnId]);
  const [revealedFoldId, setRevealedFoldId] = useState<string | undefined>(undefined);
  if (revealFoldId !== revealedFoldId) {
    setRevealedFoldId(revealFoldId);
    if (revealFoldId !== undefined && !openFolds[revealFoldId]) {
      setOpenFolds({ ...openFolds, [revealFoldId]: true });
    }
  }

  // A fold changes its turn's height. The row that the reader clicked keeps
  // its place: its top is read before the change and compared after it.
  // Folding near the thread's end leaves the thread shorter than the view
  // needs, so the column keeps that height (`heldHeight`) until the reader
  // scrolls up from it or new content fills it.
  const { hold, heldHeight, setHeldHeight } = useHeldRow(scrollRef, openFolds);
  const toggleFold = useCallback(
    (turnId: string, row: HTMLElement) => {
      hold(row);
      setOpenFolds((prev) => ({ ...prev, [turnId]: !prev[turnId] }));
    },
    [hold],
  );

  // Cmd+F opens backward-first find; Option+Enter opens the review of the turn recap.
  useWindowEvent("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      dispatchAnchor({ type: "open-find" });
    } else if (
      event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      event.key === "Enter" &&
      showReviewDock &&
      reviewDock
    ) {
      event.preventDefault();
      onOpenReview?.(reviewDock.reviewId);
    }
  });

  // Observe stream updates WITHOUT ever mutating scrollTop.
  useStreamAppend(store.seq, () => {
    const el = scrollRef.current;
    if (!el) return;
    dispatchAnchor({
      type: "stream-appended",
      metrics: {
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      },
    });
  });

  const shouldVirtualize = store.turns.length > VIRTUALIZE_THRESHOLD;

  // A turn's height is measured while it is in the window (a fold that opens
  // or closes is measured again); a turn that was never in it has the estimate.
  const turnHeights = useMemo(
    () => store.turns.map((turn) => measuredHeights[turn.id] ?? ESTIMATED_TURN_HEIGHT),
    [store.turns, measuredHeights],
  );

  const virtualWindow = useMemo(() => {
    if (!shouldVirtualize) {
      return {
        startIndex: 0,
        endIndex: store.turns.length - 1,
        topSpacer: 0,
        bottomSpacer: 0,
      };
    }
    return computeVirtualWindow(
      turnHeights,
      viewportMetrics.scrollTop,
      viewportMetrics.clientHeight,
      360,
    );
  }, [shouldVirtualize, store.turns.length, turnHeights, viewportMetrics]);

  // Keep viewport metrics accurate before and after virtualization activates
  // so crossing VIRTUALIZE_THRESHOLD while scrolled down never renders a blank frame.
  useMeasureOnSwitch(shouldVirtualize, () => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportMetrics((prev) =>
      prev.scrollTop === el.scrollTop && prev.clientHeight === el.clientHeight
        ? prev
        : { scrollTop: el.scrollTop, clientHeight: el.clientHeight },
    );
  });

  // Find scrolls only when the reader moves to another match: never when
  // stream chunks or height measurements arrive.
  const matchKey =
    anchor.findOpen && activeMatchTurnId
      ? `${activeMatchTurnId}\n${anchor.activeMatchIndex}\n${anchor.findQuery}`
      : null;
  useScrollToMatch(matchKey, () => {
    if (!activeMatchTurnId) return;
    const node = turnRefs.current[activeMatchTurnId];
    if (node) {
      node.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (!shouldVirtualize || !scrollRef.current) return;
    const index = store.turns.findIndex((turn) => turn.id === activeMatchTurnId);
    if (index < 0) return;
    let offset = 0;
    for (let i = 0; i < index; i++) offset += turnHeights[i] ?? ESTIMATED_TURN_HEIGHT;
    scrollRef.current.scrollTo({ top: Math.max(0, offset - 80), behavior: "smooth" });
  });

  // One ResizeObserver measures the turns in the window. It starts with the
  // first turn; when the last turn leaves it observes nothing, and goes.
  const turnObserver = useRef<ResizeObserver | null>(null);
  const registerTurnRef = useCallback((turnId: string, node: HTMLDivElement | null) => {
    const prev = turnRefs.current[turnId];
    if (prev === node) return;
    if (prev) turnObserver.current?.unobserve(prev);
    turnRefs.current[turnId] = node;
    if (!node || typeof ResizeObserver === "undefined") return;
    turnObserver.current ??= new ResizeObserver((entries) => {
      setMeasuredHeights((heights) => {
        let next: Record<string, number> | null = null;
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.turnMeasureId;
          if (!id) continue;
          const height = Math.round(
            entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height,
          );
          if (height > 0 && Math.abs(((next ?? heights)[id] ?? 0) - height) > 4) {
            next ??= { ...heights };
            next[id] = height;
          }
        }
        return next ?? heights;
      });
    });
    turnObserver.current.observe(node);
  }, []);

  const focusComposer = useCallback(() => {
    composerDockRef.current
      ?.querySelector<HTMLInputElement>('[data-slot="token-input"] input')
      ?.focus();
  }, []);

  const handleQuoteTurn = useCallback(
    (turn: SessionTurn) => {
      const raw = (replyOf(turn)?.text ?? extractTurnSearchText(turn)).replace(/\s+/g, " ").trim();
      const excerpt = raw.length > 44 ? `${raw.slice(0, 44)}…` : raw || "Quoted reply";
      dispatchComposer({
        type: "insert-token",
        option: {
          id: `quote-${turn.id}`,
          kind: "comment",
          value: `quote:${turn.id}`,
          label: `“${excerpt}”`,
        },
      });
      focusComposer();
    },
    [dispatchComposer, focusComposer],
  );

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    dispatchAnchor({ type: "jump-to-bottom", scrollTop: el.scrollHeight });
  };

  const renderedTurns =
    virtualWindow.endIndex >= virtualWindow.startIndex
      ? store.turns.slice(virtualWindow.startIndex, virtualWindow.endIndex + 1)
      : [];

  return (
    <div
      data-slot="session-thread-shell"
      data-virtualized={shouldVirtualize ? "true" : "false"}
      {...stylex.props(
        styles.shell,
        height === "100%" ? styles.shellFill : styles.shellHeight(height),
      )}
    >
      {/* Backward-first Find bar (only shown when invoked via Cmd+F) */}
      {anchor.findOpen && (
        <div data-slot="thread-find-bar" {...stylex.props(styles.findBar)}>
          <V2Icon name="search" size={13} xstyle={styles.findIcon} />
          <input
            ref={focusOnMount}
            type="text"
            value={anchor.findQuery}
            onChange={(event) =>
              dispatchAnchor({ type: "set-find-query", query: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") dispatchAnchor({ type: "close-find" });
              if (event.key === "Enter") {
                dispatchAnchor({
                  type: "step-match",
                  direction: event.shiftKey ? "newer" : "older",
                  totalMatches: matches.length,
                });
              }
            }}
            placeholder="Find from newest…"
            {...stylex.props(styles.findInput)}
          />
          <span {...stylex.props(text.mono, styles.findCount)}>
            {matches.length === 0 ? "0" : `${anchor.activeMatchIndex + 1}/${matches.length}`}
          </span>
          <IconButton
            aria-label="Older match"
            onClick={() =>
              dispatchAnchor({
                type: "step-match",
                direction: "older",
                totalMatches: matches.length,
              })
            }
          >
            <V2Icon name="arrow-up" size={13} />
          </IconButton>
          <IconButton
            aria-label="Newer match"
            onClick={() =>
              dispatchAnchor({
                type: "step-match",
                direction: "newer",
                totalMatches: matches.length,
              })
            }
          >
            <V2Icon name="arrow-down" size={13} />
          </IconButton>
          <IconButton
            aria-label="Close find"
            onClick={() => dispatchAnchor({ type: "close-find" })}
          >
            <V2Icon name="x" size={13} />
          </IconButton>
        </div>
      )}

      <div {...stylex.props(styles.body)}>
        {/* Scrollable transcript */}
        <div
          ref={attachScroll}
          data-slot="thread-scroll-viewport"
          onScroll={(event) => {
            const el = event.currentTarget;
            setViewportMetrics({ scrollTop: el.scrollTop, clientHeight: el.clientHeight });
            // The room that a fold left is given back as the reader scrolls
            // up from it: what goes is under the view, so nothing moves.
            setHeldHeight((held) =>
              held > 0 ? Math.min(held, Math.ceil(el.scrollTop + el.clientHeight)) : held,
            );
            dispatchAnchor({
              type: "user-scroll",
              metrics: {
                scrollTop: el.scrollTop,
                scrollHeight: el.scrollHeight,
                clientHeight: el.clientHeight,
              },
            });
          }}
          {...stylex.props(styles.viewport)}
        >
          <div {...stylex.props(styles.column, heldHeight > 0 && styles.held(heldHeight))}>
            {loading && store.turns.length === 0 && (
              <div role="status" {...stylex.props(styles.row, styles.loading)}>
                Loading the thread…
              </div>
            )}
            {virtualWindow.topSpacer > 0 && (
              <div aria-hidden="true" {...stylex.props(styles.spacer(virtualWindow.topSpacer))} />
            )}
            {renderedTurns.map((turn) => (
              <div
                key={turn.id}
                data-turn-measure-id={turn.id}
                ref={(node) => registerTurnRef(turn.id, node)}
              >
                <PureTurnItem
                  turn={turn}
                  live={turn.id === liveTurnId}
                  latest={turn.id === latestReplyTurnId}
                  highlighted={anchor.findOpen && activeMatchTurnId === turn.id}
                  foldOpen={openFolds[turn.id] ?? false}
                  now={now}
                  onToggleFold={toggleFold}
                  onOpenReview={onOpenReview}
                  onWikiLink={onWikiLink}
                  onQuoteTurn={handleQuoteTurn}
                  onForkTurn={onForkTurn}
                />
              </div>
            ))}
            {virtualWindow.bottomSpacer > 0 && (
              <div
                aria-hidden="true"
                {...stylex.props(styles.spacer(virtualWindow.bottomSpacer))}
              />
            )}

            {/* Turn recap, as classic Med's TurnRecap: one quiet line of facts,
                then Review and Reply. Dismissed, it keeps its place out of
                sight, so nothing in the thread moves. */}
            {reviewDock && (
              <section
                aria-label="Turn recap"
                aria-hidden={showReviewDock ? undefined : true}
                inert={!showReviewDock}
                data-recap={showReviewDock ? "shown" : "hidden"}
                {...stylex.props(styles.recap, !showReviewDock && styles.recapHidden)}
              >
                <p {...stylex.props(text.num, styles.recapFacts)}>
                  <span>
                    {reviewDock.files.toLocaleString()} {reviewDock.files === 1 ? "file" : "files"}
                  </span>
                  <span {...stylex.props(styles.recapLines)}>
                    <span {...stylex.props(styles.added)}>
                      +{reviewDock.added.toLocaleString()}
                    </span>
                    <span {...stylex.props(styles.removed)}>
                      −{reviewDock.removed.toLocaleString()}
                    </span>
                  </span>
                </p>
                <div {...stylex.props(styles.recapActions)}>
                  <Button
                    variant="primary"
                    aria-keyshortcuts="Alt+Enter"
                    xstyle={styles.recapButton}
                    onClick={() => onOpenReview?.(reviewDock.reviewId)}
                  >
                    Review
                    <span aria-hidden="true" {...stylex.props(text.num, styles.recapHint)}>
                      ⌥↵
                    </span>
                  </Button>
                  <Button
                    variant="ghost"
                    xstyle={[styles.recapButton, styles.recapReply]}
                    onClick={() => {
                      setDismissedReviewId(reviewDock.reviewId);
                      focusComposer();
                    }}
                  >
                    Reply
                  </Button>
                  <IconButton
                    aria-label="Dismiss review prompt"
                    xstyle={styles.recapClose}
                    onClick={() => setDismissedReviewId(reviewDock.reviewId)}
                  >
                    <V2Icon name="x" size={13} />
                  </IconButton>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Floating Latest pill matching session-styles.ts */}
        {anchor.unseenBelow > 0 && (
          <div {...stylex.props(styles.latest)}>
            <FloatingPill
              data-slot="jump-to-latest"
              xstyle={styles.latestPill}
              onClick={jumpToBottom}
            >
              <V2Icon name="arrow-down" size={12} xstyle={styles.latestIcon} />
              New output below
            </FloatingPill>
          </div>
        )}
      </div>

      {/* The banners and the message box, over the thread's foot: a soft
          fade, then the box on the canvas. Each sits 12 pixels in from the
          column's sides, clear of the scroll bar. */}
      <div ref={composerDockRef} {...stylex.props(styles.dock)}>
        {composerBanner && <div {...stylex.props(styles.bar, styles.banner)}>{composerBanner}</div>}
        {!hideComposer && (
          <div {...stylex.props(styles.bar, styles.composer)}>
            <TokenInput
              state={composer}
              dispatch={dispatchComposer}
              options={triggerOptions}
              placeholder={placeholder}
              streaming={store.status === "streaming"}
              onSubmit={onSend}
              onStop={onStop}
            />
          </div>
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  // A turn: the user's bubble, or the agent's work and reply. The ring marks
  // the turn that holds the active Find match.
  turn: {
    minWidth: 0,
    borderRadius: radius.row,
    outlineWidth: 1.5,
    outlineStyle: "solid",
    outlineColor: "transparent",
    outlineOffset: 4,
    transitionProperty: "outline-color",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
  },
  turnHighlighted: { outlineColor: tokens.accent },
  // One row of the thread. It holds its children's margins, so its height is
  // all of its space, with 6 pixels under it.
  unit: { position: "relative", display: "flow-root", minWidth: 0, paddingBottom: 6 },

  // The user's message: a bubble at the right, which reaches 10 pixels past
  // the text's edge so that its text ends at the edge.
  userRow: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: 4,
    marginBlock: 10,
  },
  userBubble: {
    position: "relative",
    boxSizing: "border-box",
    maxWidth: "min(86%, calc(100% - 28px))",
    marginRight: -10,
    paddingBlock: 9,
    paddingInline: 10,
    borderRadius: radius.lg,
    backgroundColor: tokens.fill,
    color: tokens.text,
  },
  // Why a message waits, or that it failed, under its bubble.
  delivery: {
    maxWidth: "86%",
    color: tokens.faint,
    fontSize: 11,
    lineHeight: "14px",
    textAlign: "right",
  },
  deliveryFailed: { color: tokens.red },

  // The shared row of a turn's work: the fold, a tool call, a thought.
  row: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    minWidth: 0,
    minHeight: 28,
    paddingBlock: 3,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover:not(:disabled)": tokens.text },
    fontFamily: font.ui,
    fontSize: 12.5,
    lineHeight: 1.5,
    textAlign: "left",
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  // A finished turn's work in one quiet row, with a hairline to the column's edge.
  fold: {
    gap: 6,
    color: { default: tokens.faint, ":hover": tokens.muted },
    fontSize: 11.5,
    fontVariantNumeric: "tabular-nums",
  },
  rule: { flex: "1", height: 1, backgroundColor: tokens.line },
  chevron: {
    flexShrink: 0,
    color: tokens.faint,
    transform: "rotate(0deg)",
    transitionProperty: "transform",
    transitionDuration: "150ms",
    transitionTimingFunction: ease.out,
  },
  chevronClosed: { transform: "rotate(-90deg)" },
  rowIcon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 16,
    flexShrink: 0,
    color: tokens.faint,
  },
  rowIconRunning: { color: tokens.accent },
  rowIconError: { color: tokens.red },
  rowLabel: { flex: "1", minWidth: 0 },
  rowVerb: { color: tokens.text, fontWeight: 500 },
  rowDetail: {
    marginBlock: 4,
    marginRight: 0,
    marginLeft: 24,
    maxHeight: 220,
    overflow: "auto",
    paddingBlock: 9,
    paddingInline: 11,
    borderRadius: radius.sm,
    backgroundColor: tokens.panel,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    color: tokens.text,
    fontSize: 11.5,
    lineHeight: 1.6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },

  // A reply's prose. Its margin and the actions' margin under it are one 4 pixel space.
  reply: { marginBlock: 4 },
  // The actions under a reply. They keep their room, so the thread does not
  // move; they show while the pointer or the focus is on the reply, always
  // for the latest reply, and always where there is no pointer.
  turnActions: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    height: 24,
    marginTop: 4,
    marginInline: -6,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      [stylex.when.ancestor(":focus-within")]: 1,
      "@media (hover: none)": 1,
    },
    transitionProperty: "opacity",
    transitionDuration: { default: "120ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
  },
  turnActionsShown: { opacity: 1 },
  turnAction: {
    width: "auto",
    minWidth: 24,
    height: 24,
    paddingBlock: 1,
    paddingInline: 6,
    color: { default: tokens.faint, ":hover:not(:disabled)": tokens.text },
  },
  turnTime: {
    marginLeft: 6,
    color: tokens.faint,
    fontSize: 11.5,
    whiteSpace: "nowrap",
  },

  // The card that hands a review off from the thread.
  reviewCard: {
    display: "flex",
    alignItems: "center",
    gap: 11,
    marginBlock: 4,
    paddingBlock: 10,
    paddingInline: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.panel,
  },
  reviewIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: tokens.fill,
    color: tokens.muted,
    flexShrink: 0,
  },
  reviewBody: { flex: "1", minWidth: 0 },
  reviewTitleRow: { display: "flex", alignItems: "center", gap: 7 },
  reviewTitle: {
    fontWeight: 550,
    fontSize: 13,
    color: tokens.text,
  },
  reviewStats: {
    marginTop: 2,
    fontSize: 11.5,
    display: "flex",
    gap: 8,
    color: tokens.faint,
  },
  added: { color: tokens.green },
  removed: { color: tokens.red },
  // A plain colour: the label keeps it under the pointer, as it did before.
  openReview: { color: tokens.text },

  shell: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    backgroundColor: tokens.canvas,
  },
  shellFill: { flex: "1", minHeight: 0 },
  shellHeight: (height: number | string) => ({ height }),

  findBar: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 6,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    backgroundColor: tokens.panel,
  },
  findIcon: { color: tokens.faint },
  findInput: {
    flex: "1",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    outline: "none",
  },
  findCount: { fontSize: 11, color: tokens.faint },

  // The thread and the pill that floats over it.
  body: {
    position: "relative",
    flex: "1",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  // A slim scroll bar, as classic Med's thread: 12 pixels with a 4 pixel thumb.
  viewport: {
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    overflowX: "hidden",
    overscrollBehavior: "contain",
    "::-webkit-scrollbar": { width: 12, height: 12 },
    "::-webkit-scrollbar-thumb": {
      minHeight: 36,
      borderWidth: 4,
      borderStyle: "solid",
      borderColor: "transparent",
      borderRadius: 6,
      backgroundClip: "padding-box",
      backgroundColor: `color-mix(in srgb, ${tokens.text} 16%, transparent)`,
    },
  },
  // The reading column: its text is 768 wide, between 22 pixel sides. Its
  // foot clears the fade of the message box's dock.
  column: {
    boxSizing: "border-box",
    width: "100%",
    maxWidth: COLUMN,
    marginBlock: 0,
    marginInline: "auto",
    paddingTop: 20,
    paddingInline: 22,
    paddingBottom: 20 + FADE,
  },
  // The height that the column keeps after a fold closed near its end.
  held: (minHeight: number) => ({ minHeight }),
  // Stands in for the turns that virtualization leaves out.
  spacer: (height: number) => ({ height }),
  loading: { color: tokens.faint, cursor: "default" },

  // 6 pixels over the dock's fade.
  latest: {
    position: "absolute",
    insetInline: 0,
    bottom: FADE + 6,
    marginInline: "auto",
    width: "fit-content",
    zIndex: 4,
  },
  latestPill: { paddingLeft: 10 },
  latestIcon: { color: tokens.muted },

  // The dock lies over the thread's last 28 pixels and fades them out. It
  // lets clicks through to the thread there; its parts take their own.
  dock: {
    position: "relative",
    zIndex: 3,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    marginTop: -FADE,
    // The scroll bar's width.
    marginRight: 12,
    paddingTop: FADE,
    pointerEvents: "none",
    backgroundImage: `linear-gradient(to bottom, transparent, ${tokens.canvas} 26px)`,
  },
  // A card or bar under the thread: 12 pixels in from the column's sides,
  // as from the pane's sides in a narrow pane.
  bar: {
    marginInline: `max(12px, calc((100% - ${COLUMN}px) / 2 + 12px))`,
    pointerEvents: "auto",
  },
  banner: { marginBottom: 8 },
  composer: { marginBottom: 12 },

  // The end of a turn: one quiet line of facts, then Review and Reply.
  recap: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    marginTop: 12,
  },
  recapHidden: { visibility: "hidden" },
  recapFacts: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: 7,
    rowGap: 2,
    margin: 0,
    color: tokens.muted,
    fontSize: 12,
    lineHeight: 1.5,
  },
  recapLines: { display: "inline-flex", gap: 5 },
  recapActions: { display: "flex", alignItems: "center", gap: 4 },
  recapButton: { height: 26, paddingInline: 8, fontSize: 12 },
  recapHint: { marginLeft: 2, opacity: 0.6, fontWeight: 400 },
  // A plain colour: Reply keeps it under the pointer.
  recapReply: { fontWeight: 450, color: tokens.text },
  recapClose: { marginLeft: "auto", color: tokens.faint },
});
