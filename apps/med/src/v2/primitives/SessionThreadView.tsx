import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  createScrollAnchorState,
  findMatchesBackward,
  scrollAnchorReducer,
} from "../behaviors/scroll-anchor";
import {
  extractTurnSearchText,
  type SessionTurn,
  type StreamStoreState,
} from "../behaviors/stream-store";
import {
  createTokenInputState,
  tokenInputReducer,
  type PromptToken,
  type TriggerOption,
} from "../behaviors/token-input";
import { V2Icon } from "../theme/icons";
import { MarkdownSurface } from "./MarkdownSurface";
import { TokenInput } from "./TokenInput";

/**
 * Layer B: Pure Turn Renderer — zero scroll logic, zero fetching.
 * Matches real Med's quiet user card, borderless inline tool rows (ToolCall.tsx),
 * and calm HandoffCard (HandoffCard.tsx).
 */
export function PureTurnItem({
  turn,
  highlighted,
  onOpenReview,
  onWikiLink,
}: {
  turn: SessionTurn;
  highlighted?: boolean;
  onOpenReview?: (reviewId: string) => void;
  onWikiLink?: (target: string) => void;
}) {
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const isUser = turn.role === "user";

  return (
    <article
      data-slot="session-turn"
      data-role={turn.role}
      data-highlighted={highlighted ? "true" : "false"}
      style={{
        padding: isUser ? "11px 15px" : "2px 2px",
        borderRadius: isUser ? 12 : 8,
        background: isUser ? "var(--v2-panel)" : "transparent",
        boxShadow: highlighted ? "0 0 0 1.5px var(--v2-accent)" : undefined,
        transition: "box-shadow 140ms var(--v2-ease-out)",
      }}
    >
      {!isUser && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginBottom: 5,
            fontSize: 11.5,
            color: "var(--v2-faint)",
          }}
        >
          <span style={{ fontWeight: 520, color: "var(--v2-muted)" }}>
            {turn.agentLabel ?? "Agent"}
          </span>
          <span>·</span>
          <span>{turn.createdAt}</span>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {turn.blocks.map((block) => {
          if (block.kind === "markdown") {
            return <MarkdownSurface key={block.id} markdown={block.text} onWikiLink={onWikiLink} />;
          }
          if (block.kind === "tool") {
            const open = Boolean(expandedTools[block.id]);
            return (
              <div key={block.id}>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedTools((prev) => ({ ...prev, [block.id]: !prev[block.id] }))
                  }
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 26,
                    padding: "2px 0",
                    border: 0,
                    background: "transparent",
                    color: "var(--v2-muted)",
                    fontFamily: "var(--v2-font-ui)",
                    fontSize: 12.5,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <V2Icon
                    name="terminal"
                    size={13}
                    style={{
                      color:
                        block.status === "error"
                          ? "var(--v2-red)"
                          : block.status === "running"
                            ? "var(--v2-accent)"
                            : "var(--v2-faint)",
                    }}
                  />
                  <span style={{ color: "var(--v2-text)", fontWeight: 480 }}>{block.name}</span>
                  <span
                    className="v2-mono"
                    style={{
                      color: "var(--v2-faint)",
                      fontSize: 11.5,
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {block.summary}
                  </span>
                  <V2Icon
                    name="chevron"
                    size={11}
                    style={{
                      color: "var(--v2-faint)",
                      transform: open ? "rotate(0deg)" : "rotate(-90deg)",
                      transition: "transform 160ms var(--v2-ease-out)",
                    }}
                  />
                </button>
                {open && block.detail && (
                  <pre
                    className="v2-mono"
                    style={{
                      margin: "4px 0 2px 21px",
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "var(--v2-code-bg)",
                      boxShadow: "inset 0 0 0 1px var(--v2-line)",
                      fontSize: 11.5,
                      lineHeight: 1.55,
                      color: "var(--v2-muted)",
                      overflowX: "auto",
                    }}
                  >
                    {block.detail}
                  </pre>
                )}
              </div>
            );
          }
          // Discreet HandoffCard matching apps/med/src/web/components/session/HandoffCard.tsx
          return (
            <div
              key={block.id}
              data-slot="session-review-card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 11,
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 28,
                  height: 28,
                  borderRadius: 7,
                  background: "var(--v2-fill)",
                  color: "var(--v2-muted)",
                  flexShrink: 0,
                }}
              >
                <V2Icon name="review" size={14} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <span
                    style={{
                      fontWeight: 550,
                      fontSize: 13,
                      color: "var(--v2-text)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {block.title}
                  </span>
                  <span className="v2-mono" style={{ fontSize: 11, color: "var(--v2-faint)" }}>
                    r{block.revision}
                  </span>
                </div>
                <div
                  className="v2-mono"
                  style={{
                    marginTop: 2,
                    fontSize: 11.5,
                    display: "flex",
                    gap: 8,
                    color: "var(--v2-faint)",
                  }}
                >
                  <span>{block.files} files</span>
                  <span style={{ color: "var(--v2-green)" }}>+{block.added}</span>
                  <span style={{ color: "var(--v2-red)" }}>−{block.removed}</span>
                  <span>· {block.comments} notes</span>
                </div>
              </div>
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                style={{ height: 28, fontSize: 12.5, color: "var(--v2-text)" }}
                onClick={() => onOpenReview?.(block.reviewId)}
              >
                Open
              </button>
            </div>
          );
        })}
      </div>
    </article>
  );
}

