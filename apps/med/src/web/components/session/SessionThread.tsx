import * as stylex from "@stylexjs/stylex";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";
import type { SentComment } from "../../../shared/agent-inbox";
import type { SentMessage } from "../../data/agent-inbox";
import type { PlanEntry } from "../../../shared/agent-session";
import { relativeTime, useMinuteClock } from "../../data/relative-time";
import type { SessionItem, SessionSnapshot } from "../../data/session-store";
import { renderBrief } from "../../markdown/brief-render";
import { tokens } from "../../theme.stylex";
import { useTheme } from "../../themes";
import { visibleElement } from "../../data/palette-focus";
import { findPattern } from "../../data/search-highlights";
import {
  applyDomHighlights,
  clearDomHighlights,
  scrollRangeIntoPane,
  useFindHighlightStyle,
} from "../../data/dom-find";
import { FindBar, NO_FIND_OPTIONS, type FindCount, type FindOptions } from "../FindBar";
import { findThreadMatches, type ThreadMatch } from "./thread-find";
import { stepThreadFindIndex } from "../../data/workspace-machine";
import { Icon } from "../Icon";
import { tooltip } from "../ToolButton";
import { LinkedText } from "../FileRefs";
import { Shimmer } from "../Shimmer";
import { column, floating, motion, rowStyles } from "./session-styles";
import { BackgroundDock } from "./BackgroundDock";
import { SidePanelCard, slim } from "./SessionSidePanel";
import { Elapsed, formatDuration } from "./Elapsed";
import { ScheduleFactsContext, useScheduleFacts } from "./ScheduleCard";
import { SessionMarkdown } from "./SessionMarkdown";
import { TurnRecap, type TurnRecapProps } from "./TurnRecap";
import type { SessionTurn } from "../../data/session-stream";
import { ImageThumbs } from "./ImageThumbs";
import { promptBlocks, type PromptBlock } from "./prompt-blocks";
import { closeOpenQuote, summarizeQuote, type ReplyQuote } from "./reply-quote";
import {
  chipClick,
  chipTitle,
  splitChips,
  withoutChips,
  ChipActionsContext,
  type PromptChip,
} from "./prompt-chips";
import { isSubagent, OpenAgentContext, RowOpen, ToolCall, useRowOpen } from "./ToolCall";
import {
  finalReplies,
  fold,
  itemsOf,
  lastTurn,
  units,
  type ToolItem,
  type Unit,
  type WorkUnit,
} from "./thread-model";
import {
  estimateUnit,
  foldedParts,
  folds,
  PROMPT_FOLD,
  PROMPT_LINES,
  readMetrics,
  resetHeights,
  roughUnit,
  type ThreadMetrics,
} from "./thread-heights";
import { atEnd, followEnd, HOLD_PLACE } from "./thread-follow";
import { partAt, partMove, type PartPlace } from "./thread-place";
import { PlacePill, type ThreadPlace } from "./PlacePill";
import { glideContent } from "./thread-glide";
import { whenIdle } from "../../data/idle";
import { closeOpenFence, hasPromptMarkdown, keepLineBreaks } from "../../markdown/user-markdown";
import "./prose-styles";
import "../chips.css";
import "./PromptMarkdown.css";

type AgentItem = Extract<SessionItem, { kind: "agent" }>;

/** What a reader can do with an agent's reply, from the panel that shows the session. */
export interface ReplyActions {
  /** The pin of this reply, when it is pinned to the review. */
  pinned?(itemId: string): string | undefined;
  pin?(item: AgentItem): Promise<void>;
  /** Show the pinned reply in the review's Notes. */
  showPin?(pinId: string): void;
  /** Fork from here: a new thread whose session starts from this one's
   * history up to the reply. This thread stays as it is. */
  fork?(item: AgentItem): Promise<void>;
  /** Cite a reply or highlighted passage directly into the composer. */
  quote?(quote: Omit<ReplyQuote, "id">): void;
  /** Agent display name for citations, e.g. "Claude". */
  speaker?: string;
}
export const ReplyActionsContext = createContext<ReplyActions | null>(null);
/** The reply that ends the thread's latest turn, whose actions stay in view. */
const LatestReplyContext = createContext<string | undefined>(undefined);

/** A subagent's own steps, inside the call that started it. */
function Thread({
  items,
  live,
  onOpenLink,
}: {
  items: SessionItem[];
  live: boolean;
  onOpenLink?(href: string): void;
}) {
  const list = units(items);
  const renderThread = useCallback(
    (nested: SessionItem[]) => <Thread items={nested} live={live} onOpenLink={onOpenLink} />,
    [live, onOpenLink],
  );
  return (
    <>
      {list.map((unit, index) => (
        <div key={unit.key} {...stylex.props(styles.nestedUnit, motion.enter)}>
          <UnitBody
            unit={unit}
            last={live && index === list.length - 1}
            final={false}
            renderThread={renderThread}
            onOpenLink={onOpenLink}
          />
        </div>
      ))}
    </>
  );
}

function UnitBody({
  unit,
  last,
  final,
  renderThread,
  onOpenLink,
  onWork,
  onHold,
}: {
  unit: Unit;
  last: boolean;
  final: boolean;
  renderThread(items: SessionItem[]): ReactNode;
  onOpenLink?(href: string): void;
  /** Opens or folds a turn's work. */
  onWork?(key: string): void;
  /** Keeps a unit's top in place while it grows, as a prompt that opens. */
  onHold?(key: string): void;
}) {
  return "work" in unit ? (
    <Work unit={unit} onToggle={onWork} />
  ) : "explore" in unit ? (
    <Explore groupKey={unit.key} items={unit.explore} renderThread={renderThread} />
  ) : (
    <Item
      item={unit.item}
      unitKey={unit.key}
      last={last}
      final={final}
      renderThread={renderThread}
      onOpenLink={onOpenLink}
      onHold={onHold}
    />
  );
}

/** A prompt's text in parts, kept for each item so that renders share them. */
const promptPartsOf = new WeakMap<object, PromptBlock[]>();
function promptParts(item: Extract<SessionItem, { kind: "user" }>) {
  let parts = promptPartsOf.get(item);
  if (!parts)
    promptPartsOf.set(
      item,
      (parts = item.content.flatMap((block) =>
        block.type === "text" ? promptBlocks(block.text) : [],
      )),
    );
  return parts;
}

/**
 * A prompt's text. A long one shows its first lines until the reader opens
 * it; the thread's height estimates fold it by the same rule
 * (thread-heights.ts). Opening keeps the prompt's top in place; folding keeps
 * the next message in place, so the button stays near the pointer.
 */
function PromptText({
  id,
  parts,
  images,
  onOpen,
  onOpenLink,
}: {
  id: string;
  parts: PromptBlock[];
  /** Thumbnails above the text, which put space before its first part. */
  images: boolean;
  onOpen?(): void;
  onOpenLink?(href: string): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useRowOpen(id, false);
  // More source lines than the fold shows make a prompt long without
  // measuring it, so a thread lays out its first view once. A folded one
  // renders only its first lines.
  const cut = useMemo(() => folds(parts), [parts]);
  const [measured, setMeasured] = useState(false);
  useLayoutEffect(() => {
    const node = body.current;
    // A cut prompt is already known to be long from its line count, so measuring
    // it with a ResizeObserver and getComputedStyle adds nothing.
    if (cut || !node) return;
    // The text's own height, which the fold does not change; a new width
    // can. It is read after layout, when the observer reports the size.
    const resize = new ResizeObserver(() =>
      setMeasured(
        node.scrollHeight > PROMPT_FOLD * Number.parseFloat(getComputedStyle(node).lineHeight),
      ),
    );
    resize.observe(node);
    return () => resize.disconnect();
  }, [cut]);
  // A cut prompt is long whatever it measures: folded, it renders only its
  // first lines, which can measure under the fold and would open it again.
  const long = cut || measured;
  const folded = long && !open;
  const shown = folded && cut ? foldedParts(parts) : parts;
  const chipActions = useContext(ChipActionsContext);
  return (
    <>
      {/* A chip is a button; a click on one opens what it names. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        onClick={(event) => {
          if (chipClick(event.target, chipActions, id)) event.stopPropagation();
        }}
        ref={body}
        {...stylex.props(styles.promptBody, folded && styles.promptFolded(`${PROMPT_LINES}lh`))}
      >
        {shown.map((part, at) =>
          part.quote ? (
            <blockquote
              key={at}
              {...stylex.props(
                styles.userText,
                styles.userQuote,
                (at > 0 || images) && styles.userNext,
              )}
            >
              <ChipText text={part.text} />
            </blockquote>
          ) : hasPromptMarkdown(withoutChips(part.text)) ? (
            <div
              key={at}
              data-prompt-prose=""
              {...stylex.props((at > 0 || images) && styles.userNext)}
            >
              <SessionMarkdown
                text={keepLineBreaks(
                  folded && cut ? closeOpenQuote(closeOpenFence(part.text)) : part.text,
                )}
                streaming={false}
                settled
                promptChips
                onOpenLink={onOpenLink}
              />
            </div>
          ) : (
            <p key={at} {...stylex.props(styles.userText, (at > 0 || images) && styles.userNext)}>
              <ChipText text={folded && cut ? closeOpenQuote(part.text) : part.text} />
            </p>
          ),
        )}
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            if (!open) onOpen?.();
            setOpen(!open);
          }}
          {...stylex.props(styles.promptToggle)}
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}

/** A quote or a thread in a prompt's text, as a chip (prompt-chips.ts). */
function ChipView({ chip }: { chip: PromptChip }) {
  const data =
    chip.kind === "quote"
      ? { "data-chip": "quote", "data-quote": chip.text }
      : { "data-chip": "thread", "data-thread": chip.id };
  return (
    <button type="button" className="med-chip" title={chipTitle(chip)} {...data}>
      <span className="med-chip-icon">
        <Icon name={chip.kind === "quote" ? "quote" : "sessions"} size={12} />
      </span>
      <span className="med-chip-label">{chip.label}</span>
    </button>
  );
}

/** Prompt text with its quotes and threads as chips, and its paths as file
 * references, in place. */
function ChipText({ text }: { text: string }) {
  const segments = splitChips(text);
  if (!segments.some((segment) => segment.kind === "chip")) return <LinkedText text={text} />;
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === "text" ? (
          <LinkedText key={index} text={segment.text} />
        ) : (
          <ChipView key={index} chip={segment.chip} />
        ),
      )}
    </>
  );
}

const Item = memo(function Item({
  item,
  unitKey,
  last,
  final,
  renderThread,
  onOpenLink,
  onHold,
}: {
  item: SessionItem;
  unitKey?: string;
  last: boolean;
  /** The reply that ends a turn, which has Copy and Pin to review. */
  final: boolean;
  renderThread(items: SessionItem[]): ReactNode;
  onOpenLink?(href: string): void;
  onHold?(key: string): void;
}) {
  switch (item.kind) {
    case "user": {
      const images = item.content.filter((block) => block.type === "image");
      return (
        <div {...stylex.props(styles.userRow)}>
          {item.queued && !item.sent && <span {...stylex.props(styles.queued)}>Queued</span>}
          <div {...stylex.props(styles.user)}>
            <CopyPrompt item={item} />
            {images.length > 0 && <ImageThumbs images={images} />}
            <PromptText
              id={item.id}
              parts={promptParts(item)}
              images={images.length > 0}
              onOpen={unitKey ? () => onHold?.(unitKey) : undefined}
              onOpenLink={onOpenLink}
            />
            {item.sent?.comments?.map((comment, index) => (
              <Comment key={index} comment={comment} />
            ))}
          </div>
          {item.sent && <Delivery message={item.sent} />}
        </div>
      );
    }
    case "agent":
      return (
        <>
          <SessionMarkdown
            text={item.text}
            streaming={last}
            settled={item.settled}
            onOpenLink={onOpenLink}
            at={item.at}
          />
          <ReplyBar item={item} final={final && !last} />
        </>
      );
    case "thought":
      return <Thought item={item} />;
    case "tool":
      return <ToolCall item={item} renderThread={renderThread} />;
    case "notice":
      // A prompt that a schedule enqueued starts its turn, as a typed one does.
      if (item.scheduled)
        return (
          <div data-scheduled-run="" {...stylex.props(styles.notice, styles.scheduledRun)}>
            <Icon name="clock" size={13} />
            <span {...stylex.props(styles.runTitle)}>{item.title}</span>
            {item.description && (
              <span
                title={item.description}
                {...stylex.props(styles.noticeDetail, styles.runPrompt)}
              >
                {item.description}
              </span>
            )}
          </div>
        );
      return (
        <div
          role={item.severity === "error" ? "alert" : undefined}
          {...stylex.props(styles.notice, item.severity === "error" && styles.noticeError)}
        >
          <Icon name="alert" size={13} />
          <span>{item.title}</span>
          {item.description && (
            <span {...stylex.props(styles.noticeDetail)}>{item.description}</span>
          )}
        </div>
      );
    case "compaction":
      return <Compaction id={item.id} summary={item.summary} failed={item.failed} />;
  }
});

/** Copies text, and says so on its button for a moment. */
function useCopy() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => {},
    );
  return [copied, copy] as const;
}

/** A request's first line, as the place pill names it. */
const firstLine = (text: string) =>
  text
    .split("\n")
    .find((line) => line.trim())
    ?.trim()
    .slice(0, 160) || "Message";

/** A prompt's text as the user wrote it, for Copy. */
const promptText = (item: Extract<SessionItem, { kind: "user" }>) =>
  item.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n\n");

/** Copy beside a prompt, while the pointer or the focus is on its message. */
function CopyPrompt({ item }: { item: Extract<SessionItem, { kind: "user" }> }) {
  const [copied, copy] = useCopy();
  const text = promptText(item);
  if (!text.trim()) return null;
  return (
    <span data-message-actions="" {...stylex.props(styles.promptActions)}>
      <button
        type="button"
        aria-label={copied ? "Copied" : "Copy prompt"}
        data-copied={copied ? "" : undefined}
        {...tooltip(copied ? "Copied" : "Copy prompt")}
        onClick={() => copy(text)}
        {...stylex.props(styles.replyAction)}
      >
        <Icon name={copied ? "check" : "copy"} size={13} />
      </button>
    </span>
  );
}

/**
 * The actions under the reply that ends a turn, as Claude Desktop has them:
 * Copy, Fork from here, Pin to review, and when the reply came. They show
 * while the pointer or the focus is on the reply; the latest reply's stay. A
 * pinned reply keeps a Pinned mark wherever it is, which shows it in the
 * Notes.
 */
