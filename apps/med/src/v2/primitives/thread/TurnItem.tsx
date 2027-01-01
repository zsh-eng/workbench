import { Annotation, AnnotationContext } from "@/v2/primitives/Annotation";
import { QueueActions, type QueuedReply } from "@/v2/primitives/FollowUps";
import { Pictures } from "@/v2/primitives/PromptImages";
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useState } from "react";
import { splitInlineQuotes } from "@/v2/behaviors/reply-quote";
import { promptMarkdown } from "@/v2/behaviors/markdown";
import type { SessionTurn, TurnBlock } from "@/v2/behaviors/stream-store";
import {
  groupCommands,
  foldTurn,
  formatWorked,
  relativeTime,
  replyIndex,
} from "@/v2/behaviors/turn-work";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { Button, IconButton } from "@/v2/primitives/controls";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { ReviewCard } from "@/v2/primitives/thread/ReviewCard";
import { FoldRow, type WorkMatch, WorkRow } from "@/v2/primitives/thread/WorkRow";
import { V2Icon } from "@/v2/theme/icons";
import { threadReply } from "@/v2/theme/markers.stylex";
import { ease, radius, tokens } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

type MarkdownBlock = Extract<TurnBlock, { kind: "markdown" }>;

/** A turn's reply: the agent's last text. */
export const replyOf = (turn: SessionTurn) =>
  turn.blocks[replyIndex(turn)] as MarkdownBlock | undefined;

