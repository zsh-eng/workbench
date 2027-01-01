import { liveAssistant, lastReply } from "@/v2/behaviors/turn-work";
import { primaryKey } from "@/v2/theme/keys";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import {
  type ReadingPositions,
  isNearBottom,
  createScrollAnchorState,
  findMatchesBackward,
  scrollAnchorReducer,
} from "@/v2/behaviors/scroll-anchor";
import {
  extractTurnSearchText,
  type SessionTurn,
  type StreamStoreState,
} from "@/v2/behaviors/stream-store";
import { type TriggerOption } from "@/v2/behaviors/token-input";
import { createReplyBox, type SendReply, type ReplyBox } from "@/v2/behaviors/reply-box";
import { useWindowEvent } from "@/v2/effects/use-event";
import { ActionLabel, Button, FloatingPill } from "@/v2/primitives/controls";
import { ReplyComposer, type AgentTools } from "@/v2/primitives/TokenInput";
import { FindBar } from "@/v2/primitives/thread/FindBar";
import { replyOf, TurnRow } from "@/v2/primitives/thread/TurnItem";
import { TurnRecap, type ReviewDockFacts } from "@/v2/primitives/thread/TurnRecap";
import { quotePreview, summarizeQuote } from "@/v2/behaviors/reply-quote";
import { usePassage } from "@/v2/primitives/thread/use-passage";
import { useTurnFolds } from "@/v2/primitives/thread/turn-folds";
import { useScrollToMatch, useStreamAppend } from "@/v2/primitives/thread/use-thread-scroll";
import { useVirtualTurns } from "@/v2/primitives/thread/virtual-turns";
import { LoadingRow, WorkingRow } from "@/v2/primitives/thread/WorkRow";
import { V2Icon } from "@/v2/theme/icons";
import { tokens } from "@/v2/theme/tokens.stylex";

export { PureTurnItem } from "@/v2/primitives/thread/TurnItem";

