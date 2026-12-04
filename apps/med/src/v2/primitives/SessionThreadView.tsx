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
 * Renders markdown prose, collapsible tool calls, and live-attached review cards.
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
        padding: isUser ? "10px 14px" : "6px 4px",
        borderRadius: isUser ? "var(--v2-radius-md)" : 0,
        background: isUser ? "var(--v2-panel)" : "transparent",
        border: highlighted
          ? "1px solid var(--v2-accent)"
          : isUser
            ? "1px solid var(--v2-line)"
            : "1px solid transparent",
        boxShadow: highlighted ? "0 0 0 2px var(--v2-accent-soft)" : undefined,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          marginBottom: 6,
          fontSize: 11.5,
          color: "var(--v2-faint)",
        }}
      >
        <span style={{ fontWeight: 600, color: isUser ? "var(--v2-text)" : "var(--v2-muted)" }}>
          {isUser ? "You" : (turn.agentLabel ?? "Agent")}
        </span>
        <span>·</span>
        <span>{turn.createdAt}</span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {turn.blocks.map((block) => {
          if (block.kind === "markdown") {
            return <MarkdownSurface key={block.id} markdown={block.text} onWikiLink={onWikiLink} />;
          }
          if (block.kind === "tool") {
            const open = Boolean(expandedTools[block.id]);
            return (
              <div
                key={block.id}
                style={{
                  borderRadius: "var(--v2-radius-sm)",
                  border: "1px solid var(--v2-line)",
                  background: "var(--v2-panel)",
                  fontSize: 12,
                }}
              >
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
                    padding: "6px 10px",
                    border: 0,
                    background: "transparent",
                    color: "var(--v2-text)",
                    fontSize: 12,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <span
                    className={block.status === "running" ? "v2-pulse" : undefined}
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background:
                        block.status === "done"
                          ? "var(--v2-green)"
                          : block.status === "error"
                            ? "var(--v2-red)"
                            : "var(--v2-accent)",
                    }}
                  />
                  <span className="v2-mono" style={{ fontWeight: 600 }}>
                    {block.name}
                  </span>
                  <span style={{ color: "var(--v2-muted)", flex: 1 }}>{block.summary}</span>
                  <span style={{ color: "var(--v2-faint)", fontSize: 11 }}>
                    {open ? "Hide" : "Details"}
                  </span>
                </button>
                {open && block.detail && (
                  <pre
                    className="v2-mono"
                    style={{
                      margin: 0,
                      padding: "8px 10px",
                      borderTop: "1px solid var(--v2-line)",
                      fontSize: 11.5,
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
          return (
            <div
              key={block.id}
              data-slot="session-review-card"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 12px",
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-agent-border)",
                background: "var(--v2-agent-bg)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                  <V2Icon name="review" size={13} style={{ color: "var(--v2-agent-accent)" }} />
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{block.title}</span>
                  <span
                    className="v2-pill v2-mono"
                    style={{
                      background: "var(--v2-canvas)",
                      border: "1px solid var(--v2-agent-border)",
                      color: "var(--v2-agent-accent)",
                    }}
                  >
                    r{block.revision}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--v2-muted)" }}>{block.summary}</div>
                <div
                  className="v2-mono"
                  style={{
                    marginTop: 4,
                    fontSize: 11,
                    display: "flex",
                    gap: 10,
                    color: "var(--v2-faint)",
                  }}
                >
                  <span>{block.files} files</span>
                  <span style={{ color: "var(--v2-green)" }}>+{block.added}</span>
                  <span style={{ color: "var(--v2-red)" }}>−{block.removed}</span>
                  <span>{block.comments} comments</span>
                </div>
              </div>
              <button
                type="button"
                className="v2-btn v2-btn-primary"
                onClick={() => onOpenReview?.(block.reviewId)}
              >
                Open in panel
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
 * - Shows a quiet "Jump to latest" pill only when new content arrives below viewport.
 * - Backward-first Cmd+F search (newest match first).
 * - Explicit Stop button in composer (Escape never aborts streaming).
 */
export function SessionThreadView({
  store,
  triggerOptions,
  onSend,
  onStop,
  onOpenReview,
  onWikiLink,
  height = 520,
}: {
  store: StreamStoreState;
  triggerOptions: readonly TriggerOption[];
  onSend?: (payload: { text: string; tokens: readonly PromptToken[] }) => void;
  onStop?: () => void;
  onOpenReview?: (reviewId: string) => void;
  onWikiLink?: (target: string) => void;
  height?: number | string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [anchor, dispatchAnchor] = useReducer(
    scrollAnchorReducer,
    undefined,
    createScrollAnchorState,
  );

  useEffect(() => {
    if (anchor.findOpen) findInputRef.current?.focus();
  }, [anchor.findOpen]);
  const [composer, dispatchComposer] = useReducer(tokenInputReducer, undefined, () =>
    createTokenInputState(),
  );
  const prevSeq = useRef(store.seq);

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

  // Wire Cmd+F / Ctrl+F to open backward-first search inside the thread.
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

  // Scroll only when the reader opens Find, edits the query, or steps to another match —
  // never on streaming updates to the same match.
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
      {/* Top quiet utility bar: Find trigger + scroll invariant indicator */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "6px 12px",
          borderBottom: "1px solid var(--v2-line)",
          fontSize: 11.5,
          color: "var(--v2-muted)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className={store.status === "streaming" ? "v2-pulse" : undefined}
            style={{
              width: 7,
              height: 7,
              borderRadius: "50%",
              background: store.status === "streaming" ? "var(--v2-accent)" : "var(--v2-green)",
            }}
          />
          <span>
            {store.status === "streaming"
              ? "Streaming · scroll position preserved (never auto-pinned)"
              : `${store.turns.length} turns`}
          </span>
        </div>
        <button
          type="button"
          className="v2-btn v2-btn-ghost"
          style={{ height: 22, padding: "0 7px", fontSize: 11.5 }}
          onClick={() => dispatchAnchor({ type: anchor.findOpen ? "close-find" : "open-find" })}
        >
          <V2Icon name="search" size={12} />
          Find (bottom-up)
        </button>
      </div>

      {/* Backward-first Find bar */}
      {anchor.findOpen && (
        <div
          data-slot="thread-find"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 12px",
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
              if (event.key === "Enter") {
                dispatchAnchor({
                  type: "step-match",
                  direction: event.shiftKey ? "newer" : "older",
                  totalMatches: matches.length,
                });
              } else if (event.key === "Escape") {
                dispatchAnchor({ type: "close-find" });
              }
            }}
            placeholder="Search backwards from bottom…"
            aria-label="Search thread from bottom"
            style={{
              flex: 1,
              height: 24,
              border: 0,
              background: "transparent",
              color: "var(--v2-text)",
              fontSize: 12.5,
              outline: "none",
            }}
          />
          <span className="v2-mono" style={{ fontSize: 11, color: "var(--v2-faint)" }}>
            {matches.length ? `${anchor.activeMatchIndex + 1} / ${matches.length}` : "0 matches"}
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

      {/* Scrollable viewport — never forced down on stream appends */}
      <div
        ref={scrollRef}
        data-slot="thread-viewport"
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
          overflowAnchor: "auto",
          padding: "16px 20px 28px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        {store.turns.map((turn) => (
          <div
            key={turn.id}
            ref={(el) => {
              turnRefs.current[turn.id] = el;
            }}
          >
            <PureTurnItem
              turn={turn}
              highlighted={activeMatch?.turnId === turn.id}
              onOpenReview={onOpenReview}
              onWikiLink={onWikiLink}
            />
          </div>
        ))}
      </div>

      {/* Quiet "Jump to latest" pill when streaming content arrives below the reader */}
      {!anchor.atBottom && anchor.unseenBelow > 0 && (
        <div
          style={{
            position: "absolute",
            left: "50%",
            bottom: 108,
            transform: "translateX(-50%)",
            zIndex: 10,
          }}
        >
          <button
            type="button"
            className="v2-btn"
            onClick={jumpToBottom}
            style={{
              borderRadius: 999,
              boxShadow: "var(--v2-shadow-pop)",
              padding: "0 12px",
            }}
          >
            <V2Icon name="arrow-down" size={12} />
            New output below ({anchor.unseenBelow})
          </button>
        </div>
      )}

      {/* Composer */}
      <div style={{ padding: "8px 14px 12px", borderTop: "1px solid var(--v2-line)" }}>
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
  );
}