function ReplyBar({ item, final }: { item: AgentItem; final: boolean }) {
  const actions = useContext(ReplyActionsContext);
  const latest = useContext(LatestReplyContext) === item.id;
  const [copied, copy] = useCopy();
  const [pinning, setPinning] = useState(false);
  const [forking, setForking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const now = useMinuteClock(final);
  const pinId = actions?.pinned?.(item.id);
  if (!final && pinId === undefined) return null;
  const fork = final ? actions?.fork : undefined;
  return (
    <div
      data-message-actions=""
      data-shown={latest || pinId !== undefined || forking || failed ? "" : undefined}
      {...stylex.props(styles.replyBar)}
    >
      {final && (
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy reply"}
          data-copied={copied ? "" : undefined}
          {...tooltip(copied ? "Copied" : "Copy reply")}
          onClick={() => copy(item.text)}
          {...stylex.props(styles.replyAction)}
        >
          <Icon name={copied ? "check" : "copy"} size={13} />
        </button>
      )}
      {final && actions?.quote && (
        <button
          type="button"
          aria-label="Quote reply"
          {...tooltip("Quote reply", undefined, undefined, "Cite this reply in the message box")}
          onClick={() =>
            actions.quote!({
              sourceId: item.id,
              speaker: actions.speaker ?? "Assistant",
              text: summarizeQuote(item.text),
            })
          }
          {...stylex.props(styles.replyAction)}
        >
          <Icon name="quote" size={13} />
        </button>
      )}
      {fork && (
        <button
          type="button"
          aria-label="Fork from here"
          disabled={forking}
          {...tooltip(
            forking ? "Forking…" : "Fork from here",
            undefined,
            undefined,
            "Starts a new session from\nthis point. This one stays as it is.",
          )}
          onClick={() => {
            setForking(true);
            setFailed(null);
            fork(item)
              .catch((reason: unknown) =>
                setFailed(reason instanceof Error ? reason.message : "Med did not fork it."),
              )
              .finally(() => setForking(false));
          }}
          {...stylex.props(styles.replyAction)}
        >
          <Icon name="fork" size={13} />
        </button>
      )}
      {actions?.showPin &&
        (pinId !== undefined ? (
          <button
            type="button"
            {...tooltip("Show in Notes")}
            onClick={() => actions.showPin!(pinId)}
            {...stylex.props(styles.replyAction, styles.replyPinned)}
          >
            <Icon name="pin" size={13} />
            Pinned
          </button>
        ) : (
          actions.pin && (
            <button
              type="button"
              disabled={pinning}
              {...tooltip("Keep this reply in the review's Notes")}
              onClick={() => {
                setPinning(true);
                void actions.pin!(item).finally(() => setPinning(false));
              }}
              {...stylex.props(styles.replyAction)}
            >
              <Icon name="pin" size={13} />
              Pin to review
            </button>
          )
        ))}
      {final && (
        <time
          dateTime={new Date(item.at).toISOString()}
          {...tooltip(new Date(item.at).toLocaleString())}
          {...stylex.props(styles.replyTime)}
        >
          {relativeTime(item.at, Math.max(now, item.at))}
        </time>
      )}
      {failed && (
        <span role="alert" {...stylex.props(styles.replyFailed)}>
          {failed}
        </span>
      )}
    </div>
  );
}

/** A comment sent from Med, under the place it is about. */
function Comment({ comment }: { comment: SentComment }) {
  const lines = comment.line
    ? `:${comment.line}${comment.endLine && comment.endLine !== comment.line ? `–${comment.endLine}` : ""}`
    : "";
  const answer = comment.inReplyTo;
  return (
    <div {...stylex.props(styles.comment)}>
      <span title={`${comment.path}${lines}`} {...stylex.props(styles.commentPlace)}>
        {comment.quote ? `“${comment.quote}”` : `${comment.path.split("/").at(-1)}${lines}`}
        {answer && ` · reply to ${answer.author}`}
      </span>
      {/* A reply quotes the answer it replies to, as a chat quotes a message. */}
      {answer && (
        <p
          title={answer.text}
          {...stylex.props(styles.userText, styles.userQuote, styles.commentAnswer)}
        >
          {answer.text}
        </p>
      )}
      <p {...stylex.props(styles.userText)}>{comment.text}</p>
    </div>
  );
}

const AGENT_NAMES = { claude: "Claude", codex: "Codex", pi: "Pi", acp: "the agent" } as const;

/**
 * Where a message sent from Med is, while that matters: on its way, waiting
 * for the agent, or for the session that a terminal or another app has open
 * to close, queued, or not sent. A message that the agent took says nothing
 * more; the thread goes on below it.
 */
function Delivery({ message }: { message: SentMessage }) {
  const agent = AGENT_NAMES[message.agent];
  const extra = message.attachmentCount;
  const parts = [
    ...(extra ? [`${extra} ${extra === 1 ? "attachment" : "attachments"}`] : []),
    ...(message.delivery === "sending"
      ? ["Sending…"]
      : message.delivery === "pending"
        ? [
            message.queued
              ? // Queue, or an agent that takes messages only between turns.
                message.afterTurn || (message.agent !== "claude" && message.agent !== "codex")
                ? `Queued until ${agent}'s turn ends`
                : `Queued for ${agent}'s next step`
              : `Waiting for ${agent} to take it`,
          ]
        : message.delivery === "queued"
          ? [`Queued for ${agent}`]
          : message.delivery === "failed"
            ? [`Not sent: ${message.error ?? "an error occurred"}`]
            : []),
  ];
  if (!parts.length) return null;
  const failed = message.delivery === "failed";
  return (
    <span
      role={failed ? "alert" : undefined}
      {...stylex.props(styles.delivery, failed && styles.deliveryFailed)}
    >
      {(message.delivery === "pending" || message.delivery === "sending") && (
        <span
          {...stylex.props(styles.pendingDot, message.delivery === "sending" && styles.sendingDot)}
        />
      )}
      <span>{parts.join(" · ")}</span>
      {failed && message.retry && (
        <button type="button" onClick={message.retry} {...stylex.props(styles.deliveryAction)}>
          Retry
        </button>
      )}
      {failed && message.discard && (
        <button type="button" onClick={message.discard} {...stylex.props(styles.deliveryAction)}>
          Discard
        </button>
      )}
      {message.sendNow && (
        <button
          type="button"
          {...tooltip(`${agent} takes it at its next step, in the turn that runs`)}
          onClick={message.sendNow}
          {...stylex.props(styles.deliveryAction)}
        >
          Send now
        </button>
      )}
      {message.edit && (
        <button type="button" onClick={message.edit} {...stylex.props(styles.deliveryAction)}>
          Edit
        </button>
      )}
      {message.remove && (
        <button type="button" onClick={message.remove} {...stylex.props(styles.deliveryAction)}>
          Remove
        </button>
      )}
    </span>
  );
}

function Thought({ item }: { item: Extract<SessionItem, { kind: "thought" }> }) {
  const [open, setOpen] = useRowOpen(item.id, false);
  const text = item.text.trim();
  const took = item.durationMs === undefined ? undefined : formatDuration(item.durationMs);
  return (
    <div>
      <button
        type="button"
        disabled={!text}
        aria-expanded={text ? open : undefined}
        onClick={() => setOpen(!open)}
        {...stylex.props(rowStyles.row, styles.thought)}
      >
        <span {...stylex.props(rowStyles.icon)}>
          <Icon name="brief" size={14} />
        </span>
        {took ? `Thought for ${took}` : "Thought"}
        {text && (
          <span {...stylex.props(styles.chevron, open && styles.chevronOpen)}>
            <Icon name="chevron" size={12} />
          </span>
        )}
      </button>
      {open && <p {...stylex.props(styles.thoughtText)}>{text}</p>}
    </div>
  );
}

function Explore({
  groupKey,
  items,
  renderThread,
}: {
  groupKey: string;
  items: ToolItem[];
  renderThread(items: SessionItem[]): ReactNode;
}) {
  const [open, setOpen] = useRowOpen(groupKey, false);
  const running = items.some(
    (item) => item.call.status === "pending" || item.call.status === "in_progress",
  );
  const failed = items.filter((item) => item.call.status === "failed").length;
  const reads = items.filter((item) => item.call.kind === "read").length;
  const searches = items.length - reads;
  const parts = [
    reads && `${reads} ${reads === 1 ? "file" : "files"}`,
    searches && `${searches} ${searches === 1 ? "search" : "searches"}`,
  ].filter(Boolean);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        {...stylex.props(rowStyles.row, styles.groupHead)}
      >
        <span {...stylex.props(rowStyles.icon)}>
          <Icon name="search" size={14} />
        </span>
        <Shimmer on={running}>
          <span {...stylex.props(styles.verb)}>{running ? "Exploring" : "Explored"} </span>
          {parts.join(", ")}
        </Shimmer>
        {failed > 0 && <span {...stylex.props(styles.groupFailed)}>{failed} failed</span>}
        <span {...stylex.props(styles.chevron, open && styles.chevronOpen)}>
          <Icon name="chevron" size={12} />
        </span>
      </button>
      {open && (
        <div {...stylex.props(styles.group)}>
          {items.map((item) => (
            <ToolCall key={item.id} item={item} renderThread={renderThread} />
          ))}
        </div>
      )}
    </div>
  );
}

/** "Worked for 1m 05s · 3 tool calls"; a turn under a second shows no time. */
function worked(milliseconds: number, toolCalls: number) {
  const took = formatDuration(milliseconds);
  const calls = toolCalls > 0 ? ` · ${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}` : "";
  return `${took ? `Worked for ${took}` : "Worked"}${calls}`;
}

/** A finished turn's work in one row; it opens to show the work below it. */
function Work({ unit, onToggle }: { unit: WorkUnit; onToggle?(key: string): void }) {
  return (
    <button
      type="button"
      aria-expanded={unit.open}
      onClick={() => onToggle?.(unit.key)}
      {...stylex.props(rowStyles.row, styles.groupHead, styles.work)}
    >
      <span>{worked(unit.durationMs, unit.toolCalls)}</span>
      <span {...stylex.props(styles.chevron, unit.open && styles.chevronOpen)}>
        <Icon name="chevron" size={12} />
      </span>
      <span {...stylex.props(styles.rule)} />
    </button>
  );
}

function Compaction({ id, summary, failed }: { id: string; summary?: string; failed?: boolean }) {
  const [open, setOpen] = useRowOpen(id, false);
  return (
    <div>
      <button
        type="button"
        disabled={!summary}
        aria-expanded={summary ? open : undefined}
        onClick={() => setOpen(!open)}
        {...stylex.props(styles.compaction)}
      >
        <span {...stylex.props(styles.rule)} />
        {failed ? "Compaction failed" : "Context compacted"}
        <span {...stylex.props(styles.rule)} />
      </button>
      {open && summary && <p {...stylex.props(styles.thoughtText)}>{summary}</p>}
    </div>
  );
}

const PLAN_MARKS: Record<PlanEntry["status"], string> = {
  pending: "○",
  in_progress: "◐",
  completed: "●",
};

