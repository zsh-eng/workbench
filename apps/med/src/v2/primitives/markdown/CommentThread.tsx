import { replyKey, type DocumentDrafts } from "@/v2/behaviors/document-drafts";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { plainWords } from "@/v2/behaviors/document-page";
import { promptMarkdown } from "@/v2/behaviors/markdown";
import {
  anchorText,
  type CommentMessage,
  type CommentThread,
} from "@/v2/behaviors/markdown-comments";
import { focusWhenShown } from "@/v2/effects/focus";
import { IconButton } from "@/v2/primitives/controls";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, radius, tokens } from "@/v2/theme/tokens.stylex";

/** An agent's mark before its name. A person has none. */
const agentIcon = (author: string): V2IconName | undefined =>
  /claude/i.test(author) ? "sparkle" : /codex/i.test(author) ? "codex" : undefined;

/** Who wrote a message, and when. */
function Head({ message }: { message: CommentMessage }) {
  const icon = agentIcon(message.author);
  return (
    <>
      {icon && <V2Icon name={icon} size={12} xstyle={styles.agent} />}
      <span {...stylex.props(styles.author)}>{message.author || "Comment"}</span>
      {message.at && <span {...stylex.props(text.num, styles.time)}>{message.at}</span>}
    </>
  );
}

/**
 * A message's words: plain text, or Markdown when it holds some. Find in the
 * page reads a thread's words only (`data-find-words`): not a name or a time.
 */
function Body({ body }: { body: string }) {
  const markdown = promptMarkdown(body);
  return markdown === undefined ? (
    <div data-find-words {...stylex.props(styles.body)}>
      {body}
    </div>
  ) : (
    <div data-find-words {...stylex.props(styles.bodyMarkdown)}>
      <MarkdownSurface markdown={markdown} kind="reply" />
    </div>
  );
}

export interface CommentThreadProps {
  drafts?: DocumentDrafts;
  thread: CommentThread;
  /** The thread is open: all its messages, and a line to reply. */
  active: boolean;
  /** The thread closed just now: its line takes the focus back. */
  takesFocus?: boolean;
  /** Find opened the thread for a match: the focus stays in the find bar. */
  found?: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** The focus left the line that took it back. */
  onFocusLeft?: () => void;
  /** Without these the thread is read only. */
  onReply?: (id: string, body: string) => void;
  onResolve?: (id: string, resolved: boolean) => void;
}

/**
 * One comment thread beside its words. Closed, it is type: a name, a time,
 * the start of the first message. Open, it is a raised card with every
 * message and a reply line. A resolved thread is one quiet line.
 */