export interface TurnItemProps {
  turn: SessionTurn;
  /** The agent works on this turn: its steps show as they come, not folded. */
  live?: boolean;
  /** The thread's latest reply: its actions stay in view. */
  latest?: boolean;
  highlighted?: boolean;
  foldOpen?: boolean;
  findHit?: WorkMatch;
  /** The clock for the reply's age. Without it the turn shows `createdAt`. */
  now?: number;
  /** Opens or folds the turn's work; `row` is the fold's row, which keeps its place. */
  onToggleFold?: (turnId: string, row: HTMLElement) => void;
  onOpenReview?: (reviewId: string) => void;
  onWikiLink?: (target: string) => void;
  onQuoteTurn?: (turn: SessionTurn) => void;
  onForkTurn?: (turnId: string) => void;
  queued?: QueuedReply;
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
  findHit,
  foldOpen = false,
  now,
  onToggleFold,
  onOpenReview,
  onWikiLink,
  onQuoteTurn,
  onForkTurn,
  queued,
}: TurnItemProps) {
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
        {...stylex.props(styles.turn)}
      >
        <div {...stylex.props(styles.unit)}>
          <div {...stylex.props(styles.userRow, threadReply)}>
            {turn.annotations?.map((item, i) => (
              <Annotation key={i} item={item} index={i + 1} />
            ))}
            {(turn.blocks.length > 0 ||
              turn.images?.length ||
              turn.files?.length ||
              turn.videos?.length) && (
              <div
                data-quote-source=""
                {...stylex.props(
                  styles.userBubble,
                  styles.markable,
                  highlighted && styles.turnHighlighted,
                )}
              >
                {turn.images && <Pictures sent={turn.images} />}
                {turn.videos?.map((video, i) => (
                  <VideoPreview key={i} video={video} />
                ))}
                {turn.files?.map((name, i) => (
                  <FileLabel key={i} name={name} />
                ))}
                {turn.blocks.map((block) => {
                  if (block.kind !== "markdown") return null;
                  // What the user typed is plain text, with its line breaks and
                  // its `<tags>`, unless it holds Markdown.
                  if (block.text.includes("<quote>")) {
                    return (
                      <div key={block.id} {...stylex.props(styles.userText)}>
                        {splitInlineQuotes(block.text).map((part, index) =>
                          part.kind === "quote" ? (
                            <Annotation
                              key={index}
                              item={{ text: part.text }}
                              index={index + 1}
                              quote={part.preview}
                            />
                          ) : (
                            part.text
                          ),
                        )}
                      </div>
                    );
                  }
                  const markdown = promptMarkdown(block.text);
                  return markdown === undefined ? (
                    <div key={block.id} {...stylex.props(styles.userText)}>
                      {block.text}
                    </div>
                  ) : (
                    <MarkdownSurface
                      key={block.id}
                      size="thread"
                      kind="reply"
                      markdown={markdown}
                      onWikiLink={onWikiLink}
                    />
                  );
                })}
              </div>
            )}
            {onForkTurn && turn.forkId && (
              <div {...stylex.props(styles.turnActions)}>
                <Button
                  variant="ghost"
                  aria-label="Edit in new thread"
                  xstyle={styles.turnAction}
                  onClick={() => onForkTurn(turn.forkId!)}
                >
                  <V2Icon name="fork" size={13} />
                  <span {...stylex.props(styles.edit)}>Edit in new thread</span>
                </Button>
              </div>
            )}
            {turn.delivery && (
              <span
                role={turn.delivery.failed ? "alert" : undefined}
                {...stylex.props(styles.delivery, turn.delivery.failed && styles.deliveryFailed)}
              >
                {turn.delivery.text}
              </span>
            )}
            {queued && (queued.edit || queued.sendNow) && <QueueActions message={queued} />}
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
  const reply = replyOf(turn);

  return (
    <article
      data-slot="session-turn"
      data-role="assistant"
      data-highlighted={highlighted ? "true" : "false"}
      {...stylex.props(styles.turn, styles.markable, highlighted && styles.turnHighlighted)}
    >
      {folds && (
        <div {...stylex.props(styles.unit)}>
          <FoldRow
            label={formatWorked(
              turn.work?.durationMs ?? 0,
              // A turn without figures, as a fixture's, counts the calls that fold.
              turn.work?.toolCalls ?? folded.work.filter((block) => block.kind === "tool").length,
            )}
            open={foldOpen}
            onToggle={(row) => onToggleFold?.(turn.id, row)}
          />
        </div>
      )}

      {groupCommands(blocks).map((block) => {
        if (block.kind === "commands") {
          return (
            <div key={block.id} {...stylex.props(styles.unit)}>
              <WorkRow
                live={live}
                block={block.calls[0]!}
                calls={block.calls}
                find={
                  findHit && block.calls.some((call) => call.id === findHit.id)
                    ? findHit
                    : undefined
                }
              />
            </div>
          );
        }
        if (block.kind === "markdown") {
          const isReply = !live && block.id === reply?.id;
          return (
            <div
              key={block.id}
              data-turn-block-id={block.id}
              {...stylex.props(styles.unit, isReply && threadReply)}
            >
              <div
                data-quote-source={live && block.id === reply?.id ? "live" : ""}
                {...stylex.props(styles.reply)}
              >
                <AnnotationContext value={turn.annotations}>
                  <MarkdownSurface
                    size="thread"
                    kind="reply"
                    wideTables
                    streaming={live && block.id === reply?.id}
                    markdown={block.text}
                    onWikiLink={onWikiLink}
                  />
                </AnnotationContext>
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
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => onQuoteTurn(turn)}
                    >
                      <V2Icon name="reply" size={13} />
                    </IconButton>
                  )}
                  {onForkTurn && (turn.forkId === undefined || turn.forkId.length > 0) && (
                    <IconButton
                      aria-label="Fork from here"
                      title="Fork from here"
                      xstyle={styles.turnAction}
                      onClick={() => onForkTurn(turn.forkId ?? turn.id)}
                    >
                      <V2Icon name="fork" size={13} />
                    </IconButton>
                  )}
                  {turn.at !== undefined && now !== undefined ? (
                    <time
                      dateTime={new Date(turn.at).toISOString()}
                      {...tooltip(new Date(turn.at).toLocaleString())}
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
            <div key={block.id} data-turn-block-id={block.id} {...stylex.props(styles.unit)}>
              <WorkRow
                live={live}
                block={block}
                find={findHit?.id === block.id ? findHit : undefined}
              />
            </div>
          );
        }
        return (
          <div key={block.id} data-turn-block-id={block.id} {...stylex.props(styles.unit)}>
            <ReviewCard block={block} onOpenReview={onOpenReview} />
          </div>
        );
      })}
    </article>
  );
}

/**
 * A turn in the thread's window, in the wrapper that is measured. The ref
 * callback is stable, so the wrapper is registered once when it mounts and
 * once more, with null, when it leaves.
 */