/** The agent's task list, docked under the thread as in Claude Desktop. */
export function PlanDock({ entries }: { entries: PlanEntry[] }) {
  const [open, setOpen] = useState(true);
  const done = entries.filter((entry) => entry.status === "completed").length;
  const current = entries.find((entry) => entry.status === "in_progress");
  return (
    <section aria-label="Tasks" {...stylex.props(styles.plan, column.bar)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        {...stylex.props(rowStyles.row, styles.planHead)}
      >
        <span {...stylex.props(rowStyles.icon)}>
          <Icon name="tasks" size={14} />
        </span>
        <span {...stylex.props(styles.verb)}>Tasks</span>
        <span {...stylex.props(styles.planCount)}>
          {done} of {entries.length}
        </span>
        {!open && current && <span {...stylex.props(styles.planCurrent)}>{current.content}</span>}
        <span {...stylex.props(styles.grow)} />
        <span {...stylex.props(styles.chevron, open ? styles.chevronOpen : styles.chevronUp)}>
          <Icon name="chevron" size={12} />
        </span>
      </button>
      {open && (
        <ol {...stylex.props(styles.planList)}>
          {entries.map((entry, index) => (
            <li
              key={index}
              data-status={entry.status}
              {...stylex.props(
                styles.planEntry,
                entry.status === "completed" && styles.planDone,
                entry.status === "in_progress" && styles.planActive,
              )}
            >
              <span aria-hidden="true" {...stylex.props(styles.planMark)}>
                {PLAN_MARKS[entry.status]}
              </span>
              <Shimmer on={entry.status === "in_progress"}>{entry.content}</Shimmer>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Space that renders above and below the view. The rendered range moves
 * when less than LEAD stays rendered past an edge, in a task after the frame,
 * so that a fling keeps its frames. With less than MARGIN, the view could reach
 * empty space first, so the range moves at once, in the scroll event. */
const OVERSCAN = 1200;
const LEAD = 800;
const MARGIN = 400;
/** The newest units render before the thread has a size, as in a hidden pane. */
const UNSIZED = 24;
/** A thread opens with the newest units that fill this many window heights,
 * at quick heights: it is at its end, so nothing above needs an exact one.
 * Once it shows, idle time measures text and renders the units around the
 * view, as when the reader scrolls. */
const FIRST_SCREENS = 1.25;
/** The last metrics for each theme, so a thread opens with them before its
 * probe lays out. */
const knownMetrics = new Map<string, ThreadMetrics>();
/** Replies past each end of the rendered range render their Markdown ahead. */
const AHEAD = 8;
/** The view loads the page before the first update within this many screens of it. */
const EARLIER_SCREENS = 2;
/** How long after a new width the thread's end moves at once, not in a glide. */
const REWRAP_MS = 250;

/** The unit at height `y` of the list: the last one that starts at or above it. */
function indexAt(offsets: Float64Array, y: number) {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle]! <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** Prompts and replies, which [ and ] step through. */
const isMessage = (
  unit: Unit,
): unit is { key: string; item: Extract<SessionItem, { kind: "user" | "agent" }> } =>
  "item" in unit && (unit.item.kind === "user" || unit.item.kind === "agent");
/** A prompt that the agent took, which { and } go to. */
const isPrompt = (unit: Unit) => isMessage(unit) && unit.item.kind === "user" && !unit.item.queued;
/** The item, or a call in a subagent's thread under it. */
const holds = (item: SessionItem, id: string): boolean =>
  item.id === id || (item.kind === "tool" && item.items.some((inner) => holds(inner, id)));
/** Space above a unit that the reader asked for. */
const GO_GAP = 16;

/** The item that a measured height belongs to: a group grows with its last call. */
// A work row's own source, apart from that of its last unit, which can render too.
const workSources = new WeakMap<object, object>();
const sourceOf = (unit: Unit): object => {
  if ("item" in unit) return unit.item;
  if ("explore" in unit) return unit.explore.at(-1)!;
  const last = sourceOf(unit.work.at(-1)!);
  let source = workSources.get(last);
  if (!source) workSources.set(last, (source = {}));
  return source;
};

interface Range {
  start: number;
  end: number;
  /** The first unit when the range was set, so that an earlier page moves it. */
  first?: string;
  /** The range ends with the newest unit, and takes new ones. */
  tail: boolean;
}

/**
 * A session as a thread: the user's messages, the agent's replies and
 * thoughts, and its tool calls. The view stays at the newest item while the
 * reader is at the bottom; scrolling up stops it, and "Latest" returns.
 *
 * Only the units near the view render. Each other unit takes its height from
 * when it last rendered, or from an estimate (thread-heights.ts), and spacers
 * above and below hold that space. The first unit in view keeps its place
 * when heights above it change.
 */
/** The calls that started subagents, in thread order; a subagent's own follow it. */
function subagentsOf(items: SessionItem[], found: ToolItem[] = []) {
  for (const item of items) {
    if (item.kind !== "tool") continue;
    if (isSubagent(item.call) || item.items.length > 0) found.push(item);
    subagentsOf(item.items, found);
  }
  return found;
}

/**
 * The session and its subagents as tabs above the thread, so the reader can
 * switch between their threads as in Claude Code. Each subagent's tab shows
 * whether it still works. Arrow keys, Home, and End move between tabs; Escape
 * goes back to the session. With `card`, the tabs are a list in a card of the
 * session's side panel, where a row has room for the subagent's whole state:
 * a row of tabs over the thread met the panel's first card.
 */
function AgentTabs({
  agents,
  open,
  onOpen,
  card = false,
}: {
  agents: ToolItem[];
  open: string | null;
  onOpen(id: string | null): void;
  card?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const ids = [null, ...agents.map((agent) => agent.id)];
  const at = Math.max(0, ids.indexOf(open));
  useLayoutEffect(() => {
    list.current
      ?.querySelectorAll<HTMLElement>('[role="tab"]')
      [at]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [at]);
  const [forward, back] = card ? ["ArrowDown", "ArrowUp"] : ["ArrowRight", "ArrowLeft"];
  const keydown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open !== null) {
      event.preventDefault();
      event.stopPropagation();
      onOpen(null);
      return;
    }
    const next =
      event.key === forward
        ? Math.min(ids.length - 1, at + 1)
        : event.key === back
          ? Math.max(0, at - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? ids.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    flushSync(() => onOpen(ids[next]!));
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  const working = agents.filter(
    (agent) => agent.call.status === "pending" || agent.call.status === "in_progress",
  ).length;
  const tabs = (
    <div
      ref={list}
      role="tablist"
      aria-label="Session and subagents"
      aria-orientation={card ? "vertical" : "horizontal"}
      // The tabs take focus; the list only hears their keys.
      tabIndex={-1}
      onKeyDown={keydown}
      {...stylex.props(card ? styles.tabRows : styles.tabs)}
    >
      <button
        type="button"
        role="tab"
        aria-selected={open === null}
        tabIndex={open === null ? 0 : -1}
        onClick={() => onOpen(null)}
        {...stylex.props(styles.tab, card && styles.tabRow, open === null && styles.tabOpen)}
      >
        {card && (
          <span aria-hidden="true" {...stylex.props(styles.tabMark)}>
            <Icon name="sessions" size={12} />
          </span>
        )}
        Main
      </button>
      {agents.map((agent) => {
        const live = agent.call.status === "pending" || agent.call.status === "in_progress";
        const failed = agent.call.status === "failed";
        const state = failed ? "Failed" : live ? "Working" : "Done";
        return (
          <button
            key={agent.id}
            type="button"
            role="tab"
            aria-selected={open === agent.id}
            tabIndex={open === agent.id ? 0 : -1}
            {...tooltip(`${agent.call.title} · ${state}`)}
            onClick={() => onOpen(agent.id)}
            {...stylex.props(
              styles.tab,
              card && styles.tabRow,
              open === agent.id && styles.tabOpen,
            )}
          >
            <span
              aria-hidden="true"
              {...stylex.props(styles.tabMark, failed && styles.agentFailed)}
            >
              {live ? <span {...stylex.props(motion.spinner)} /> : <Icon name="agent" size={12} />}
            </span>
            <span {...stylex.props(styles.tabLabel)}>{agent.call.title}</span>
            {card && (
              <span
                aria-hidden="true"
                {...stylex.props(styles.tabState, failed && styles.agentFailed)}
              >
                {state}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
  return card ? (
    // Folded at first, with how many; open, the list.
    <SidePanelCard
      label="Subagents"
      folded
      figure={[
        `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`,
        working ? `${working} working` : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      details={tabs}
    />
  ) : (
    tabs
  );
}

/**
 * A subagent's whole thread over the session's, as Claude Code opens one.
 * Escape, or the Main tab, returns to the session where the reader left it.
 * It follows the end of the thread while the reader is there.
 */
function AgentView({
  agent,
  now,
  onClose,
  onOpenLink,
  room = 0,
}: {
  agent: ToolItem;
  /** A fixed clock, for stills; without it a working subagent's time runs. */
  now?: number;
  onClose(): void;
  onOpenLink?(href: string): void;
  /** The height of the message box over the view's foot, which its end clears. */
  room?: number;
}) {
  const view = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const prevAgentId = useRef(agent.id);
  const positionedAgent = useRef<string | null>(null);
  const savedTop = useRef(0);
  const initialAgentSig = useRef<string | null>(null);
  const live = agent.call.status === "pending" || agent.call.status === "in_progress";
  const agentSig = useMemo(() => {
    const tail = agent.items.at(-1);
    if (!tail) return "";
    if (tail.kind === "agent" || tail.kind === "thought")
      return `${agent.items.length}:${tail.id}:${tail.text.length}`;
    if (tail.kind === "tool") {
      const outLen = tail.call.content.reduce(
        (sum, part) =>
          sum +
          (part.type === "content" && part.content.type === "text" ? part.content.text.length : 0),
        0,
      );
      return `${agent.items.length}:${tail.id}:${tail.call.status}:${outLen}:${tail.items.length}`;
    }
    return `${agent.items.length}:${tail.id}`;
  }, [agent.items]);
  useLayoutEffect(() => {
    if (prevAgentId.current !== agent.id) {
      prevAgentId.current = agent.id;
      initialAgentSig.current = agentSig || null;
      stuck.current = true;
      return;
    }
    if (!agentSig) return;
    if (initialAgentSig.current === null) initialAgentSig.current = agentSig;
    else if (initialAgentSig.current !== agentSig && stuck.current) stuck.current = false;
  }, [agent.id, agentSig]);
  // Whether the subagent works, for its view's glide.
  const working = useRef(live);
  useLayoutEffect(() => {
    working.current = live;
  });
  const list = useMemo(() => units(agent.items), [agent.items]);
  const renderThread = useCallback(
    (nested: SessionItem[]) => <Thread items={nested} live={live} onOpenLink={onOpenLink} />,
    [live, onOpenLink],
  );
  // The thread takes focus, unless the reader moves between the tabs.
  useEffect(() => {
    if (!document.activeElement?.closest('[role="tablist"]'))
      scroller.current?.focus({ preventScroll: true });
  }, [agent.id]);
  useEffect(() => {
    const node = view.current;
    if (!node) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    node.addEventListener("keydown", keydown);
    return () => node.removeEventListener("keydown", keydown);
  }, [onClose]);
  useLayoutEffect(() => {
    const node = scroller.current;
    const inner = content.current;
    if (!node || !inner) return;
    // Scroll to the end only the first time this subagent opens; hiding and
    // re-showing via <Activity> restores the reader's saved scroll position.
    if (positionedAgent.current !== agent.id) {
      positionedAgent.current = agent.id;
      node.scrollTop = node.scrollHeight;
      savedTop.current = node.scrollTop;
    } else {
      node.scrollTop = savedTop.current;
    }
    // Start at the end once on open (letting initial Markdown finish laying out),
    // then keep the reader's scroll position without pinning on new chunks.
    const glide = glideContent(inner, OVERSCAN);
    let height = Number.NaN;
    const letGo = () => {
      if (stuck.current) return;
      const rest = glide.settle();
      if (!rest) return;
      node.scrollTop -= rest;
      reader.wrote();
    };
    const reader = followEnd(node, stuck, letGo, false);
    const onScroll = () => {
      if (!node.clientHeight) return;
      reader.check();
      letGo();
      savedTop.current = node.scrollTop;
    };
    const observer = new ResizeObserver(() => {
      if (!node.clientHeight) return;
      reader.check();
      if (stuck.current) {
        const from = node.scrollTop;
        node.scrollTop = node.scrollHeight;
        if (working.current && node.clientHeight === height) glide.moved(node.scrollTop - from);
      }
      height = node.clientHeight;
      savedTop.current = node.scrollTop;
      reader.wrote();
    });
    observer.observe(inner);
    observer.observe(node);
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      glide.stop();
      observer.disconnect();
      node.removeEventListener("scroll", onScroll);
      reader.dispose();
    };
  }, [agent.id]);
  return (
    <section ref={view} aria-label="Subagent" {...stylex.props(styles.agentView)}>
      <div {...stylex.props(styles.agentBar)}>
        <button
          type="button"
          aria-label="Back to main thread"
          {...tooltip("Back to main thread", "Escape")}
          onClick={onClose}
          {...stylex.props(styles.agentBack)}
        >
          <Icon name="arrowLeft" size={13} />
          <span>Main</span>
        </button>
        <span aria-hidden="true" {...stylex.props(styles.agentSep)}>
          /
        </span>
        <span {...stylex.props(styles.agentMark)}>
          <Icon name="agent" size={13} />
        </span>
        <span {...stylex.props(styles.agentTitle)} title={agent.call.title}>
          {agent.call.title}
        </span>
        <span
          {...stylex.props(
            styles.agentState,
            live && styles.agentWorking,
            agent.call.status === "failed" && styles.agentFailed,
          )}
        >
          {agent.call.status === "failed" ? "Failed" : live ? "Working" : "Done"}
          <Elapsed from={agent.at} now={live ? now : (agent.endedAt ?? agent.at)} prefix=" · " />
        </span>
      </div>
      <div
        ref={scroller}
        data-keeps-place=""
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        {...slim(stylex.props(styles.scroller))}
      >
        <div {...stylex.props(styles.track)}>
          <div
            ref={content}
            role="log"
            aria-label={agent.call.title}
            {...stylex.props(styles.content, column.thread)}
          >
            {list.map((unit, at) => (
              <div key={unit.key} {...stylex.props(styles.unit)}>
                <UnitBody
                  unit={unit}
                  last={live && at === list.length - 1}
                  final={false}
                  renderThread={renderThread}
                  onOpenLink={onOpenLink}
                />
              </div>
            ))}
            {list.length === 0 && (
              <p {...stylex.props(styles.agentEmpty)}>
                {live ? "The subagent is starting." : "The subagent left no steps."}
              </p>
            )}
            {room > 0 && <div aria-hidden="true" style={{ height: room }} />}
          </div>
        </div>
      </div>
    </section>
  );
}

export function SessionThread({
  snapshot,
  now,
  before,
  earlier,
  reveal,
  openAgent,
  loading = false,
  showWork = false,
  recap,
  endMark,
  onOpenLink,
  onFindReady,
  backgroundIn,
  agentsIn,
  footer,
  turns,
  onTurn,
}: {
  /** The session's prompts from its index (SessionPanel), so { also reaches
   * those on pages that have not loaded. */
  turns?: readonly SessionTurn[];
  /** Loads the pages back to a prompt from the index, then shows it. */
  onTurn?(turn: SessionTurn): void;
  /** The side panel's place for the Background dock; without it, the dock
   * shows under the thread. */
  backgroundIn?: HTMLElement | null;
  /** Where the list of subagents goes, such as a slot of the side panel, in
   * place of the tabs over the thread. */
  agentsIn?: HTMLElement | null;
  snapshot: SessionSnapshot;
  /** The recap of a turn that ended unseen, at the end of the thread. It
   * takes the place of the plan for that turn. */
  recap?: TurnRecapProps;
  /** In place of the last turn's end, such as the mark of a turn that a
   * restart cut (SessionNotice's TurnMark). */
  endMark?: ReactNode;
  /** Opens this subagent's tab once for each nonce, once the session has it. */
  openAgent?: { id: string; nonce: number };
  /** The first view has not come yet. */
  loading?: boolean;
  /** Shown above the first item, such as a note that earlier work is left out. */
  before?: ReactNode;
  /** Loads the page before the first update, while the host has earlier work. */
  earlier?: { load(): Promise<void>; loading: boolean; failed?: boolean };
  /** Scrolls to this item once for each nonce, such as a turn from the index. */
  reveal?: { id: string; nonce: number };
  /** A fixed clock, for stills and replays. Without it, the running turn's
   * time and the background tasks' times follow the real clock (Elapsed.tsx). */
  now?: number;
  /** Finished turns show their work; otherwise it folds into one row. */
  showWork?: boolean;
  /** The message box, over the thread's foot: the thread scrolls under it, its
   * scroll bar runs the pane's height, and its end clears the box. */
  footer?: ReactNode;
  onOpenLink?(href: string): void;
  onFindReady?(open: (() => void) | null): void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // The footer's height, which the thread's end keeps clear.
  const [room, setRoom] = useState(0);
  const measureFooter = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const resize = new ResizeObserver(() => setRoom(Math.ceil(node.offsetHeight)));
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  const content = useRef<HTMLDivElement>(null);
  // The room under the end, kept clear for the message box.
  const spacer = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [showLoadingEarlier, setShowLoadingEarlier] = useState(false);
  const earlierLoading = !!earlier?.loading;
  // A load that ends hides its note at once; one that lasts shows it.
  if (!earlierLoading && showLoadingEarlier) setShowLoadingEarlier(false);
  useEffect(() => {
    if (!earlierLoading) return;
    const timer = setTimeout(() => setShowLoadingEarlier(true), 300);
    return () => clearTimeout(timer);
  }, [earlierLoading]);
  const [atBottom, setAtBottom] = useState(true);
  const { active: theme } = useTheme();
  const themeId = theme.id;
  const [rows] = useState(() => new Map<string, boolean>());
  // An open subagent covers the thread, which keeps its place beneath.
  const [agentId, setAgentId] = useState<string | null>(null);
  const agents = useMemo(() => subagentsOf(snapshot.items), [snapshot.items]);
  const agent = agentId === null ? undefined : agents.find((item) => item.id === agentId);
  // A subagent that the sidebar opens shows once its call is in the thread.
  const [openedAgent, setOpenedAgent] = useState<number>();
  if (
    openAgent &&
    openAgent.nonce !== openedAgent &&
    agents.some((item) => item.id === openAgent.id)
  ) {
    setOpenedAgent(openAgent.nonce);
    setAgentId(openAgent.id);
  }
  const closeAgent = useCallback(() => {
    // The thread takes focus once it is no longer inert.
    flushSync(() => setAgentId(null));
    scroller.current?.focus({ preventScroll: true });
  }, []);

  const plain = useMemo(() => units(snapshot.items), [snapshot.items]);
  const finals = useMemo(() => finalReplies(plain, snapshot.running), [plain, snapshot.running]);
  // finalReplies reads from the end: its first is the latest.
  const latestReply = useMemo(() => finals.values().next().value, [finals]);
  // Turns that the reader opened or folded, against the switch.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set());
  const [switched, setSwitched] = useState(showWork);
  if (switched !== showWork) {
    setSwitched(showWork);
    setFlipped(new Set());
  }
  const all = useMemo(
    // A turn that an end mark closes shows its work, as a live one does.
    () =>
      fold(
        plain,
        finals,
        snapshot.running || endMark !== undefined,
        (key) => showWork !== flipped.has(key),
      ),
    [plain, finals, snapshot.running, endMark, showWork, flipped],
  );

  // Heights: a unit's own from when it last rendered, else an estimate.
  const [metrics, setMetrics] = useState<ThreadMetrics | null>(
    () => knownMetrics.get(theme.id) ?? null,
  );
  const [version, setVersion] = useState(0);
  const [heights] = useState(() => ({
    /** Heights of units as they last rendered. */
    measured: new Map<string, { source: object; height: number }>(),
    /** Units on screen. */
    elements: new Map<string, HTMLElement>(),
    estimates: new WeakMap<
      object,
      { metrics: ThreadMetrics; open?: boolean; final: boolean; height: number }
    >(),
  }));
  const model = useMemo(() => {
    const offsets = new Float64Array(all.length + 1);
    const index = new Map<string, number>();
    const promptIndices: number[] = [];
    // Units with a quick height, which wait for idle time to measure their text.
    const roughIndices: number[] = [];
    const heightOf = (unit: Unit, at: number, m: ThreadMetrics) => {
      const source = sourceOf(unit);
      const seen = heights.measured.get(unit.key);
      // A rendered unit's height is the one on screen, even before it
      // measures again after a change.
      if (seen && (seen.source === source || heights.elements.has(unit.key))) return seen.height;
      const open = "item" in unit ? rows.get(unit.item.id) : undefined;
      const final = "item" in unit && finals.has(unit.item.id);
      const known = heights.estimates.get(source);
      if (known && known.metrics === m && known.open === open && known.final === final)
        return known.height;
      roughIndices.push(at);
      return roughUnit(unit, m, { open, final });
    };
    const sizes = new Float64Array(all.length);
    if (metrics)
      for (let at = 0; at < all.length; at++) sizes[at] = heightOf(all[at]!, at, metrics);
    for (let at = 0; at < all.length; at++) {
      const unit = all[at]!;
      index.set(unit.key, at);
      if (isPrompt(unit)) promptIndices.push(at);
      offsets[at + 1] = offsets[at]! + sizes[at]!;
    }
    // Units inside folded work or Explore groups resolve to their enclosing row,
    // so prepending a page that folds or merges a unit preserves its index.
    for (let at = 0; at < all.length; at++) {
      const unit = all[at]!;
      if ("work" in unit) {
        if (!unit.open)
          for (const inner of unit.work) {
            if (!index.has(inner.key)) index.set(inner.key, at);
            if ("explore" in inner)
              for (const call of inner.explore) if (!index.has(call.id)) index.set(call.id, at);
          }
      } else if ("explore" in unit) {
        for (const call of unit.explore) if (!index.has(call.id)) index.set(call.id, at);
      }
    }
    return {
      all,
      offsets,
      index,
      promptIndices,
      roughIndices,
      rough: roughIndices.length,
      version,
    };
  }, [all, finals, metrics, rows, version, heights]);

  // A thread that opens is pending until its newest units have their
  // Markdown, and shows at its end in one step (see below). Once it has, the
  // range grows around the view, and idle time measures text.
  const [settled, setSettled] = useState(false);
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    if (settled && !grown) return whenIdle(() => setGrown(true));
  }, [settled, grown]);

  // In idle time, only units that still have a quick height measure their text,
  // newest first; the view keeps its place as their heights change.
  useEffect(() => {
    if (!metrics || !model.rough || !grown) return;
    const run = (deadline?: IdleDeadline) => {
      const until = performance.now() + Math.min(8, deadline?.timeRemaining() ?? 8);
      let done = 0;
      const pending = model.roughIndices;
      for (let i = pending.length - 1; i >= 0 && performance.now() < until; i--) {
        const at = pending[i]!;
        const unit = all[at]!;
        const source = sourceOf(unit);
        const open = "item" in unit ? rows.get(unit.item.id) : undefined;
        const final = "item" in unit && finals.has(unit.item.id);
        const known = heights.estimates.get(source);
        if (known && known.metrics === metrics && known.open === open && known.final === final)
          continue;
        const height = estimateUnit(unit, metrics, { open, final });
        heights.estimates.set(source, { metrics, open, final, height });
        done++;
      }
      if (done) setVersion((value) => value + 1);
    };
    if (!("requestIdleCallback" in globalThis)) {
      const timer = setTimeout(run, 50);
      return () => clearTimeout(timer);
    }
    const id = requestIdleCallback(run, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }, [model, metrics, all, finals, rows, heights, grown]);

  // The rendered range. Before the thread has a size, the newest units;
  // before it has shown, the newest that fill the window.
  const [range, setRange] = useState<Range | null>(null);
  const count = all.length;
  let start = Math.max(0, count - UNSIZED);
  let end = count;
  if (metrics && range) {
    const shift = range.first ? (model.index.get(range.first) ?? 0) : 0;
    start = Math.min(count, range.start + shift);
    end = range.tail ? count : Math.min(count, range.end + shift);
  } else if (metrics && count)
    start = indexAt(model.offsets, model.offsets[count]! - globalThis.innerHeight * FIRST_SCREENS);
  // The spacers are whole pixels. Heights are fractions, and a new estimate for
  // a unit out of view would move the units in view by a fraction that the
  // scroll position cannot take back. A link's pill and the text beside it snap
  // to device pixels apart, so that fraction moved the pills alone.
  const above = metrics ? Math.round(model.offsets[start]!) : 0;
  const below = metrics ? Math.round(model.offsets[count]! - model.offsets[end]!) : 0;
  // Where the list stands from its offsets: the spacer's rounding.
  const shift = metrics ? above - model.offsets[start]! : 0;

  // Units that come at the end of the thread rise in once. Units that were
  // there when it opened, earlier pages, and units that scroll back in do not.
  const [previous, setPrevious] = useState(all);
  const [appended, setAppended] = useState<ReadonlySet<string>>(() => new Set());
  if (previous !== all) {
    setPrevious(all);
    // A unit that was there under another key — such as a message that Med
    // learns it sent, or a streamed reply replaced by its transcript copy
    // (which often gets a different transcript ID) — is not new and must not
    // replay its enter animation.
    const known = new Set(
      previous.flatMap((unit) => {
        if (!("item" in unit)) return [unit.key];
        const id = unit.item.id;
        return id.startsWith("streaming-")
          ? [unit.key, id, id.slice("streaming-".length)]
          : [unit.key, id];
      }),
    );
    const streamedHeads: string[] = [];
    for (const unit of previous) {
      if ("item" in unit && unit.item.kind === "agent" && unit.item.id.startsWith("streaming-")) {
        const head = unit.item.text.trim().slice(0, 200);
        if (head) streamedHeads.push(head);
      }
    }
    const seen = (unit: Unit) => {
      if (known.has(unit.key) || ("item" in unit && known.has(unit.item.id))) return true;
      if (streamedHeads.length && "item" in unit && unit.item.kind === "agent") {
        const trimmed = unit.item.text.trim();
        if (
          trimmed &&
          streamedHeads.some((head) => trimmed.startsWith(head) || head.startsWith(trimmed))
        )
          return true;
      }
      return false;
    };
    const next = new Set<string>();
    if (previous.length)
      for (let at = all.length - 1; at >= 0 && !seen(all[at]!); at--) next.add(all[at]!.key);
    setAppended(next);
  }

  // Whether the thread has a size. A hidden pane has none: the range, its
  // place, and earlier work wait until it shows.
  const [sized, setSized] = useState(false);

  // The latest values for the scroll and resize handlers.
  const latest = useRef({
    model,
    metrics,
    range: { start, end },
    earlier,
    shift,
    settled,
    running: snapshot.running,
  });
  useLayoutEffect(() => {
    latest.current = {
      model,
      metrics,
      range: { start, end },
      earlier,
      shift,
      settled,
      running: snapshot.running,
    };
  });

  // The first unit that starts in view, and how far the view is below its
  // top: negative when the view starts above it. A unit cut at the view's top
  // gives the part of it at the top too, which the view keeps first
  // (thread-place.ts).
  const anchor = useRef<{
    key: string;
    delta: number;
    part?: { unit: HTMLElement; place: PartPlace };
  } | null>(null);
  const list = useRef<{
    record(): void;
    restore(): void;
    place(sync: boolean): void;
    loadEarlier(): void;
    go(key: string): void;
    hold(key: string): void;
    toEnd(sync: boolean): void;
    syncScroll(): void;
    stopGlide(): void;
  } | null>(null);
  // Units on screen report later changes, as when their Markdown arrives.
  const observer = useRef<ResizeObserver | null>(null);
  const onResize = useCallback(
    (entries: ResizeObserverEntry[]) => {
      if (!scroller.current?.clientHeight) return;
      const { all, offsets, index } = latest.current.model;
      let changed = false;
      for (const entry of entries) {
        const element = entry.target as HTMLElement;
        const at = index.get(element.dataset.unit!);
        const height = entry.borderBoxSize[0]?.blockSize ?? element.getBoundingClientRect().height;
        if (at === undefined || !height) continue;
        heights.measured.set(all[at]!.key, { source: sourceOf(all[at]!), height });
        if (Math.abs(height - (offsets[at + 1]! - offsets[at]!)) > 0.01) changed = true;
      }
      if (changed) flushSync(() => setVersion((value) => value + 1));
    },
    [heights],
  );
  const rise = useMemo(
    () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true,
    [],
  );
  // Units that came, whether or not they rose: a thread that shows again
  // attaches its units anew, and they came before.
  const [came] = useState(() => new Set<string>());
  // The thread is hidden, as in a workspace out of view, from its effects'
  // end until they run again. Units attach before them when it shows.
  const away = useRef(false);
  useLayoutEffect(() => {
    away.current = false;
    return () => {
      away.current = true;
    };
  }, []);
  const unitRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const key = element.dataset.unit!;
      heights.elements.set(key, element);
      observer.current ??= new ResizeObserver(onResize);
      observer.current.observe(element);
      // A unit rises once, as it comes in view. One that came while the
      // thread was hidden or out of sight, as it caught up to show, is there
      // already.
      if (element.dataset.rise !== undefined && !came.has(key)) {
        came.add(key);
        if (rise && !away.current && element.checkVisibility({ visibilityProperty: true }))
          element.animate(
            [
              { opacity: 0, transform: "translateY(4px)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
          );
      }
      return () => {
        observer.current?.unobserve(element);
        if (heights.elements.get(key) === element) heights.elements.delete(key);
      };
    },
    [onResize, heights, rise, came],
  );
  useEffect(() => {
    for (const element of heights.elements.values()) observer.current?.observe(element);
    return () => observer.current?.disconnect();
  }, [heights]);

  // The thread's sizes come from a hidden sample of its parts. They change
  // with the width, the theme, and fonts that finish loading.
  // Marks a width/font metrics change until `restore()` completes so a browser
  // scrollTop clamp during secondary-sidebar widen never overwrites `anchor`.
  const pendingResize = useRef(false);
  const readProbe = useCallback(
    (force = false) => {
      const element = probe.current;
      if (!element?.clientWidth) return;
      const next = readMetrics(element);
      knownMetrics.set(themeId, next);
      const current = latest.current.metrics;
      if (!force && current && JSON.stringify(current) === JSON.stringify(next)) return;
      if (current) pendingResize.current = true;
      // Heights of units out of view were for the old width or fonts.
      for (const key of heights.measured.keys())
        if (!heights.elements.has(key)) heights.measured.delete(key);
      setMetrics(next);
    },
    [heights, themeId],
  );
  useLayoutEffect(() => readProbe(), [theme, readProbe]);
  useEffect(() => {
    const element = probe.current;
    if (!element) return;
    const resize = new ResizeObserver(() => readProbe());
    resize.observe(element);
    const fonts = element.ownerDocument.fonts;
    const loaded = () => {
      resetHeights();
      readProbe(true);
    };
    fonts.addEventListener("loadingdone", loaded);
    return () => {
      resize.disconnect();
      fonts.removeEventListener("loadingdone", loaded);
    };
  }, [readProbe]);

  // Signature of the tail of the loaded thread so initial open can finish laying
  // out (e.g., async Mermaid diagrams) while any subsequent new message, running
  // turn, or streamed chunk immediately releases initial bottom-follow.
  const initialOpenSig = useRef<string | null>(null);
  const tailSignature = useMemo(() => {
    if (!all.length) return "";
    const tail = all.at(-1)!;
    const toolLen = (item: SessionItem) =>
      item.kind === "tool"
        ? item.call.content.reduce(
            (sum, part) =>
              sum +
              (part.type === "content" && part.content.type === "text"
                ? part.content.text.length
                : 0),
            0,
          ) + item.items.length
        : 0;
    if ("work" in tail) {
      const last = tail.work.at(-1);
      const lastLen = !last
        ? 0
        : "item" in last
          ? last.item.kind === "thought" || last.item.kind === "agent"
            ? last.item.text.length
            : toolLen(last.item)
          : "explore" in last
            ? last.explore.reduce((sum, entry) => sum + toolLen(entry), 0)
            : 0;
      return `${all.length}:${tail.key}:${tail.work.length}:${lastLen}`;
    }
    if ("explore" in tail) {
      const last = tail.explore.at(-1);
      return `${all.length}:${tail.key}:${tail.explore.length}:${last ? toolLen(last) : 0}`;
    }
    const item = tail.item;
    if (item.kind === "agent" || item.kind === "thought")
      return `${all.length}:${tail.key}:${item.text.length}`;
    if (item.kind === "user") return `${all.length}:${tail.key}:${promptText(item).length}`;
    if (item.kind === "tool")
      return `${all.length}:${tail.key}:${item.call.status}:${toolLen(item)}`;
    return `${all.length}:${tail.key}`;
  }, [all]);
  const prevRunning = useRef(snapshot.running);
  useLayoutEffect(() => {
    const startedTurn = snapshot.running && !prevRunning.current;
    prevRunning.current = snapshot.running;
    // When an already-settled idle thread starts a new turn, release bottom-follow
    // immediately so mounting Thinking/Working or streaming output never pins.
    if (settled && startedTurn && stuck.current) {
      stuck.current = false;
      list.current?.stopGlide();
    }
    if (!tailSignature) return;
    if (initialOpenSig.current === null) {
      initialOpenSig.current = tailSignature;
    } else if (initialOpenSig.current !== tailSignature && stuck.current) {
      stuck.current = false;
      list.current?.stopGlide();
    }
  }, [tailSignature, settled, snapshot.running]);

  // Track effect teardown from React <Activity mode="hidden"> so re-showing restores anchor.
  const effectHidden = useRef(false);
  useLayoutEffect(() => {
    const node = scroller.current;
    const inner = content.current;
    if (!node || !inner) return;
    // The view follows new items while the reader stays at the end, and lets
    // go at the reader's first move up (thread-follow.ts). The view also moves
    // up when the thread gets shorter, even for a moment within one frame:
    // rows fold into a group, rows take their real height, a part loads.
    const listTop = () => head.current?.offsetTop ?? 0;
    // The view's place in the list's offsets.
    const viewTop = () => node.scrollTop - listTop() - latest.current.shift;
    // The view's top on the page.
    const viewEdge = () => node.getBoundingClientRect().top + node.clientTop;
    // Half a device pixel: the scroll position moves in device pixels.
    const moved = (from: number, to: number) =>
      Math.abs(from - to) >= 0.5 / globalThis.devicePixelRatio;
    // Where the view was when its anchor was recorded or kept.
    let recorded = node.scrollTop;
    // A part can go without a change of size, as when a reply's Markdown
    // takes the place of its plain text: the part at the top then is the
    // anchor's, read at once, before a new width moves the text.
    const parts = new MutationObserver(() => {
      const part = anchor.current?.part;
      if (part && !part.place.part.isConnected) record();
    });
    const keepPart = () => {
      parts.disconnect();
      const unit = anchor.current?.part?.unit;
      if (unit?.isConnected) parts.observe(unit, { childList: true, subtree: true });
    };
    // As in the browser's own anchoring, the view keeps the first part that
    // starts in view. In a unit cut at the view's top, as a long reply, that
    // part is the text the reader reads: a new width rewraps the text above
    // it, and the unit's top would land paragraphs away. The anchor's unit is
    // the first that starts in view, for when the part goes: a unit cut at the
    // top can still change, as when its Markdown arrives, and the reader's
    // place would move with its end.
    const record = () => {
      recorded = node.scrollTop;
      parts.disconnect();
      const { model, range } = latest.current;
      const { all, offsets } = model;
      if (!all.length || !latest.current.metrics) return;
      // The units on the page say where they are: the list's offsets lag the
      // page within a resize, until the units measure again.
      const edge = viewEdge();
      const end = edge + node.clientHeight;
      let cut: { key: string; unit: HTMLElement; top: number } | undefined;
      for (let at = range.start; at < Math.min(range.end, all.length); at++) {
        const key = all[at]!.key;
        const unit = heights.elements.get(key);
        if (!unit) continue;
        const box = unit.getBoundingClientRect();
        if (box.bottom <= edge) continue;
        if (box.top >= end) break;
        if (box.top < edge) {
          cut = { key, unit, top: box.top };
          continue;
        }
        // A part of the cut unit that starts in view, above this unit.
        const place = cut && partAt(cut.unit, edge, box.top);
        anchor.current = {
          key,
          delta: edge - box.top,
          ...(place && place.delta <= 0 ? { part: { unit: cut!.unit, place } } : {}),
        };
        keepPart();
        return;
      }
      if (cut) {
        const place = partAt(cut.unit, edge, end);
        anchor.current = {
          key: cut.key,
          delta: edge - cut.top,
          ...(place ? { part: { unit: cut.unit, place } } : {}),
        };
        keepPart();
        return;
      }
      // No unit on the page is in view yet: the offsets say which will be.
      const y = viewTop();
      let at = indexAt(offsets, y);
      if (offsets[at]! < y && at + 1 < all.length && offsets[at + 1]! < y + node.clientHeight) at++;
      anchor.current = { key: all[at]!.key, delta: y - offsets[at]! };
    };
    // Work that lands at the end glides up into view (thread-glide.ts), as do
    // the rows that end a turn. The view jumps while the thread opens, and
    // when it changes size, as when the message box grows; a glide under way
    // runs on.
    const glide = glideContent(inner, OVERSCAN);
    // Unknown at first, so the first follow jumps: the thread opens, or shows
    // again. A hidden thread runs this effect anew when it shows, with the
    // scroll position that hiding it reset.
    let height = Number.NaN;
    // The last unit as the view last showed it. The content glides by the
    // view's move, less the part that a change above that unit made: as when
    // a unit out of sight measures its text, the view moves with the change,
    // and nothing on screen moves. New work below the unit, or its own
    // growth, glides in whole. A change that the view does not move for, as
    // in a thread that fits, does not glide. Nor does the room that the
    // message box takes under the end, as the box grows or measures: the
    // view moves with it at once.
    let seen: { unit: HTMLElement; top: number; scroll: number; room: number } | undefined;
    const roomHeight = () => spacer.current?.offsetHeight ?? 0;
    // A new width rewraps the thread, as when a pane or the session rail
    // opens beside it: the view keeps its end at once, as for the room. Only
    // work that comes glides. The units measure again within the frame, and
    // a diagram or a table can take a few more.
    let width = Number.NaN;
    let rewrappedAt = Number.NEGATIVE_INFINITY;
    const rewrapping = () => {
      if (inner.clientWidth !== width) {
        width = inner.clientWidth;
        rewrappedAt = performance.now();
      }
      return performance.now() - rewrappedAt < REWRAP_MS;
    };
    const see = () => {
      let unit = inner.lastElementChild as HTMLElement | null;
      while (unit && unit.dataset.unit === undefined)
        unit = unit.previousElementSibling as HTMLElement | null;
      seen = unit
        ? { unit, top: unit.offsetTop, scroll: node.scrollTop, room: roomHeight() }
        : undefined;
    };
    // The reader's input lets go, and the view keeps its place from here; or
    // it follows again.
    // Track whether the pane was hidden via `display: none` or React <Activity> so
    // re-showing restores anchor instead of adopting the browser-reset scrollTop (0).
    let wasHidden = !node.clientHeight || effectHidden.current;
    effectHidden.current = false;
    // No auto-pinning at bottom: once initial open settles, stay at the exact scroll position.
    const reader = followEnd(
      node,
      stuck,
      () => {
        if (!stuck.current) {
          letGo();
          record();
        }
        setAtBottom(atEnd(node));
      },
      false,
    );
    // A view that stops following ends its glide where the reader sees the
    // content: the rest of the glide becomes scroll position, so nothing on
    // screen moves but by the reader's own scroll.
    const letGo = () => {
      const rest = glide.settle();
      if (!rest) return;
      node.scrollTop -= rest;
      reader.wrote();
    };
    const followed = () => {
      const last = seen?.unit.isConnected ? seen : undefined;
      const from = node.scrollTop;
      node.scrollTop = node.scrollHeight;
      reader.wrote();
      const move = node.scrollTop - (last?.scroll ?? from);
      const still = last ? last.unit.offsetTop - last.top + roomHeight() - last.room : 0;
      const rose = move - Math.min(Math.max(still, Math.min(0, move)), Math.max(0, move));
      // A thread out of sight, as one that prepares to show, has no one to
      // glide for; a glide it started would end on screen.
      if (
        !rewrapping() &&
        latest.current.settled &&
        node.clientHeight === height &&
        node.checkVisibility({ visibilityProperty: true })
      )
        glide.moved(rose);
      height = node.clientHeight;
      see();
      record();
    };
    // Browser scroll anchoring is off: it would count the spacers. The view
    // keeps its first unit in place itself, or the end while opening.
    const restore = () => {
      if (!node.clientHeight) {
        wasHidden = true;
        return;
      }
      const resumedFromHidden = wasHidden;
      wasHidden = false;
      const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
      const clamped = recorded > maxScroll + 1 && Math.abs(node.scrollTop - maxScroll) <= 1;
      const fromResize = pendingResize.current || clamped;
      pendingResize.current = false;
      // The view moved since its anchor: a reader's scroll whose event has
      // not come yet. Ignore browser scrollTop clamps caused by pane widening.
      if (!resumedFromHidden && !fromResize && moved(node.scrollTop, recorded)) {
        reader.check();
        if (!stuck.current) {
          record();
          setAtBottom(atEnd(node));
          return;
        }
      }
      if (stuck.current) {
        followed();
        recorded = node.scrollTop;
        setAtBottom(atEnd(node));
        return;
      }
      const saved = anchor.current;
      if (!saved) {
        setAtBottom(atEnd(node));
        return;
      }
      const { offsets, index } = latest.current.model;
      const at =
        index.get(saved.key) ??
        index.get(`explore-${saved.key}`) ??
        (saved.key.startsWith("explore-")
          ? index.get(saved.key.slice("explore-".length))
          : undefined) ??
        (saved.key.startsWith("streaming-")
          ? index.get(saved.key.slice("streaming-".length))
          : undefined);
      if (at === undefined) return;
      // A unit on the page keeps its place by where it is, or its part is;
      // one that is not, by the list's offsets.
      const unit = heights.elements.get(saved.key);
      const edge = viewEdge();
      const kept = saved.part && partMove(saved.part.unit, saved.part.place, edge);
      // The part went (as when its unit's Markdown rendered), or the anchor was
      // recorded before its unit mounted (e.g. a fast scrollbar jump): upgrade
      // to the part now at the top so width changes anchor to the exact paragraph.
      const needsPart =
        (!!saved.part && kept === undefined) || (!saved.part && !!unit && saved.delta > 0);
      const move =
        kept ?? (unit ? unit.getBoundingClientRect().top + saved.delta - edge : undefined);
      const target =
        move !== undefined
          ? node.scrollTop + move
          : listTop() + latest.current.shift + offsets[at]! + saved.delta;
      if (moved(node.scrollTop, target)) {
        node.scrollTop = target;
        reader.wrote();
      }
      recorded = node.scrollTop;
      if (needsPart) record();
      setAtBottom(atEnd(node));
    };
    const place = (sync: boolean) => {
      const { model, metrics, range } = latest.current;
      if (!metrics || !node.clientHeight) return;
      const { offsets, all } = model;
      const total = all.length;
      const y = node.scrollTop - listTop();
      const height = node.clientHeight;
      // The range covers the view with a margin on each side.
      const covered = (margin: number) =>
        range.end <= total &&
        range.start < range.end &&
        (range.start === 0 || offsets[range.start]! <= y - margin) &&
        (range.end === total || offsets[range.end]! >= y + height + margin);
      // And not much more: units that come at the end join it, and it must not
      // grow. A unit taller than the overscan counts as one unit.
      const lean =
        range.start >= indexAt(offsets, y - 2 * OVERSCAN) &&
        range.end <= indexAt(offsets, y + height + 2 * OVERSCAN) + 1;
      if (!total || (covered(LEAD) && lean)) return;
      const next: Range = {
        start: indexAt(offsets, y - OVERSCAN),
        end: Math.min(total, indexAt(offsets, y + height + OVERSCAN) + 1),
        first: all[0]?.key,
        tail: false,
      };
      next.tail = next.end === total;
      if (sync && !covered(MARGIN)) flushSync(() => setRange(next));
      else setRange(next);
    };
    // One request for each state of the earlier work: the new state comes
    // after a render, and scroll events come before it.
    let requested: unknown;
    const loadEarlier = () => {
      const more = latest.current.earlier;
      if (!more || more.loading || more.failed || more === requested || !node.clientHeight) return;
      // A thread that follows the latest opens at the top of its content and
      // then moves to the end. Until it is there, the top is no reason to
      // load earlier work: the view would stay with it, mid-session.
      if (stuck.current && !atEnd(node)) return;
      if (node.scrollTop - listTop() > node.clientHeight * EARLIER_SCREENS) return;
      requested = more;
      record();
      void more.load();
    };
    // A unit that the reader asked for goes near the top of the view, rendered
    // or not: the view keeps it there as the units around it render.
    const go = (key: string) => {
      stuck.current = false;
      anchor.current = { key, delta: -GO_GAP };
      recorded = node.scrollTop;
      restore();
      glide.stop();
      see();
      place(true);
      setAtBottom(atEnd(node));
    };
    // The view jumps to the end once (Latest, or a message that the reader sends),
    // then holds its scroll position rather than pinning to future output.
    const toEnd = (sync: boolean) => {
      stuck.current = false;
      glide.stop();
      node.scrollTop = node.scrollHeight;
      reader.wrote();
      place(sync);
      node.scrollTop = node.scrollHeight;
      reader.wrote();
      see();
      record();
      setAtBottom(atEnd(node));
    };
    // Keep scroll anchor & recorded position aligned after an imperative scroll (e.g. Find).
    const syncScroll = () => {
      stuck.current = false;
      glide.stop();
      reader.wrote();
      see();
      record();
      setAtBottom(atEnd(node));
    };
    // A unit that changes below it, such as a turn's work that opens, keeps
    // its place in the view.
    const hold = (key: string) => {
      const { offsets, index } = latest.current.model;
      const at = index.get(key);
      if (at === undefined) return;
      stuck.current = false;
      letGo();
      anchor.current = { key, delta: viewTop() - offsets[at]! };
      recorded = node.scrollTop;
    };
    list.current = {
      record,
      restore,
      place,
      loadEarlier,
      go,
      hold,
      toEnd,
      syncScroll,
      stopGlide: () => glide.stop(),
    };
    const keep = (event: Event) => {
      const unit = (event.target as Element).closest<HTMLElement>("[data-unit]");
      if (unit?.dataset.unit !== undefined) hold(unit.dataset.unit);
    };
    inner.addEventListener(HOLD_PLACE, keep);
    const follow = () => {
      if (!node.clientHeight) {
        wasHidden = true;
        setSized(false);
        return;
      }
      if (wasHidden) {
        restore();
        setSized(true);
        return;
      }
      reader.check();
      if (stuck.current) followed();
      else {
        height = node.clientHeight;
        rewrapping();
      }
      reader.wrote();
      if (stuck.current) recorded = node.scrollTop;
      setAtBottom(atEnd(node));
      setSized(true);
    };
    const onScroll = () => {
      if (!node.clientHeight) return;
      reader.check();
      if (!stuck.current) letGo();
      // The place the next glide measures from.
      see();
      setAtBottom(atEnd(node));
      // The event for a scroll that the view wrote itself keeps the anchor it
      // kept. The page can have changed since, as when a reply above renders
      // its Markdown, and the units report their heights only after this
      // event: read from the page, the anchor would take that shift.
      const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
      const clamped = recorded > maxScroll + 1 && Math.abs(node.scrollTop - maxScroll) <= 1;
      if (pendingResize.current || clamped) return;
      if (moved(node.scrollTop, recorded)) record();
      place(true);
      loadEarlier();
    };
    const resize = new ResizeObserver(follow);
    resize.observe(inner);
    resize.observe(node);
    node.addEventListener("scroll", onScroll, { passive: true });
    follow();
    return () => {
      effectHidden.current = true;
      list.current = null;
      parts.disconnect();
      glide.stop();
      resize.disconnect();
      inner.removeEventListener(HOLD_PLACE, keep);
      node.removeEventListener("scroll", onScroll);
      reader.dispose();
    };
  }, [heights.elements]);

  // The prompts on pages that have not loaded, from the session's index:
  // { goes on to them from the first loaded prompt.
  const earlierTurns = useMemo(() => {
    if (!turns?.length) return [];
    const loaded = new Set<number>();
    let first = Infinity;
    for (const unit of all) {
      if (!isPrompt(unit) || !("item" in unit)) continue;
      if (first === Infinity) first = unit.item.at;
      loaded.add(unit.item.at);
    }
    return turns.filter((turn) => turn.at < first && !loaded.has(turn.at));
  }, [turns, all]);
  const latestTurns = useRef({ earlierTurns, onTurn });
  useLayoutEffect(() => {
    latestTurns.current = { earlierTurns, onTurn };
  });

  // [ and ] step through the prompts and replies, as through hunks in
  // Changes; { and } through the prompts alone. The message they reach is
  // marked while the thread has focus.
  const [current, setCurrent] = useState<string>();
  const step = useCallback(
    (direction: 1 | -1, promptsOnly = false) => {
      const node = scroller.current;
      const { all, offsets, index } = latest.current.model;
      if (!node || !all.length || !latest.current.metrics) return;
      const y = node.scrollTop - (head.current?.offsetTop ?? 0);
      const from = current === undefined ? undefined : index.get(current);
      let at: number;
      if (from !== undefined && offsets[from + 1]! > y && offsets[from]! < y + node.clientHeight)
        at = from + direction;
      // At the end, the previous message is the latest.
      else if (direction < 0 && (stuck.current || atEnd(node))) at = all.length - 1;
      else {
        // From the view: the next message starts below its top, the previous above it.
        at = indexAt(offsets, y);
        if (direction > 0 ? offsets[at]! <= y + 1 : offsets[at]! >= y - 1) at += direction;
      }
      const reached = (unit: Unit) => (promptsOnly ? isPrompt(unit) : isMessage(unit));
      while (at >= 0 && at < all.length && !reached(all[at]!)) at += direction;
      if (at < 0 && promptsOnly) {
        // Before the first loaded prompt, the one before it from the index.
        const { earlierTurns, onTurn } = latestTurns.current;
        const turn = earlierTurns.at(-1);
        if (turn && onTurn) onTurn(turn);
        return;
      }
      if (at < 0 || at >= all.length) return;
      setCurrent(all[at]!.key);
      list.current?.go(all[at]!.key);
    },
    [current],
  );
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const keydown = (event: KeyboardEvent) => {
      if (!["[", "]", "{", "}"].includes(event.key)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      event.stopPropagation();
      step(event.key === "]" || event.key === "}" ? 1 : -1, event.key === "{" || event.key === "}");
    };
    // The mark is for the keys: a click in the thread takes it away.
    const pointerdown = () => setCurrent(undefined);
    node.addEventListener("keydown", keydown);
    node.addEventListener("pointerdown", pointerdown);
    return () => {
      node.removeEventListener("keydown", keydown);
      node.removeEventListener("pointerdown", pointerdown);
    };
  }, [step]);
  // The thread's requests, for the place pill: those on pages that have not
  // loaded, from the index, then the loaded ones. A choice goes to the
  // request and marks it, as { and } do.
  const places = useMemo<ThreadPlace[]>(
    () => [
      ...earlierTurns.map((turn) => ({
        key: `turn:${turn.at}`,
        text: firstLine(turn.text),
        go: () => latestTurns.current.onTurn?.(turn),
      })),
      ...all.flatMap((unit) =>
        isMessage(unit) && isPrompt(unit) && unit.item.kind === "user"
          ? [
              {
                key: unit.key,
                text: firstLine(promptText(unit.item)),
                go: () => {
                  // The mark shows while the thread has focus.
                  scroller.current?.focus({ preventScroll: true });
                  setCurrent(unit.key);
                  list.current?.go(unit.key);
                },
              },
            ]
          : [],
      ),
    ],
    [earlierTurns, all],
  );
  // The request that the view is in: the last one whose message ended above
  // the view's top. None at the thread's end, which the view follows.
  // Binary search over promptIndices avoids an O(N) scan on every scroll frame.
  const placeAt = useCallback(() => {
    const node = scroller.current;
    const { offsets, promptIndices } = latest.current.model;
    if (!node || stuck.current || atEnd(node) || !latest.current.metrics) return -1;
    const y = node.scrollTop - (head.current?.offsetTop ?? 0);
    let lo = 0;
    let hi = promptIndices.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[promptIndices[mid]! + 1]! <= y + 4) lo = mid + 1;
      else hi = mid;
    }
    // Before the first loaded request, the view is in the one before it.
    return latestTurns.current.earlierTurns.length + lo - 1;
  }, []);
  const holdUnit = useCallback((key: string) => list.current?.hold(key), []);
  const toggleWork = (key: string) => {
    list.current?.hold(key);
    setFlipped((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  // A task in the Background dock: the unit that holds its call, in work
  // that opens first if it is folded.
  const openWorkUnit = useCallback(
    (workKey: string) => {
      flushSync(() =>
        setFlipped((keys) => {
          const next = new Set(keys);
          if (showWork) next.delete(workKey);
          else next.add(workKey);
          return next;
        }),
      );
    },
    [showWork],
  );
  const showCall = (id: string) => {
    const has = (unit: Unit) => itemsOf(unit).some((item) => holds(item, id));
    const unit = latest.current.model.all.find(has);
    if (unit && "work" in unit) {
      const inner = unit.work.find(has)!;
      openWorkUnit(unit.key);
      list.current?.go(inner.key);
    } else if (unit) list.current?.go(unit.key);
  };

  // Find within the loaded transcript (⌘F): searches all loaded units including
  // virtualized and folded turns, and highlights mounted DOM ranges.
  const SESSION_FIND_HIGHLIGHT = "med-session-find";
  const SESSION_FIND_CURRENT = "med-session-find-current";
  const findInput = useRef<HTMLInputElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findOptions, setFindOptions] = useState<FindOptions>(NO_FIND_OPTIONS);
  const [findCount, setFindCount] = useState<FindCount | null>(null);
  const findState = useRef<{ matches: ThreadMatch[]; index: number }>({
    matches: [],
    index: -1,
  });
  const [findOwner] = useState(() => Symbol("session-find"));
  const findJumpIntent = useRef<"stay" | "first">("stay");
  const pendingReveal = useRef<{ unitKey: string; occurrence: number } | null>(null);
  const findRevealRaf = useRef(0);
  useFindHighlightStyle(findOpen, "session-thread", {
    match: SESSION_FIND_HIGHLIGHT,
    current: SESSION_FIND_CURRENT,
  });

  const findOpenRef = useRef(findOpen);
  useLayoutEffect(() => {
    findOpenRef.current = findOpen;
  }, [findOpen]);
  const findAnchor = useRef<{ unitKey: string; occurrence: number } | null>(null);

  const syncThreadFind = useCallback(
    (
      open: boolean,
      query: string,
      options: FindOptions,
      jump: "stay" | "first" | "next" | "prev" = "stay",
    ) => {
      const owner = findOwner;
      if (jump !== "stay") {
        cancelAnimationFrame(findRevealRaf.current);
        pendingReveal.current = null;
      }
      if (!open || !query.trim()) {
        cancelAnimationFrame(findRevealRaf.current);
        pendingReveal.current = null;
        findAnchor.current = null;
        findState.current = { matches: [], index: -1 };
        clearDomHighlights(SESSION_FIND_HIGHLIGHT, SESSION_FIND_CURRENT, owner);
        setFindCount(null);
        return;
      }
      const pattern = findPattern(query, options);
      if (!pattern) {
        cancelAnimationFrame(findRevealRaf.current);
        pendingReveal.current = null;
        findAnchor.current = null;
        findState.current = { matches: [], index: -1 };
        clearDomHighlights(SESSION_FIND_HIGHLIGHT, SESSION_FIND_CURRENT, owner);
        setFindCount(null);
        return;
      }
      if (!(pattern instanceof RegExp)) {
        cancelAnimationFrame(findRevealRaf.current);
        pendingReveal.current = null;
        findAnchor.current = null;
        findState.current = { matches: [], index: -1 };
        clearDomHighlights(SESSION_FIND_HIGHLIGHT, SESSION_FIND_CURRENT, owner);
        setFindCount({ error: pattern.error });
        return;
      }

      const { matches, mountedRanges } = findThreadMatches(
        latest.current.model.all,
        pattern,
        content.current,
      );
      let index = findState.current.index;
      if (jump === "stay" && findAnchor.current && matches.length) {
        const anchored = matches.findIndex(
          (m) =>
            m.unitKey === findAnchor.current!.unitKey &&
            m.occurrence === findAnchor.current!.occurrence,
        );
        if (anchored >= 0) index = anchored;
      }
      const intent =
        jump === "first"
          ? "initial"
          : jump === "prev"
            ? "older"
            : jump === "next"
              ? "newer"
              : "stay";
      index = stepThreadFindIndex(index, matches.length, intent);
      findState.current = { matches, index };
      const active = index >= 0 ? matches[index] : undefined;
      findAnchor.current = active
        ? { unitKey: active.unitKey, occurrence: active.occurrence }
        : null;
      const allRanges: globalThis.Range[] = [];
      for (const listRanges of mountedRanges.values()) allRanges.push(...listRanges);
      const currentRange = active ? mountedRanges.get(active.unitKey)?.[active.occurrence] : null;
      const visible = !!scroller.current && scroller.current.getClientRects().length > 0;
      if (visible) {
        applyDomHighlights(
          SESSION_FIND_HIGHLIGHT,
          SESSION_FIND_CURRENT,
          allRanges,
          currentRange,
          owner,
        );
      }
      setFindCount({ current: index >= 0 ? index + 1 : 0, total: matches.length });

      // Fulfill a pending reveal once the target unit mounts and renders its DOM ranges.
      if (jump === "stay" && pendingReveal.current && scroller.current) {
        const target = pendingReveal.current;
        const targetRange =
          mountedRanges.get(target.unitKey)?.[target.occurrence] ??
          mountedRanges.get(target.unitKey)?.[0];
        if (targetRange) {
          pendingReveal.current = null;
          scrollRangeIntoPane(scroller.current, targetRange, 72, Math.max(36, room + 20));
          list.current?.syncScroll();
        }
      }

      if (active && jump !== "stay") {
        // When the match's DOM range is already mounted, scroll directly to it without
        // snapping the unit header to the top (which causes double-jumps).
        if (!active.workKey && currentRange && scroller.current) {
          scrollRangeIntoPane(scroller.current, currentRange, 72, Math.max(36, room + 20));
          list.current?.syncScroll();
          return;
        }
        pendingReveal.current = { unitKey: active.unitKey, occurrence: active.occurrence };
        if (active.workKey) openWorkUnit(active.workKey);
        list.current?.go(active.unitKey);
        findRevealRaf.current = requestAnimationFrame(() => {
          if (!findOpenRef.current) return;
          const after = findThreadMatches(latest.current.model.all, pattern, content.current);
          const refreshed: globalThis.Range[] = [];
          for (const listRanges of after.mountedRanges.values()) refreshed.push(...listRanges);
          const targetRange =
            after.mountedRanges.get(active.unitKey)?.[active.occurrence] ??
            after.mountedRanges.get(active.unitKey)?.[0] ??
            null;
          if (scroller.current && scroller.current.getClientRects().length > 0) {
            applyDomHighlights(
              SESSION_FIND_HIGHLIGHT,
              SESSION_FIND_CURRENT,
              refreshed,
              targetRange,
              owner,
            );
          }
          if (targetRange && scroller.current) {
            pendingReveal.current = null;
            scrollRangeIntoPane(scroller.current, targetRange, 72, Math.max(36, room + 20));
            list.current?.syncScroll();
          }
        });
      }
    },
    [findOwner, openWorkUnit, room],
  );

  useLayoutEffect(() => {
    if (!findOpen) return;
    const intent = findJumpIntent.current;
    findJumpIntent.current = "stay";
    // oxlint-disable-next-line react/set-state-in-effect -- Match against the mounted thread window after layout.
    syncThreadFind(true, findQuery, findOptions, intent);
  }, [findOpen, findQuery, findOptions, all, start, end, syncThreadFind]);

  // Re-apply highlights when async SessionMarkdown finishes rendering a mounted unit.
  const resyncFind = useEffectEvent(() => syncThreadFind(true, findQuery, findOptions, "stay"));
  const observingFind = findOpen && !!findQuery.trim();
  useEffect(() => {
    if (!observingFind) return;
    const node = content.current;
    if (!node) return;
    let raf = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(resyncFind);
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [observingFind]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(findRevealRaf.current);
      clearDomHighlights(SESSION_FIND_HIGHLIGHT, SESSION_FIND_CURRENT, findOwner);
    };
  }, [findOwner]);

  const openThreadFind = useCallback(() => {
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  }, []);

  const closeThreadFind = useCallback(() => {
    setFindOpen(false);
    cancelAnimationFrame(findRevealRaf.current);
    pendingReveal.current = null;
    findAnchor.current = null;
    findState.current = { matches: [], index: -1 };
    clearDomHighlights(SESSION_FIND_HIGHLIGHT, SESSION_FIND_CURRENT, findOwner);
    scroller.current?.focus({ preventScroll: true });
  }, [findOwner]);

  useLayoutEffect(() => {
    onFindReady?.(openThreadFind);
    return () => onFindReady?.(null);
  }, [onFindReady, openThreadFind]);

  // Allow ⌘F inside standalone SessionThread (when no parent App routes it).
  useEffect(() => {
    if (onFindReady) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "f") return;
      if (visibleElement('[role="dialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      openThreadFind();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onFindReady, openThreadFind]);

  // A turn from the index: its unit goes to the top of the view.
  const [handled, setHandled] = useState<{ nonce: number; key: string } | undefined>(undefined);
  if (reveal && reveal.nonce !== handled?.nonce && metrics) {
    const key = all.find(
      (unit) => unit.key === reveal.id || itemsOf(unit).some((item) => item.id === reveal.id),
    )?.key;
    if (key !== undefined) {
      setHandled({ nonce: reveal.nonce, key });
      setCurrent(key);
    }
  }
  const revealed = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!handled || revealed.current === handled.nonce) return;
    revealed.current = handled.nonce;
    stuck.current = false;
    anchor.current = { key: handled.key, delta: 0 };
    scroller.current?.focus({ preventScroll: true });
  }, [handled]);

  // A message that the reader sends from Med brings the view to the end, and
  // the view follows again. It can come before the reply that streams now.
  const [sending] = useState(() => new Set<string>());
  useLayoutEffect(() => {
    let sent = false;
    for (let at = all.length - 1; at >= 0; at--) {
      const unit = all[at]!;
      if (!("item" in unit)) break;
      // Messages that wait end the thread, before the streaming reply.
      if (unit.item.kind !== "user") {
        if (unit.item.kind === "agent") continue;
        break;
      }
      const sentKey = unit.item.sent?.id ?? unit.item.id;
      if (unit.item.sent?.delivery !== "sending" || sending.has(sentKey)) continue;
      sending.add(sentKey);
      sent = true;
    }
    if (sent) list.current?.toEnd(false);
  }, [all, sending]);

  // After a render: units that rendered take their own heights; then the
  // view keeps its place, the range follows the view, and the view loads
  // earlier work near the top.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node?.clientHeight || !metrics) return;
    const { offsets, index } = model;
    let changed = false;
    for (const [key, element] of heights.elements) {
      const at = index.get(key);
      const height = element.getBoundingClientRect().height;
      if (at === undefined || !height) continue;
      heights.measured.set(key, { source: sourceOf(all[at]!), height });
      if (Math.abs(height - (offsets[at + 1]! - offsets[at]!)) > 0.01) changed = true;
    }
    if (changed) {
      // Heights exist only after layout, so they are read after commit.
      // oxlint-disable-next-line react/set-state-in-effect
      setVersion((value) => value + 1);
      return;
    }
    list.current?.restore();
    if (grown) list.current?.place(false);
    list.current?.loadEarlier();
  }, [model, all, start, end, metrics, heights, handled, earlier, grown, sized, settled]);

  // The Markdown of replies just past the rendered range renders ahead in
  // the worker, so they show formatted when they scroll in.
  useEffect(() => {
    if (!metrics) return;
    for (const unit of [
      ...all.slice(Math.max(0, start - AHEAD), start),
      ...all.slice(end, end + AHEAD),
    ])
      if ("item" in unit && unit.item.kind === "agent")
        void renderBrief(theme.pierreTheme, unit.item.text, false, { cache: "session" }).catch(
          () => {},
        );
  }, [all, start, end, metrics, theme.pierreTheme]);

  // A thread that opens is pending until its newest units have their Markdown
  // and their heights, and shows at its end in one step. A new workspace
  // stays out of sight meanwhile (see WorkspaceViews); in a workspace on
  // screen, the thread itself does. Keying on the initial non-streaming reply
  // texts ensures live tool or streaming updates do not cancel settling.
  const settleTexts = useMemo(
    () =>
      settled
        ? []
        : all
            .slice(start, end)
            .flatMap((unit) =>
              "item" in unit &&
              unit.item.kind === "agent" &&
              !(snapshot.running && unit === all.at(-1))
                ? [unit.item.text]
                : [],
            ),
    [settled, all, start, end, snapshot.running],
  );
  const settleKey = settleTexts.join("\0");
  useEffect(() => {
    if (settled || loading || !metrics) return;
    let live = true;
    const texts = settleKey ? settleKey.split("\0") : [];
    void Promise.all(
      texts.map((text) =>
        renderBrief(theme.pierreTheme, text, true, { cache: "session" }).catch(() => {}),
      ),
    ).then(() => {
      // The replies took their Markdown first, so they render in the same
      // update, and the list measures them before the thread shows.
      if (live) setSettled(true);
    });
    return () => {
      live = false;
    };
  }, [settled, loading, metrics, settleKey, theme.pierreTheme]);

  const renderThread = useCallback(
    (nested: SessionItem[]) => (
      <Thread items={nested} live={snapshot.running} onOpenLink={onOpenLink} />
    ),
    [snapshot.running, onOpenLink],
  );

  const last = snapshot.items.at(-1);
  const thinking = snapshot.running && last?.kind === "thought" && last.durationMs === undefined;
  const turn = useMemo(
    () => lastTurn(snapshot.items, snapshot.startedAt),
    [snapshot.items, snapshot.startedAt],
  );
  // A note that the agent read during its turn stays in view after the
  // turn's folded work; only a prompt starts a turn whose work has not folded.
  const folded =
    all.findLastIndex((unit) => "work" in unit) >
    all.findLastIndex((unit) => "item" in unit && unit.item.kind === "user" && !unit.item.queued);
  // A message that waits for the agent ends the thread; the turn before it
  // already says how long it worked.
  const waitingMessage = last?.kind === "user" && (last.queued || !!last.sent);
  // A finished turn took until its last update.
  const took = Math.max(
    0,
    turn.startedAt !== undefined ? (snapshot.updatedAt ?? 0) - turn.startedAt : 0,
  );
  const scrollerProps = stylex.props(styles.scroller);
  // Schedule cards read the session's cancels and fires (ScheduleCard.tsx);
  // the clock moves their expiry, so a minute is fine enough.
  const minute = useMinuteClock(now === undefined);
  const scheduleFacts = useScheduleFacts(snapshot.items, now ?? minute);
  const replyActions = useContext(ReplyActionsContext);
  // Floating Quote pill when the reader highlights text inside any message.
  const [selectionQuote, setSelectionQuote] = useState<{
    sourceId: string;
    speaker: string;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  useEffect(() => {
    const canQuote = !!replyActions?.quote;
    if (!canQuote || agent) return;
    const readSelection = () => {
      const container = content.current;
      const box = scroller.current;
      const sel = window.getSelection();
      if (!container || !box || !sel || sel.isCollapsed || !sel.rangeCount) {
        setSelectionQuote(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2) {
        setSelectionQuote(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const ancestor =
        range.commonAncestorContainer instanceof Element
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      if (!ancestor || !container.contains(ancestor)) {
        setSelectionQuote(null);
        return;
      }
      const unitNode = ancestor.closest<HTMLElement>("[data-quote-source]");
      if (!unitNode || !container.contains(unitNode)) {
        setSelectionQuote(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const viewRect = box.getBoundingClientRect();
      if (!rect.width && !rect.height) {
        setSelectionQuote(null);
        return;
      }
      const center = rect.left + rect.width / 2 - viewRect.left;
      const clampedX = Math.max(52, Math.min(viewRect.width - 52, center));
      // Keep the 28 px pill (translated -100% vertically) cleanly inside the viewport.
      const aboveTop = rect.top - viewRect.top - 8;
      const y =
        aboveTop >= 36 ? aboveTop : Math.min(viewRect.height - 16, rect.bottom - viewRect.top + 36);
      const speakerKind = unitNode.dataset.quoteSpeaker;
      setSelectionQuote({
        sourceId: unitNode.dataset.quoteSource!,
        speaker: speakerKind === "prompt" ? "You" : (replyActions?.speaker ?? "Assistant"),
        text,
        x: clampedX,
        y,
      });
    };
    const clearOnScroll = () => setSelectionQuote(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectionQuote(null);
    };
    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("mouseup", readSelection);
    document.addEventListener("keydown", onKey);
    const scrollerNode = scroller.current;
    scrollerNode?.addEventListener("scroll", clearOnScroll, { passive: true });
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("mouseup", readSelection);
      document.removeEventListener("keydown", onKey);
      scrollerNode?.removeEventListener("scroll", clearOnScroll);
    };
  }, [replyActions?.quote, replyActions?.speaker, agent]);

  const shownQuote = !agent && replyActions?.quote ? selectionQuote : null;

  // Brief accent wash when jumping back to a cited message via `reveal`.
  const [clearedReveal, setClearedReveal] = useState<number>();
  const citedFlash = reveal && reveal.nonce !== clearedReveal ? reveal.id : null;
  useEffect(() => {
    if (!reveal?.id) return;
    const nonce = reveal.nonce;
    const timer = setTimeout(() => setClearedReveal(nonce), 1300);
    return () => clearTimeout(timer);
  }, [reveal?.id, reveal?.nonce]);

  return (
    <OpenAgentContext.Provider value={setAgentId}>
      <ScheduleFactsContext.Provider value={scheduleFacts}>
        <div data-pending={!settled || undefined} {...stylex.props(styles.frame)}>
          {agents.length > 0 &&
            (agentsIn ? (
              createPortal(
                <AgentTabs
                  card
                  agents={agents}
                  open={agent ? agent.id : null}
                  onOpen={(id) => setAgentId(id)}
                />,
                agentsIn,
              )
            ) : (
              <AgentTabs
                agents={agents}
                open={agent ? agent.id : null}
                onOpen={(id) => setAgentId(id)}
              />
            ))}
          <div {...stylex.props(styles.body)}>
            {findOpen && !agent && (
              <FindBar
                inputRef={findInput}
                query={findQuery}
                options={findOptions}
                count={findCount}
                placeholder="Find in thread"
                reverseDefault
                onQuery={(next) => {
                  findJumpIntent.current = "first";
                  setFindQuery(next);
                }}
                onOptions={(next) => {
                  findJumpIntent.current = "first";
                  setFindOptions(next);
                }}
                onNext={() => syncThreadFind(true, findQuery, findOptions, "next")}
                onPrevious={() => syncThreadFind(true, findQuery, findOptions, "prev")}
                onClose={closeThreadFind}
              />
            )}
            <div inert={!!agent} {...stylex.props(styles.viewport)}>
              <div
                ref={scroller}
                // A scrolling region takes focus, so keys can scroll it. Focus in the
                // thread also gives [ and ] to its messages, not to hunks.
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                data-message-keys=""
                // The thread keeps its own place, by its units: a workspace
                // that shows again leaves its offset alone (KeepScroll).
                data-keeps-place=""
                {...slim(scrollerProps, "med-thread-scroller")}
              >
                <div {...stylex.props(styles.track)}>
                  <div
                    ref={content}
                    {...stylex.props(
                      styles.content,
                      column.thread,
                      snapshot.running && styles.gliding,
                      !settled && styles.unsettled,
                    )}
                    role="log"
                    aria-label="Session"
                    aria-live="polite"
                    aria-busy={snapshot.running}
                  >
                    <ThreadProbe probe={probe} />
                    {earlier ? (
                      <div {...stylex.props(styles.edge)}>
                        <button
                          type="button"
                          disabled={earlier.loading}
                          onClick={() => {
                            list.current?.record();
                            void earlier.load();
                          }}
                          {...stylex.props(styles.earlier)}
                        >
                          {earlier.loading
                            ? "Loading earlier work…"
                            : earlier.failed
                              ? "Earlier work did not load. Try again"
                              : "Load earlier work"}
                        </button>
                      </div>
                    ) : (
                      before
                    )}
                    <div ref={head} {...stylex.props(styles.space(above))} />
                    <RowOpen value={rows}>
                      <LatestReplyContext.Provider value={latestReply}>
                        {all.slice(start, end).map((unit, offset) => {
                          const at = start + offset;
                          const kind = "item" in unit ? unit.item.kind : undefined;
                          const quoteSource =
                            kind === "agent" || kind === "user" ? unit.key : undefined;
                          const flashed =
                            citedFlash !== null &&
                            (unit.key === citedFlash ||
                              ("item" in unit && unit.item.id === citedFlash));
                          return (
                            <div
                              key={unit.key}
                              ref={unitRef}
                              data-unit={unit.key}
                              data-quote-source={quoteSource}
                              data-quote-speaker={
                                kind === "user" ? "prompt" : kind === "agent" ? "reply" : undefined
                              }
                              data-cited-flash={flashed ? "" : undefined}
                              data-rise={appended.has(unit.key) ? "" : undefined}
                              data-message={isMessage(unit) ? unit.item.kind : undefined}
                              data-current={unit.key === current ? "" : undefined}
                              {...stylex.props(styles.unit)}
                            >
                              <UnitBody
                                unit={unit}
                                last={snapshot.running && at === count - 1}
                                final={"item" in unit && finals.has(unit.item.id)}
                                renderThread={renderThread}
                                onOpenLink={onOpenLink}
                                onWork={toggleWork}
                                onHold={holdUnit}
                              />
                            </div>
                          );
                        })}
                      </LatestReplyContext.Provider>
                    </RowOpen>
                    <div {...stylex.props(styles.space(below))} />
                    {snapshot.running ? (
                      <div {...stylex.props(rowStyles.row, styles.status)}>
                        <span {...stylex.props(rowStyles.icon)}>
                          <span {...stylex.props(motion.spinner)} />
                        </span>
                        <Shimmer on>{thinking ? "Thinking" : "Working"}</Shimmer>
                        {/* The view's one clock; a running call only spins. */}
                        <span {...stylex.props(styles.elapsed)}>
                          {turn.startedAt !== undefined && (
                            <Elapsed from={turn.startedAt} now={now} />
                          )}
                        </span>
                      </div>
                    ) : endMark ? (
                      <div {...stylex.props(styles.endMark)}>{endMark}</div>
                    ) : (
                      snapshot.items.length > 0 &&
                      // The last turn's own row says so when its work folds.
                      !folded &&
                      !waitingMessage && (
                        <div {...stylex.props(styles.done)}>
                          <span {...stylex.props(styles.rule)} />
                          {worked(took, turn.toolCalls)}
                          <span {...stylex.props(styles.rule)} />
                        </div>
                      )
                    )}
                    {recap && !snapshot.running && (
                      <TurnRecap
                        {...recap}
                        onDismiss={() => {
                          recap.onDismiss();
                          // The recap leaves sight; the thread keeps the focus.
                          scroller.current?.focus({ preventScroll: true });
                        }}
                      />
                    )}
                    {footer !== undefined && (
                      <div ref={spacer} aria-hidden="true" style={{ height: room }} />
                    )}
                  </div>
                </div>
              </div>
              {!agent && earlierLoading && showLoadingEarlier && (
                <div
                  role="status"
                  data-loading-earlier=""
                  {...stylex.props(floating.pill, styles.loadingPill)}
                >
                  <span {...stylex.props(motion.spinner)} />
                  <span>Loading earlier work…</span>
                </div>
              )}
              {!agent && places.length > 1 && (
                <PlacePill
                  scroller={scroller}
                  places={places}
                  at={placeAt}
                  hidden={earlierLoading && showLoadingEarlier}
                />
              )}
              {!atBottom && (
                <button
                  type="button"
                  onClick={() => list.current?.toEnd(true)}
                  {...stylex.props(
                    floating.pill,
                    floating.button,
                    floating.withIcon,
                    styles.latest,
                    footer !== undefined && styles.above(room + 6),
                  )}
                >
                  <span {...stylex.props(floating.icon)}>
                    <Icon name="arrowDown" size={12} />
                  </span>
                  Latest
                </button>
              )}
              {shownQuote && replyActions?.quote && (
                <button
                  type="button"
                  data-quote-popover=""
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    replyActions.quote!({
                      sourceId: shownQuote.sourceId,
                      speaker: shownQuote.speaker,
                      text: shownQuote.text,
                    });
                    window.getSelection()?.removeAllRanges();
                    setSelectionQuote(null);
                  }}
                  {...stylex.props(
                    floating.pill,
                    floating.button,
                    floating.withIcon,
                    styles.quotePopover,
                    styles.quoteAt(shownQuote.x, shownQuote.y),
                  )}
                >
                  <span {...stylex.props(floating.icon)}>
                    <Icon name="quote" size={12} />
                  </span>
                  Quote
                </button>
              )}
            </div>
            {(() => {
              const docks = (
                <div inert={!!agent} {...stylex.props(styles.docks)}>
                  {(() => {
                    const dock = (
                      <BackgroundDock
                        items={snapshot.items}
                        now={now}
                        card={!!backgroundIn}
                        // An agent task opens its thread; a shell's call shows in the thread.
                        onShow={(id) =>
                          agents.some((item) => item.id === id) ? setAgentId(id) : showCall(id)
                        }
                      />
                    );
                    return backgroundIn ? createPortal(dock, backgroundIn) : dock;
                  })()}
                  {snapshot.plan.length > 0 && !recap && <PlanDock entries={snapshot.plan} />}
                </div>
              );
              if (footer === undefined) return docks;
              // The docks and the message box float over the thread's foot,
              // clear of its scroll bar.
              return (
                <div ref={measureFooter} data-thread-footer="" {...stylex.props(styles.footer)}>
                  {docks}
                  {footer}
                </div>
              );
            })()}
            {agent && (
              <AgentView
                agent={agent}
                now={now}
                onClose={closeAgent}
                onOpenLink={onOpenLink}
                room={footer !== undefined ? room : 0}
              />
            )}
          </div>
        </div>
      </ScheduleFactsContext.Provider>
    </OpenAgentContext.Provider>
  );
}

/** A long line for the widest prompt bubble. */
const PROBE_LINE = "Probe ".repeat(80);

/** Hidden samples of the thread's parts, from which the height estimates
 * read the current theme's fonts, line heights, and margins. */
function ThreadProbe({ probe }: { probe: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={probe} aria-hidden="true" {...stylex.props(styles.probe)}>
      <div data-probe="unit" {...stylex.props(styles.unit)} />
      <div data-probe="reply" className="med-md-prose med-session-prose">
        <div className="med-md-block">
          <p data-probe="p">
            Probe <strong data-probe="strong">probe</strong> <em data-probe="em">probe</em>{" "}
            <code data-probe="code">probe</code>
          </p>
        </div>
        <div className="med-md-block">
          <p data-probe="pweb">
            <span data-probe="web" className="med-web-link">
              <span className="med-web-link-lead">
                <span className="med-web-link-icon" />
                <span data-probe="webText">probe</span>
              </span>
            </span>
          </p>
        </div>
        <div className="med-md-block">
          <p data-probe="pcode">
            <code>Probe</code>
          </p>
        </div>
        <div className="med-md-block">
          <h2 data-probe="h">Probe</h2>
        </div>
        <div className="med-md-block">
          <h4 data-probe="h4">Probe</h4>
        </div>
        <div className="med-md-block">
          <ul data-probe="ul">
            <li data-probe="li">Probe</li>
          </ul>
        </div>
        <div className="med-md-block">
          <ul>
            <li>
              <p data-probe="lip">Probe</p>
            </li>
          </ul>
        </div>
        <div className="med-md-block">
          <pre data-probe="pre1">
            <code>Probe</code>
          </pre>
        </div>
        <div className="med-md-block">
          <pre data-probe="pre3">
            <code>{"Probe\nProbe\nProbe"}</code>
          </pre>
        </div>
        <div className="med-md-block">
          <blockquote data-probe="quote">
            <p>Probe</p>
          </blockquote>
        </div>
        <div className="med-md-block">
          <hr data-probe="hr" />
        </div>
        <div className="med-md-block">
          <table data-probe="table">
            <thead>
              <tr>
                <th data-probe="th">Probe</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-probe="td">Probe</td>
              </tr>
            </tbody>
          </table>
        </div>
        {/* The last block loses its bottom margin; the samples above keep theirs. */}
        <div className="med-md-block">
          <p>Probe</p>
        </div>
      </div>
      <div data-probe="bar" {...stylex.props(styles.replyBar)}>
        <span {...stylex.props(styles.replyAction)}>Probe</span>
      </div>
      <div data-probe="user" {...stylex.props(styles.userRow)}>
        <div data-probe="bubble" {...stylex.props(styles.user)}>
          <p data-probe="userText" {...stylex.props(styles.userText)}>
            {PROBE_LINE}
          </p>
          <blockquote
            data-probe="userQuote"
            {...stylex.props(styles.userText, styles.userQuote, styles.userNext)}
          >
            {PROBE_LINE}
          </blockquote>
        </div>
      </div>
      <button type="button" tabIndex={-1} data-probe="row" {...stylex.props(rowStyles.row)}>
        Probe
      </button>
      <button
        type="button"
        tabIndex={-1}
        data-probe="compaction"
        {...stylex.props(styles.compaction)}
      >
        Probe
      </button>
      <div data-probe="diff" {...stylex.props(styles.probeCode)}>
        Probe
      </div>
    </div>
  );
}

const sendingPulse = stylex.keyframes({ from: { opacity: 0.35 }, to: { opacity: 1 } });
const latestRise = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(6px)" },
  to: { opacity: 1, transform: "translateY(0)" },
});
const agentSlide = stylex.keyframes({
  from: { opacity: 0, transform: "translateX(10px)" },
  to: { opacity: 1, transform: "translateX(0)" },
});
const quotePop = stylex.keyframes({
  from: { opacity: 0, transform: "translate(-50%, calc(-100% + 4px)) scale(0.96)" },
  to: { opacity: 1, transform: "translate(-50%, -100%) scale(1)" },
});
const styles = stylex.create({
  docks: { display: "contents" },
  // Over the thread's foot: a soft fade, then the docks and the message box on
  // the canvas. It leaves the scroll bar's column to the thread.
  footer: {
    position: "absolute",
    zIndex: 3,
    bottom: 0,
    left: 0,
    // The scroll bar's width (.med-slim-scroll in SessionThread.css).
    right: 12,
    display: "flex",
    flexDirection: "column",
    paddingTop: 28,
    pointerEvents: "none",
    backgroundImage: `linear-gradient(to bottom, transparent, ${tokens.canvas} 26px)`,
  },
  agentView: {
    position: "absolute",
    inset: 0,
    zIndex: 2,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    backgroundColor: tokens.canvas,
    animationName: { default: agentSlide, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "180ms",
    animationTimingFunction: tokens.easeOut,
  },
  agentBar: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    height: tokens.bar,
    boxSizing: "border-box",
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 12.5,
  },
  agentBack: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    height: 26,
    paddingInline: 7,
    borderWidth: 0,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: tokens.ui,
    fontSize: 12,
    fontWeight: 500,
    cursor: "pointer",
    flexShrink: 0,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  agentSep: { color: tokens.faint, fontSize: 12, flexShrink: 0 },
  agentMark: { display: "inline-flex", color: tokens.accent, flexShrink: 0 },
  agentTitle: {
    flex: "1",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.text,
    fontWeight: 500,
  },
  agentState: {
    flexShrink: 0,
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 999,
    backgroundColor: tokens.fill,
    color: tokens.muted,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
  },
  agentWorking: { backgroundColor: tokens.accentSoft, color: tokens.accent },
  agentFailed: {
    backgroundColor: `color-mix(in srgb, ${tokens.red} 14%, transparent)`,
    color: tokens.red,
  },
  tabs: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
    height: tokens.bar,
    boxSizing: "border-box",
    paddingInline: 10,
    overflowX: "auto",
    scrollbarWidth: "none",
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  tab: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    flexShrink: 0,
    maxWidth: 200,
    height: 24,
    paddingInline: 8,
    borderWidth: 0,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: tokens.ui,
    fontSize: 12,
    whiteSpace: "nowrap",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  tabOpen: { backgroundColor: tokens.fill, color: tokens.text, fontWeight: 500 },
  // The list in the side panel's card: a row for each, as the card's other rows.
  tabRows: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    maxHeight: 300,
    marginInline: -6,
    overflowY: "auto",
    scrollbarWidth: "thin",
    outline: "none",
  },
  tabRow: { maxWidth: "none", width: "100%", height: 26, paddingInline: 6, gap: 8, fontSize: 12.5 },
  tabState: {
    marginInlineStart: "auto",
    flexShrink: 0,
    color: tokens.faint,
    fontSize: 11.5,
    fontWeight: 400,
  },
  tabMark: { display: "inline-flex", flexShrink: 0, color: tokens.faint },
  tabLabel: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  agentEmpty: { margin: 0, color: tokens.faint, fontSize: 12.5 },
  frame: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    height: "100%",
  },
  /** The thread, its docks, and an open subagent over them. */
  body: {
    position: "relative",
    flex: "1",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  viewport: {
    position: "relative",
    flex: "1",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  scroller: {
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    overflowX: "hidden",
    // The thread keeps its own anchor; see SessionThread.
    overflowAnchor: "none",
    overscrollBehavior: "contain",
  },
  // The text's edge: each reply, tool row, and card's text keeps to it, and
  // cards, prompts, and the message box reach 10 pixels past it, as the
  // cards in Settings do.
  content: {
    position: "relative",
    paddingBlock: 20,
    paddingInline: 22,
  },
  // The content's glide moves it with a transform, which would also make the
  // scroller's scroll area taller and feed the next follow. The track clips
  // it vertically; unlike hidden, clip does not make a scroll container.
  track: { overflowY: "clip" },
  // While the agent works, the content keeps its own compositor layer, so
  // each glide (thread-glide.ts) starts without painting the thread again.
  gliding: { willChange: "transform" },
  unsettled: { visibility: "hidden" },
  edge: { display: "flex", justifyContent: "center", paddingBottom: 6 },
  space: (height: number) => ({ height }),
  probe: {
    position: "absolute",
    top: 0,
    insetInline: 22,
    height: 0,
    overflow: "hidden",
    visibility: "hidden",
    pointerEvents: "none",
  },
  probeCode: { fontFamily: tokens.code, fontSize: 11.5, lineHeight: "18px" },
  earlier: {
    marginBlock: 4,
    paddingBlock: 4,
    paddingInline: 10,
    borderWidth: 0,
    borderRadius: 999,
    backgroundColor: { default: tokens.fill, ":hover:not(:disabled)": tokens.fillStrong },
    color: { default: tokens.muted, ":hover:not(:disabled)": tokens.text },
    fontFamily: tokens.ui,
    fontSize: 11.5,
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  // A unit holds its children's margins, so its height is all of its space.
  unit: { position: "relative", display: "flow-root", minWidth: 0, paddingBottom: 6 },
  nestedUnit: { minWidth: 0 },
  replyBar: { display: "flex", alignItems: "center", gap: 2, marginTop: 4, marginInline: -6 },
  replyAction: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    height: 24,
    minWidth: 24,
    justifyContent: "center",
    paddingInline: 6,
    borderWidth: 0,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    color: { default: tokens.faint, ":hover": tokens.text, ":disabled": tokens.faint },
    fontFamily: tokens.ui,
    fontSize: 11.5,
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    transitionProperty: "background-color, color",
    transitionDuration: "120ms",
  },
  replyPinned: { color: { default: tokens.accent, ":hover": tokens.accent } },
  replyTime: {
    marginInlineStart: 6,
    color: tokens.faint,
    fontFamily: tokens.ui,
    fontSize: 11.5,
    whiteSpace: "nowrap",
  },
  replyFailed: {
    marginInlineStart: 6,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.red,
    fontFamily: tokens.ui,
    fontSize: 11.5,
  },
  // Beside the prompt's bubble, at its last line, off the text.
  promptActions: {
    position: "absolute",
    right: "100%",
    bottom: 4,
    marginInlineEnd: 4,
  },
  userRow: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: 4,
    marginBlock: 10,
  },
  // Its text ends at the thread's edge; the bubble reaches past it while
  // leaving room on the left for the copy/fork action buttons on narrow panes.
  user: {
    position: "relative",
    maxWidth: "min(86%, calc(100% - 28px))",
    marginInlineEnd: -10,
    paddingBlock: 9,
    paddingInline: 10,
    borderRadius: `calc(12px * ${tokens.round})`,
    backgroundColor: tokens.fill,
    color: tokens.text,
  },
  userText: {
    margin: 0,
    fontFamily: "var(--med-font-prose)",
    fontSize: "var(--med-thread-size, 14.5px)",
    lineHeight: 1.6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  // Quoted lines, as Claude shows a reply to its own words.
  userQuote: {
    marginInline: 0,
    paddingInlineStart: 10,
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: tokens.lineStrong,
    color: tokens.muted,
  },
  userNext: { marginTop: 8 },
  // The text's own size, so a fold's height counts its lines (lh).
  promptBody: { fontSize: "var(--med-thread-size, 14.5px)", lineHeight: 1.6 },
  promptFolded: (maxHeight: string) => ({
    maxHeight,
    overflow: "hidden",
    maskImage: "linear-gradient(to bottom, #000 calc(100% - 2lh), transparent)",
  }),
  // Its 24 pixels are PROMPT_TOGGLE in thread-heights.ts.
  promptToggle: {
    display: "block",
    height: 20,
    marginTop: 4,
    padding: 0,
    borderWidth: 0,
    borderRadius: `calc(4px * ${tokens.round})`,
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: tokens.ui,
    fontSize: 12,
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  comment: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    marginBlockStart: { default: 0, ":not(:first-child)": 8 },
  },
  commentAnswer: {
    display: "-webkit-box",
    marginBlock: 2,
    overflow: "hidden",
    fontSize: 13,
    lineHeight: 1.5,
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
  },
  commentPlace: {
    overflow: "hidden",
    color: tokens.muted,
    fontFamily: tokens.code,
    fontSize: 11.5,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  queued: { color: tokens.faint, fontSize: 11 },
  // The dot sits on the label's first line, also when the label wraps: a
  // fixed line height (the 14 px of `normal` at 11 px), and a top margin of
  // (14 − 6) / 2 on the 6 px dot.
  delivery: {
    display: "flex",
    alignItems: "flex-start",
    gap: 6,
    maxWidth: "86%",
    color: tokens.faint,
    fontSize: 11,
    lineHeight: "14px",
    textAlign: "right",
  },
  deliveryFailed: { color: tokens.red },
  pendingDot: {
    width: 6,
    height: 6,
    flexShrink: 0,
    marginTop: 4,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
  },
  sendingDot: {
    backgroundColor: tokens.faint,
    animationName: { default: sendingPulse, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "900ms",
    animationIterationCount: "infinite",
    animationDirection: "alternate",
  },
  deliveryAction: {
    padding: 0,
    borderWidth: 0,
    borderRadius: `calc(4px * ${tokens.round})`,
    backgroundColor: "transparent",
    color: { default: tokens.text, ":hover": tokens.accent },
    font: "inherit",
    textDecoration: "underline",
    textUnderlineOffset: 2,
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  verb: { color: tokens.text, fontWeight: 500 },
  thought: {
    color: { default: tokens.faint, ":hover:not(:disabled)": tokens.muted },
    cursor: { default: "pointer", ":disabled": "default" },
  },
  thoughtText: {
    margin: 0,
    marginInlineStart: 24,
    marginBlock: 4,
    color: tokens.muted,
    fontSize: 12.5,
    lineHeight: 1.6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  groupHead: {
    cursor: "pointer",
    color: { default: tokens.muted, ":hover": tokens.text },
  },
  work: {
    gap: 6,
    color: { default: tokens.faint, ":hover": tokens.muted },
    fontSize: 11.5,
    fontVariantNumeric: "tabular-nums",
  },
  groupFailed: { color: tokens.red, fontSize: 11.5 },
  group: { display: "flex", flexDirection: "column", paddingInlineStart: 12 },
  chevron: {
    display: "flex",
    color: tokens.faint,
    transform: "rotate(-90deg)",
    transitionProperty: "transform",
    transitionDuration: "150ms",
    transitionTimingFunction: tokens.easeOut,
  },
  chevronOpen: { transform: "rotate(0deg)" },
  chevronUp: { transform: "rotate(180deg)" },
  notice: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minHeight: 28,
    color: tokens.warning,
    fontSize: 12.5,
  },
  noticeError: { color: tokens.red },
  scheduledRun: { color: tokens.muted, minWidth: 0 },
  runTitle: { flexShrink: 0, whiteSpace: "nowrap" },
  runPrompt: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  noticeDetail: { color: tokens.faint },
  compaction: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "100%",
    marginBlock: 8,
    padding: 0,
    borderWidth: 0,
    borderRadius: `calc(4px * ${tokens.round})`,
    backgroundColor: "transparent",
    color: { default: tokens.faint, ":hover:not(:disabled)": tokens.muted },
    fontFamily: tokens.ui,
    fontSize: 11.5,
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  rule: { flex: "1", height: 1, backgroundColor: tokens.line },
  status: { color: tokens.muted, marginTop: 4 },
  elapsed: { color: tokens.faint, fontVariantNumeric: "tabular-nums" },
  endMark: { marginTop: 14 },
  done: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    marginTop: 14,
    color: tokens.faint,
    fontSize: 11.5,
    fontVariantNumeric: "tabular-nums",
  },
  above: (bottom: number) => ({ bottom }),
  quoteAt: (left: number, top: number) => ({ left, top }),
  // Floating pills share one look (floating, session-styles.ts); these place them.
  loadingPill: {
    position: "absolute",
    top: 10,
    insetInline: 0,
    marginInline: "auto",
    zIndex: 2,
    gap: 7,
    width: "fit-content",
    color: tokens.muted,
    fontWeight: 400,
    pointerEvents: "none",
  },
  latest: {
    position: "absolute",
    insetInline: 0,
    bottom: 12,
    marginInline: "auto",
    width: "fit-content",
    zIndex: 4,
    animationName: { default: latestRise, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "160ms",
    animationTimingFunction: tokens.easeOut,
  },
  quotePopover: {
    position: "absolute",
    zIndex: 6,
    transform: "translate(-50%, -100%)",
    animationName: { default: quotePop, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "140ms",
    animationTimingFunction: tokens.easeOut,
  },
  plan: {
    flexShrink: 0,
    marginInline: 12,
    marginBottom: 10,
    paddingInline: 10,
    paddingBlock: 2,
    borderRadius: `calc(10px * ${tokens.round})`,
    backgroundColor: tokens.canvas,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  planHead: { cursor: "pointer", gap: 8 },
  planCount: { color: tokens.faint, fontVariantNumeric: "tabular-nums" },
  planCurrent: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.muted,
  },
  grow: { flex: "1" },
  planList: {
    listStyle: "none",
    margin: 0,
    paddingTop: 0,
    paddingBottom: 8,
    paddingInline: 0,
    display: "flex",
    flexDirection: "column",
    gap: 3,
    fontSize: 12.5,
    lineHeight: 1.5,
  },
  planEntry: { display: "flex", gap: 8, color: tokens.muted },
  planDone: {
    color: tokens.faint,
    textDecoration: "line-through",
    textDecorationColor: tokens.lineStrong,
  },
  planActive: { color: tokens.text },
  planMark: { width: 16, flexShrink: 0, textAlign: "center", color: tokens.accent, fontSize: 11 },
});