/**
 * Layer C: Viewport Shell layered cleanly ON TOP of StreamStore + PureTurnItem.
 * - Preserves exact scroll position while tokens stream in (never auto-pins).
 * - Shows a floating "New output below" pill only when new content arrives below viewport.
 * - Backward-first Cmd+F search (newest match first).
 * - Explicit Stop button in composer (Escape never aborts streaming).
 */
export function SessionThreadView({
  store,
  triggerOptions,
  reviewDock,
  onSend,
  onStop,
  onOpenReview,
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
  onSend?: (payload: { text: string; tokens: readonly PromptToken[] }) => void;
  onStop?: () => void;
  onOpenReview?: (reviewId: string) => void;
  onWikiLink?: (target: string) => void;
  height?: number | string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});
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
  const prevSeq = useRef(store.seq);

  useEffect(() => {
    if (anchor.findOpen) findInputRef.current?.focus();
  }, [anchor.findOpen]);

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

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        dispatchAnchor({ type: "open-find" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Observe stream updates WITHOUT ever mutating scrollTop.
  useEffect(() => {
    if (store.seq === prevSeq.current) return;
    prevSeq.current = store.seq;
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
  }, [store.seq]);

  useEffect(() => {
    if (!anchor.findOpen || !activeMatchTurnId) return;
    turnRefs.current[activeMatchTurnId]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [anchor.findOpen, anchor.findQuery, anchor.activeMatchIndex, activeMatchTurnId]);

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    dispatchAnchor({ type: "jump-to-bottom", scrollTop: el.scrollHeight });
  };

  return (
    <div
      data-slot="session-thread-shell"
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        height,
        background: "var(--v2-canvas)",
      }}
    >
      {/* Backward-first Find bar (only shown when invoked via Cmd+F) */}
      {anchor.findOpen && (
        <div
          data-slot="thread-find-bar"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 14px",
            borderBottom: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
          }}
        >
          <V2Icon name="search" size={13} style={{ color: "var(--v2-faint)" }} />
          <input
            ref={findInputRef}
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
            style={{
              flex: 1,
              border: 0,
              background: "transparent",
              color: "var(--v2-text)",
              fontFamily: "var(--v2-font-ui)",
              fontSize: 12.5,
              outline: "none",
            }}
          />
          <span className="v2-mono" style={{ fontSize: 11, color: "var(--v2-faint)" }}>
            {matches.length === 0 ? "0" : `${anchor.activeMatchIndex + 1}/${matches.length}`}
          </span>
          <button
            type="button"
            className="v2-icon-btn"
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
          </button>
          <button
            type="button"
            className="v2-icon-btn"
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
          </button>
          <button
            type="button"
            className="v2-icon-btn"
            aria-label="Close find"
            onClick={() => dispatchAnchor({ type: "close-find" })}
          >
            <V2Icon name="x" size={13} />
          </button>
        </div>
      )}

      {/* Scrollable transcript */}
      <div
        ref={scrollRef}
        data-slot="thread-scroll-viewport"
        onScroll={(event) => {
          const el = event.currentTarget;
          dispatchAnchor({
            type: "user-scroll",
            metrics: {
              scrollTop: el.scrollTop,
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
            },
          });
        }}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "16px 20px 24px",
        }}
      >
        <div
          style={{
            maxWidth: 740,
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: 18,
          }}
        >
          {store.turns.map((turn) => (
            <div
              key={turn.id}
              ref={(node) => {
                turnRefs.current[turn.id] = node;
              }}
            >
              <PureTurnItem
                turn={turn}
                highlighted={anchor.findOpen && activeMatchTurnId === turn.id}
                onOpenReview={onOpenReview}
                onWikiLink={onWikiLink}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Floating Latest pill matching session-styles.ts */}
      {anchor.unseenBelow > 0 && (
        <div
          style={{
            position: "absolute",
            left: "50%",
            bottom: showReviewDock ? 176 : 112,
            transform: "translateX(-50%)",
            zIndex: 15,
          }}
        >
          <button
            type="button"
            className="v2-floating-pill"
            data-slot="jump-to-latest"
            onClick={jumpToBottom}
          >
            <V2Icon name="arrow-down" size={12} style={{ color: "var(--v2-muted)" }} />
            New output below
          </button>
        </div>
      )}

      {/* Composer dock (with 1:1 original Med review dock strip directly above composer) */}
      <div ref={composerDockRef} style={{ padding: "4px 20px 16px" }}>
        <div
          style={{
            maxWidth: 740,
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {showReviewDock && reviewDock && (
            <div style={{ display: "flex", flexDirection: "column", gap: 7, paddingInline: 4 }}>
              <div
                className="v2-mono"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  color: "var(--v2-muted)",
                }}
              >
                <span>{reviewDock.files} files</span>
                <span style={{ color: "var(--v2-green)" }}>+{reviewDock.added}</span>
                <span style={{ color: "var(--v2-red)" }}>−{reviewDock.removed}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button
                  type="button"
                  className="v2-btn v2-btn-primary v2-btn-pill"
                  style={{ height: 28, padding: "0 12px", fontSize: 12.5 }}
                  onClick={() => onOpenReview?.(reviewDock.reviewId)}
                >
                  <span>Review</span>
                  <span style={{ opacity: 0.65, fontSize: 11 }}>⌥↵</span>
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn-ghost"
                  style={{ height: 28, padding: "0 8px", fontSize: 12.5, color: "var(--v2-text)" }}
                  onClick={() => {
                    setDismissedReviewId(reviewDock.reviewId);
                    composerDockRef.current
                      ?.querySelector<HTMLInputElement>('[data-slot="token-input"] input')
                      ?.focus();
                  }}
                >
                  Reply
                </button>
                <button
                  type="button"
                  className="v2-icon-btn"
                  aria-label="Dismiss review prompt"
                  style={{ marginLeft: "auto", width: 24, height: 24 }}
                  onClick={() => setDismissedReviewId(reviewDock.reviewId)}
                >
                  <V2Icon name="x" size={12} />
                </button>
              </div>
            </div>
          )}
          <TokenInput
            state={composer}
            dispatch={dispatchComposer}
            options={triggerOptions}
            streaming={store.status === "streaming"}
            onSubmit={onSend}
            onStop={onStop}
          />
        </div>
      </div>
    </div>
  );
}