export const TurnRow = memo(function TurnRow({
  register,
  ...item
}: TurnItemProps & { register: (turnId: string, node: HTMLDivElement | null) => void }) {
  const turnId = item.turn.id;
  const measure = useCallback(
    (node: HTMLDivElement) => {
      register(turnId, node);
      return () => register(turnId, null);
    },
    [register, turnId],
  );
  return (
    <div data-turn-measure-id={turnId} ref={measure}>
      <PureTurnItem {...item} />
    </div>
  );
});

const styles = stylex.create({
  turn: { minWidth: 0, borderRadius: radius.row },
  // Frame the prompt itself. Marking its full row would put a ring around
  // mostly empty space, particularly on a wide display.
  markable: {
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
  clip: {
    display: "block",
    width: 320,
    maxWidth: "100%",
    aspectRatio: "16 / 9",
    backgroundColor: "#101010",
    borderRadius: `calc(${radius.lg} - 10px)`,
    marginBlockStart: 1,
    marginBlockEnd: 5,
    objectFit: "contain",
  },
  file: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    color: tokens.muted,
    fontSize: 13,
    overflowWrap: "anywhere",
    paddingBlock: 3,
  },
  userBubble: {
    minWidth: 0,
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
  // A message without Markdown, at the size of the thread's prose.
  userText: {
    fontSize: 14.5,
    lineHeight: 1.6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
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

  // A reply's prose. Its margin and the actions' margin under it are one 4 pixel space.
  reply: { marginBlock: 4 },
  // The actions under a reply. They keep their room, so the thread does not
  // move; they show while the pointer or the focus is on the reply, always
  // for the latest reply, and always where there is no pointer.
  turnActions: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    height: { default: 24, "@media (pointer: coarse)": 40 },
    marginTop: 4,
    marginInline: { default: -6, "@media (pointer: coarse)": -10 },
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", threadReply)]: 1,
      [stylex.when.ancestor(":focus-within", threadReply)]: 1,
      "@media (hover: none)": 1,
    },
    transitionProperty: "opacity",
    transitionDuration: { default: "120ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
  },
  edit: { fontSize: 12, marginLeft: 5 },
  turnActionsShown: { opacity: 1 },
  turnAction: {
    width: "auto",
    minWidth: { default: 24, "@media (pointer: coarse)": 40 },
    height: { default: 24, "@media (pointer: coarse)": 40 },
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
});

function FileLabel({ name, failed = false }: { name: string; failed?: boolean }) {
  return (
    <div data-slot="attachment-name" {...stylex.props(styles.file)}>
      <V2Icon name="files" size={14} />
      <span dir="auto">
        {name}
        {failed ? " · Preview unavailable" : ""}
      </span>
    </div>
  );
}

function VideoPreview({ video }: { video: NonNullable<SessionTurn["videos"]>[number] }) {
  const { name, threadId } = video;
  const data = "data" in video ? video.data : undefined;
  const mime = "mime" in video ? video.mime : undefined;
  const path = "path" in video ? video.path : undefined;
  const [failed, setFailed] = useState<string>();
  const source = path ?? data;
  const attach = useCallback(
    (node: HTMLVideoElement | null) => {
      if (!node) return;
      let url: string | undefined;
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer.disconnect();
          if (path)
            node.src = `/api/sessions/${encodeURIComponent(threadId)}/video?${new URLSearchParams({ path })}`;
          else if (data && mime) {
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            url = URL.createObjectURL(new Blob([bytes], { type: mime }));
            node.src = url;
          }
        },
        { rootMargin: "160px" },
      );
      observer.observe(node);
      return () => {
        observer.disconnect();
        node.removeAttribute("src");
        node.load();
        if (url) URL.revokeObjectURL(url);
      };
    },
    [threadId, path, data, mime],
  );
  if (!source || failed === source) return <FileLabel name={name} failed />;
  return (
    // Uploaded clips have no separate caption track. Expose embedded tracks via native controls.
    // oxlint-disable-next-line jsx-a11y/media-has-caption
    <video
      {...stylex.props(styles.clip)}
      data-slot="attachment-video"
      ref={attach}
      playsInline
      controls
      preload="metadata"
      aria-label={name}
      onError={() => setFailed(source)}
    />
  );
}