export function CommentThreadView({
  thread,
  drafts,
  active,
  takesFocus = false,
  found = false,
  onOpen,
  onClose,
  onFocusLeft,
  onReply,
  onResolve,
}: CommentThreadProps) {
  const [draft, setText] = useState(() => drafts?.reply(replyKey(thread)) ?? "");
  const setDraft = (text: string) => {
    setText(text);
    drafts?.editReply(replyKey(thread), text);
  };
  const first = thread.messages[0];
  const replies = thread.messages.length - 1;
  const about =
    thread.words ??
    thread.anchor?.path ??
    (thread.place === "detached" ? "words that are gone" : "the block");

  if (!active)
    return (
      <button
        type="button"
        ref={takesFocus ? focusWhenShown : undefined}
        data-comment-thread={thread.id}
        aria-expanded={false}
        onBlur={takesFocus ? onFocusLeft : undefined}
        onClick={() => onOpen(thread.id)}
        {...stylex.props(styles.closed, thread.resolved && styles.closedResolved)}
      >
        {thread.resolved ? (
          <span {...stylex.props(styles.resolvedLine)}>
            <V2Icon name="check" size={13} />
            Resolved · {thread.messages.length}{" "}
            {thread.messages.length === 1 ? "message" : "messages"}
          </span>
        ) : (
          <>
            <span {...stylex.props(styles.head)}>{first && <Head message={first} />}</span>
            <span data-find-words {...stylex.props(styles.preview, styles.previewNarrow)}>
              {first && plainWords(first.body)}
            </span>
            {replies > 0 && (
              <span {...stylex.props(styles.replies)}>
                {replies} {replies === 1 ? "reply" : "replies"}
              </span>
            )}
          </>
        )}
      </button>
    );

  const send = () => {
    const body = draft.trim();
    if (!body || !onReply) return;
    onReply(thread.id, body);
    setDraft("");
  };
  return (
    // The open thread takes the focus, so Escape closes it from anywhere in
    // it, and the next Tab is its first control.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={found ? undefined : focusWhenShown}
      role="group"
      tabIndex={-1}
      data-comment-thread={thread.id}
      data-active="true"
      aria-label={`Comment thread on: ${about}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || composing(event.nativeEvent)) return;
        event.stopPropagation();
        onClose();
      }}
      {...stylex.props(styles.card)}
    >
      <div {...stylex.props(styles.messages)}>
        {thread.anchor && (
          <div {...stylex.props(text.mono, text.truncate, styles.anchor)}>
            {anchorText(thread.anchor)}
          </div>
        )}
        {thread.quote && (
          <pre data-find-words {...stylex.props(text.mono, styles.quote)}>
            {thread.quote}
          </pre>
        )}
        {thread.messages.map((message, at) => (
          // A thread only grows at its end: a message keeps its place.
          // oxlint-disable-next-line react/no-array-index-key
          <div key={at} data-slot="comment-message">
            <div {...stylex.props(styles.head)}>
              <Head message={message} />
              {at === 0 && (
                <span {...stylex.props(styles.tools)}>
                  {onResolve && (
                    <IconButton
                      aria-label={thread.resolved ? "Open the thread again" : "Resolve the thread"}
                      onClick={() => onResolve(thread.id, !thread.resolved)}
                      active={thread.resolved}
                    >
                      <V2Icon name="check" size={13} />
                    </IconButton>
                  )}
                  <IconButton aria-label="Close the thread" keys="Esc" onClick={onClose}>
                    <V2Icon name="x" size={13} />
                  </IconButton>
                </span>
              )}
            </div>
            <Body body={message.body} />
          </div>
        ))}
      </div>
      {onReply && (
        <div {...stylex.props(styles.replyLine)}>
          <input
            type="text"
            value={draft}
            aria-label="Reply to this thread"
            placeholder={thread.resolved ? "Reply to open it again…" : "Reply…"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || composing(event.nativeEvent)) return;
              // No key press follows: the focus can go to a line, and Enter would open it.
              event.preventDefault();
              send();
            }}
            {...stylex.props(styles.replyInput)}
          />
          <IconButton
            aria-label="Send the reply"
            keys="↵"
            shape="pill"
            disabled={!draft.trim()}
            onClick={send}
            xstyle={[styles.send, draft.trim() !== "" && styles.sendReady]}
          >
            <V2Icon name="arrow-up" size={13} />
          </IconButton>
        </div>
      )}
    </div>
  );
}

/**
 * The way to a comment on the words that the reader selected: one line in
 * the margin. When the file cannot hold a comment on them, the line says why.
 */
export function CommentStart({ refused, onStart }: { refused?: string; onStart: () => void }) {
  if (refused)
    return (
      <div data-slot="comment-refused" {...stylex.props(styles.startRefused)}>
        {refused}
      </div>
    );
  return (
    <button
      type="button"
      data-slot="comment-start"
      // The selection stays while the pointer is down on the line.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onStart}
      {...stylex.props(styles.closed, styles.start)}
    >
      <V2Icon name="plus" size={13} />
      Comment
    </button>
  );
}

/**
 * A comment that is not in the file yet: the selected words, and a line to
 * write the first message. `refused` says why the file cannot hold it.
 */
export function CommentDraft({
  words,
  code = false,
  label = "Comment on the selected words",
  initialText = "",
  onDraft,
  locked,
  refused,
  onSend,
  onCancel,
}: {
  words: string;
  /** The words are lines of code: they keep their spaces and their type. */
  code?: boolean;
  /** The name of the line to write on, for a reader that does not see it. */
  label?: string;
  refused?: string;
  onSend: (body: string) => void;
  initialText?: string;
  onDraft?: (text: string) => void;
  locked?: boolean;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialText);
  const send = () => {
    const body = draft.trim();
    if (body && !locked) onSend(body);
  };
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="group"
      data-slot="comment-draft"
      aria-label="New comment"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || composing(event.nativeEvent)) return;
        event.stopPropagation();
        onCancel();
      }}
      {...stylex.props(styles.card)}
    >
      <div {...stylex.props(styles.messages, styles.draftWords)}>
        <div
          {...stylex.props(
            styles.preview,
            styles.wordsQuote,
            code && text.mono,
            code && styles.code,
          )}
        >
          {code ? words : words.trim()}
        </div>
        {refused && (
          <div role="alert" {...stylex.props(styles.refused)}>
            {refused}
          </div>
        )}
      </div>
      <div {...stylex.props(styles.replyLine)}>
        <input
          ref={initialText ? undefined : focusWhenShown}
          type="text"
          value={draft}
          aria-label={label}
          placeholder="Comment…"
          onChange={(event) => {
            setDraft(event.target.value);
            onDraft?.(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || composing(event.nativeEvent)) return;
            // No key press follows: the focus can go to a line, and Enter would open it.
            event.preventDefault();
            send();
          }}
          {...stylex.props(styles.replyInput)}
        />
        <IconButton
          aria-label="Discard comment draft"
          keys="Escape"
          shape="pill"
          onClick={onCancel}
          xstyle={styles.draftAction}
        >
          <V2Icon name="x" size={13} />
        </IconButton>
        <IconButton
          aria-label="Add the comment"
          keys="↵"
          shape="pill"
          disabled={locked || !draft.trim()}
          onClick={send}
          xstyle={[
            styles.send,
            styles.draftAction,
            !locked && draft.trim() !== "" && styles.sendReady,
          ]}
        >
          <V2Icon name="arrow-up" size={13} />
        </IconButton>
      </div>
    </div>
  );
}

// The page is narrow when the margin has no room beside the text: the same
// measure as `DocumentView`, whose scroller is the container.
const narrow = "@container (max-width: 915px)";

const styles = stylex.create({
  // Closed: type on the page, no surface. The whole of it opens the thread.
  closed: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: 2,
    width: "100%",
    paddingBlock: 6,
    // Under a block, the line starts at the text's left edge.
    paddingInline: { default: 16, [narrow]: 0 },
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: {
      default: "transparent",
      ":hover": { default: tokens.fill, [narrow]: "transparent" },
    },
    color: tokens.text,
    fontFamily: "inherit",
    textAlign: "left",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    transitionProperty: "background-color",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
  },
  closedResolved: { color: tokens.faint },
  // The line that starts a comment: an icon and a word, as quiet as a closed thread.
  start: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 32,
    fontSize: 13,
    color: { default: tokens.muted, ":hover": tokens.text },
  },
  startRefused: {
    paddingBlock: 6,
    paddingInline: { default: 16, [narrow]: 0 },
    fontSize: 13,
    lineHeight: "20px",
    color: tokens.faint,
  },
  draftWords: { gap: 8, paddingBottom: 12 },
  // The words that the comment is about, with a mark's line at their side.
  wordsQuote: {
    WebkitLineClamp: 2,
    paddingLeft: 10,
    borderLeftWidth: 2,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.markOn,
  },
  code: { fontSize: 12, lineHeight: "19px", whiteSpace: "pre", overflowWrap: "normal" },
  refused: { fontSize: 12.5, lineHeight: "19px", color: tokens.red },
  resolvedLine: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minHeight: 24,
    fontSize: 13,
  },
  head: {
    display: "flex",
    alignItems: "center",
    gap: 7,
    minHeight: 20,
    fontSize: 13,
    lineHeight: "20px",
  },
  agent: { flexShrink: 0, color: tokens.muted },
  author: { fontWeight: 560 },
  time: { fontSize: 12, color: tokens.faint },
  preview: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    overflow: "hidden",
    fontSize: 13.5,
    lineHeight: "21px",
    color: tokens.muted,
    overflowWrap: "anywhere",
  },
  // Under a block in a narrow page, a closed thread is its name and one line.
  previewNarrow: { WebkitLineClamp: { default: 3, [narrow]: 1 } },
  replies: {
    display: { default: "block", [narrow]: "none" },
    fontSize: 12,
    lineHeight: "20px",
    color: tokens.faint,
  },

  // Open: the composer's surface, at a card's size.
  card: {
    borderRadius: radius.md,
    backgroundColor: tokens.raised,
    boxShadow: tokens.shadowComposer,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 1,
  },
  messages: {
    display: "flex",
    flexDirection: "column",
    gap: 14,
    paddingBlock: 14,
    paddingInline: 16,
  },
  tools: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    marginBlock: -3,
    marginLeft: "auto",
    marginRight: -6,
  },
  body: {
    marginTop: 2,
    fontSize: 13.5,
    lineHeight: "21px",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  bodyMarkdown: { marginTop: 2 },
  // A comment on a line of code: where the line is, and the line.
  anchor: { fontSize: 11.5, lineHeight: "18px", color: tokens.faint },
  quote: {
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: radius.xs,
    backgroundColor: tokens.codeBg,
    fontSize: 12,
    lineHeight: 1.55,
    overflowX: "auto",
  },
  replyLine: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingLeft: 16,
    paddingRight: 8,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  replyInput: {
    flex: "1",
    minWidth: 0,
    height: 44,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: "inherit",
    fontSize: 13.5,
    outline: "none",
    "::placeholder": { color: tokens.faint },
  },
  draftAction: {
    flexShrink: 0,
    minWidth: { default: 28, "@media (pointer: coarse)": 40 },
    minHeight: { default: 28, "@media (pointer: coarse)": 40 },
  },
  send: {
    flexShrink: 0,
    backgroundColor: tokens.fillStrong,
    color: tokens.faint,
    opacity: 1,
  },
  sendReady: { backgroundColor: tokens.text, color: tokens.canvas },
});