/** The thread's column: 768 pixels of text and its 22 pixel sides, as classic Med's. */
const COLUMN = 812;
/** The fade at the top of the message box's dock, which lies over the thread's foot. */
const FADE = 28;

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
  replyBox,
  positions,
  earlier,
  generation,
  triggerOptions,
  reviewDock,
  composerBanner,
  agentTools,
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
  positions?: ReadingPositions;
  generation?: number;
  earlier?: { state: "idle" | "loading" | "failed"; load: () => void };
  replyBox?: ReplyBox;
  triggerOptions: readonly TriggerOption[];
  reviewDock?: ReviewDockFacts;
  composerBanner?: ReactNode;
  agentTools?: AgentTools;
  hideComposer?: boolean;
  /** What the empty message box says, with the agent's name. */
  placeholder?: string;
  /** The clock for each reply's age, from the app. Without it a reply shows `createdAt`. */
  now?: number;
  /** The thread's first view is on its way: an empty thread says so. */
  loading?: boolean;
  onSend?: SendReply;
  onStop?: () => void;
  onOpenReview?: (reviewId: string) => void;
  onForkTurn?: (turnId: string) => void;
  onWikiLink?: (target: string) => void;
  height?: number | string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const [dismissedReviewId, setDismissedReviewId] = useState<string | null>(null);
  const firstRead = loading && store.turns.length === 0;
  const showReviewDock =
    !firstRead && Boolean(reviewDock) && dismissedReviewId !== reviewDock?.reviewId;

  const [anchor, dispatchAnchor] = useReducer(
    scrollAnchorReducer,
    undefined,
    createScrollAnchorState,
  );
  // Editing a draft repaints the composer alone, even in long conversations.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [composer] = useState(() => replyBox ?? createReplyBox(store.threadId));

  const liveTurnId = useMemo(() => liveAssistant(store), [store]);
  const runningTool = useMemo(
    () =>
      liveTurnId &&
      store.turns
        .findLast((t) => t.id === liveTurnId)
        ?.blocks.some((block) => block.kind === "tool" && block.status === "running"),
    [liveTurnId, store.turns],
  );
  const latestReplyTurnId = useMemo(() => lastReply(store, liveTurnId), [store, liveTurnId]);

  const searchable = useMemo(
    () =>
      anchor.findOpen
        ? store.turns.map((turn) => ({ id: turn.id, text: extractTurnSearchText(turn) }))
        : [],
    [store.turns, anchor.findOpen],
  );
  const matches = useMemo(
    () => findMatchesBackward(searchable, anchor.findQuery),
    [searchable, anchor.findQuery],
  );
  const activeMatchIndex = matches.findIndex((m) => m.turnId === anchor.findTarget?.turnId);
  const activeMatch = matches[activeMatchIndex];
  const activeMatchTurnId = activeMatch?.turnId;

  const { hit, openFolds, toggleFold, heldHeight, setHeldHeight } = useTurnFolds({
    turns: store.turns,
    anchor,
    activeMatchTurnId,
    liveTurnId,
    scrollRef,
  });

  const shell = useRef<HTMLDivElement>(null);
  // Cmd+F opens backward-first find; Option+Enter opens the review of the turn recap.
  // A thread out of view, under a note, a page, or an expanded panel, takes no keys.
  useWindowEvent("keydown", (event) => {
    if (event.defaultPrevented || composing(event) || event.shiftKey) return;
    const mod = event.metaKey || event.ctrlKey;
    const find = primaryKey(event) && !event.altKey && event.key.toLowerCase() === "f";
    const review = event.altKey && !mod && event.key === "Enter" && showReviewDock && reviewDock;
    // Only the two shortcuts need a layout read. In particular, ordinary
    // typing must not force style and layout in a long conversation.
    if (
      (!find && !review) ||
      !scrollRef.current?.checkVisibility() ||
      document.querySelector('dialog[open], [role="dialog"], [role="menu"]')
    )
      return;
    event.preventDefault();
    if (find) {
      const input = shell.current?.querySelector<HTMLInputElement>(
        '[data-slot="thread-find-bar"] input',
      );
      if (input) {
        input.focus({ preventScroll: true });
        input.select();
      } else dispatchAnchor({ type: "open-find" });
    } else if (review) {
      onOpenReview?.(reviewDock.reviewId);
    }
  });

  const {
    jumpToBottom,
    imageLoaded,
    attachScroll,
    viewportMetrics,
    setViewportMetrics,
    shouldVirtualize,
    virtualWindow,
    renderedTurns,
    registerTurn,
    scrollToTurn,
    stepMessage,
    clearStep,
    cursor,
  } = useVirtualTurns(store.turns, scrollRef, store.threadId, positions, loading, openFolds);

  // A seek to the very top need not produce any native scroll event.
  useStreamAppend(store.turns, loading, generation, viewportMetrics, (appended) => {
    const el = scrollRef.current;
    if (!el?.clientHeight) return;
    if (appended) dispatchAnchor({ type: "stream-appended", metrics: el });
    else if (anchor.atBottom !== isNearBottom(el))
      dispatchAnchor({ type: "user-scroll", metrics: el });
  });

  useScrollToMatch(
    scrollRef,
    activeMatch && store.turns[activeMatch.index],
    Boolean(
      activeMatch &&
      activeMatch.index >= virtualWindow.startIndex &&
      activeMatch.index <= virtualWindow.endIndex,
    ),
    hit?.id,
    anchor.findQuery,
    anchor.findTarget,
    scrollToTurn,
  );

  const focusComposer = useCallback(() => {
    composerDockRef.current
      ?.querySelector<HTMLTextAreaElement>('[data-slot="token-input"] textarea')
      ?.focus();
  }, []);

  // Reading and writing are separate keyboard contexts. Local pickers,
  // text selection and IME composition get the first chance at Escape.
  useWindowEvent("keydown", (event) => {
    if (event.defaultPrevented || composing(event) || event.metaKey) return;
    const el = scrollRef.current;
    if (!el) return;
    const { key, target } = event;
    const plain = !event.altKey && !event.ctrlKey && !event.shiftKey;
    if (plain && key === "Escape" && target instanceof HTMLElement) {
      if (anchor.findOpen && shell.current?.contains(target)) {
        event.preventDefault();
        dispatchAnchor({ type: "close-find" });
      } else if (
        target instanceof HTMLTextAreaElement &&
        composerDockRef.current?.contains(target)
      ) {
        event.preventDefault();
        el.focus({ preventScroll: true });
      }
      return;
    }
    if (target !== el) return;
    if (cursor && /^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(key)) clearStep();
    if (plain && key === "Enter" && !hideComposer) {
      event.preventDefault();
      if (!event.repeat) focusComposer();
      return;
    }
    // Option or AltGr (Ctrl+Alt) types these characters on several layouts.
    // Only the focused transcript takes them. Keep Ctrl+[ and Ctrl+] for history.
    if (event.ctrlKey && !event.altKey) return;
    if (key !== "[" && key !== "]" && key !== "{" && key !== "}") return;
    event.preventDefault();
    if (anchor.findOpen) dispatchAnchor({ type: "close-find" });
    stepMessage(
      key === "[" || key === "{" ? -1 : 1,
      key === "{" || key === "}",
      earlier && earlier.state !== "loading" ? earlier.load : undefined,
    );
  });

  const { passage, clear } = usePassage(scrollRef, store.seq, !hideComposer);
  const quote = useCallback(
    (id: string, words: string) => {
      if (!words) return;
      composer.dispatch({
        type: "insert-token",
        option: { id, kind: "quote", value: words, label: `“${quotePreview(words)}”` },
      });
      window.getSelection()?.removeAllRanges();
      clear();
      focusComposer();
    },
    [clear, focusComposer, composer],
  );
  const handleQuoteTurn = useCallback(
    (turn: SessionTurn) =>
      quote(
        turn.id,
        passage?.turnId === turn.id ? passage.text : summarizeQuote(replyOf(turn)?.text ?? ""),
      ),
    [quote, passage],
  );

  return (
    <div
      ref={shell}
      data-slot="session-thread-shell"
      data-virtualized={shouldVirtualize ? "true" : "false"}
      {...stylex.props(
        styles.shell,
        height === "100%" ? styles.shellFill : styles.shellHeight(height),
      )}
    >
      {anchor.findOpen && (
        <FindBar
          query={anchor.findQuery}
          activeMatchIndex={activeMatchIndex}
          matches={matches}
          onQuery={(query) => {
            const needle = query.trim().toLowerCase();
            const first = needle
              ? searchable.findLast((t) => t.text.toLowerCase().includes(needle))?.id
              : undefined;
            dispatchAnchor({ type: "set-find-query", query, first });
          }}
          dispatch={dispatchAnchor}
        />
      )}

      <div {...stylex.props(styles.body)}>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- wheel and pointer navigation clear the current keyboard mark on this scroll region. */}
        <div
          ref={attachScroll}
          data-slot="thread-scroll-viewport"
          role="region"
          aria-label="Conversation"
          aria-keyshortcuts="[ ] Shift+[ Shift+]"
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll region needs a tab stop for paging and message navigation in all browsers.
          tabIndex={0}
          onBlur={clearStep}
          onPointerDownCapture={clearStep}
          onWheel={clearStep}
          onLoadCapture={(event) => {
            if (event.target instanceof HTMLImageElement) imageLoaded(event.currentTarget);
          }}
          onScroll={(event) => {
            const el = event.currentTarget;
            if (!el.clientHeight) return;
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
          {...stylex.props(styles.viewport, Boolean(cursor) && styles.marked)}
        >
          <div {...stylex.props(styles.column, heldHeight > 0 && styles.held(heldHeight))}>
            {earlier && (
              <Button
                variant="ghost"
                aria-busy={earlier.state === "loading"}
                disabled={earlier.state === "loading"}
                xstyle={styles.earlier}
                onClick={earlier.load}
              >
                <ActionLabel
                  active={earlier.state === "loading"}
                  label={
                    earlier.state === "failed"
                      ? "Retry loading earlier messages"
                      : "Load earlier messages"
                  }
                  pending="Loading earlier messages…"
                />
              </Button>
            )}
            {firstRead && <LoadingRow />}
            {virtualWindow.topSpacer > 0 && (
              <div aria-hidden="true" {...stylex.props(styles.spacer(virtualWindow.topSpacer))} />
            )}
            {renderedTurns.map((turn) => (
              <TurnRow
                key={turn.id}
                register={registerTurn}
                turn={turn}
                live={turn.id === liveTurnId}
                latest={turn.id === latestReplyTurnId}
                highlighted={anchor.findOpen ? activeMatchTurnId === turn.id : cursor === turn.id}
                foldOpen={openFolds[turn.id] ?? false}
                findHit={activeMatchTurnId === turn.id ? hit : undefined}
                now={now}
                onToggleFold={toggleFold}
                onOpenReview={onOpenReview}
                onWikiLink={onWikiLink}
                onQuoteTurn={hideComposer ? undefined : handleQuoteTurn}
                onForkTurn={onForkTurn}
                queued={
                  turn.delivery?.queuedId
                    ? agentTools?.follow?.rows.find((m) => m.id === turn.delivery?.queuedId)
                    : undefined
                }
              />
            ))}
            {virtualWindow.bottomSpacer > 0 && (
              <div
                aria-hidden="true"
                {...stylex.props(styles.spacer(virtualWindow.bottomSpacer))}
              />
            )}
            {store.status === "streaming" && !runningTool && !firstRead && <WorkingRow />}

            {reviewDock && !firstRead && (
              <TurnRecap
                reviewDock={reviewDock}
                shown={showReviewDock}
                onOpenReview={onOpenReview}
                onReply={() => {
                  setDismissedReviewId(reviewDock.reviewId);
                  focusComposer();
                }}
                onDismiss={() => setDismissedReviewId(reviewDock.reviewId)}
              />
            )}
          </div>
        </div>

        {passage && Math.abs(passage.scrollTop - viewportMetrics.scrollTop) < 2 && (
          <div {...stylex.props(styles.quoteAt(passage.x, passage.y))}>
            <FloatingPill
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => quote(passage.turnId, passage.text)}
            >
              <V2Icon name="reply" size={13} /> Quote
            </FloatingPill>
          </div>
        )}
        {/* Floating Latest pill matching session-styles.ts */}
        {!anchor.atBottom && !optionsOpen && (
          <div {...stylex.props(styles.latest)}>
            <FloatingPill
              data-slot="jump-to-latest"
              xstyle={styles.latestPill}
              onClick={jumpToBottom}
            >
              <V2Icon name="arrow-down" size={12} xstyle={styles.latestIcon} />
              {anchor.unseenBelow ? "New output below" : "Jump to latest"}
            </FloatingPill>
          </div>
        )}
      </div>

      {/* The banners and the message box, over the thread's foot: a soft
          fade, then the box on the canvas. Each sits 12 pixels in from the
          column's sides, clear of the scroll bar. */}
      <div data-slot="reply-dock" ref={composerDockRef} {...stylex.props(styles.dock)}>
        {composerBanner && <div {...stylex.props(styles.bar, styles.banner)}>{composerBanner}</div>}
        {!hideComposer && (
          <div {...stylex.props(styles.bar, styles.composer)}>
            <ReplyComposer
              box={composer}
              agentTools={
                agentTools && { ...agentTools, optionsOpen, onOptionsOpenChange: setOptionsOpen }
              }
              options={triggerOptions}
              placeholder={placeholder}
              streaming={store.status === "streaming"}
              onSend={onSend}
              onStop={onStop}
            />
          </div>
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  shell: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    backgroundColor: tokens.canvas,
  },
  shellFill: { flex: "1", minHeight: 0 },
  shellHeight: (height: number | string) => ({ height }),

  // The thread and the pill that floats over it.
  body: {
    position: "relative",
    containerType: "size",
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
    // A real scrollbar takes room on both sides. Overlay scrollbars take
    // none. The text and reply remain centered on the same axis.
    scrollbarGutter: "stable both-edges",
    // oxlint-disable-next-line stylex/valid-styles -- ::highlight() compiles as in DocumentView.
    "::highlight(med-v2-find-on)": { backgroundColor: tokens.findCurrent },
    outlineOffset: -2,
    outline: { default: "none", ":focus-visible": `1px solid ${tokens.accent}` },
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
  // Once a bracket selects a message, that message carries the focus ring.
  marked: { outline: { default: "none", ":focus-visible": "none" } },
  // The reading column: its text is 768 wide, between 22 pixel sides. Its
  // foot clears the fade of the message box's dock.
  column: {
    boxSizing: "border-box",
    width: "calc(100cqw - 44px)",
    maxWidth: COLUMN - 44,
    marginBlock: 0,
    marginInline: "auto",
    paddingTop: 20,
    paddingBottom: 20 + FADE,
  },
  earlier: {
    width: "100%",
    height: 44,
    transform: { default: "none", ":active:not(:disabled)": "none" },
  },
  // The height that the column keeps after a fold closed near its end.
  held: (minHeight: number) => ({ minHeight }),
  // Stands in for the turns that virtualization leaves out.
  spacer: (height: number) => ({ height }),

  // 6 pixels over the dock's fade.
  quoteAt: (left: number, top: number) => ({
    position: "absolute",
    left,
    top,
    transform: "translateX(-50%)",
    zIndex: 5,
  }),
  latest: {
    display: { default: "block", "@container (max-height: 63px)": "none" },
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
    // The send and mention menus own clicks over the floating Latest
    // and Quote controls, even when an attachment raises the whole dock.
    zIndex: 6,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    marginTop: -FADE,
    boxSizing: "border-box",
    // The fade overlaps the transcript. Do not charge it to the cards.
    maxHeight: `calc(100% + ${FADE}px)`,
    paddingTop: FADE,
    pointerEvents: "none",
    backgroundImage: `linear-gradient(to bottom, transparent, ${tokens.canvas} 26px)`,
  },
  // The reply adds 14px of its own padding. Its first letter lines up
  // with the transcript at 22px, even with overlay scrollbars.
  bar: {
    marginInline: `max(8px, calc((100% - ${COLUMN}px) / 2 + 8px))`,
    pointerEvents: "auto",
  },
  banner: {
    marginBottom: 8,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    overflowY: "auto",
  },
  composer: { marginBottom: 12, flexShrink: 0 },
});
