import { useCommentSave, type CommentSave } from "@/v2/primitives/comments/use-comment-save";
import * as stylex from "@stylexjs/stylex";
import { useState, type ReactNode } from "react";
import type {
  AgentCommentThread,
  CommentReply,
  GitHubCommentThread,
} from "@/v2/behaviors/comments";
import { focusOnMount } from "@/v2/effects/focus";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { commentCard } from "@/v2/theme/markers.stylex";
import { ease, font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * The frame that a note for the agent and a GitHub comment thread share: the
 * folded line, the open card with its messages and tools, the reply line, and
 * the fold state. The two cards in `CommentCards.tsx` say what goes in it.
 */

type Tone = "agent" | "github";
type ThreadState = AgentCommentThread["status"] | GitHubCommentThread["state"];

const SLOT = { agent: "agent-comment", github: "github-comment" } as const;

/** What the first message says about the thread, after its time. */
const STATE_STAMP: Partial<Record<ThreadState, { label: string; look?: "accent" | "warning" }>> = {
  draft: { label: "· Draft" },
  sent: { label: "· Sent", look: "accent" },
  pending: { label: "· Pending", look: "warning" },
  outdated: { label: "· Outdated" },
  resolved: { label: "· Resolved" },
};

/** A folded thread: one line that opens it again, and an action after the line. */
export function FoldedThread({
  tone,
  state,
  onUnfold,
  action,
  children,
}: {
  tone: Tone;
  state: ThreadState;
  onUnfold: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-slot={SLOT[tone]}
      data-state={state}
      data-folded="true"
      {...stylex.props(
        styles.foldedBar,
        tone === "agent" ? styles.foldedBarAgent : styles.foldedBarGitHub,
      )}
    >
      <button
        type="button"
        data-slot="fold-thread"
        aria-expanded={false}
        onClick={onUnfold}
        {...stylex.props(styles.foldedToggle)}
      >
        {children}
      </button>
      {action}
    </div>
  );
}

interface ThreadTool {
  label: string;
  onToggle: () => void;
}

/**
 * An open thread: the card, the messages, and what the card adds below them.
 * The first message carries the thread's state and its tools, which show
 * while the card has the pointer or the focus. With `summary`, the card's
 * head is the folded thread's line: the same wide target folds it again, in
 * the same place.
 */
export function OpenThread({
  tone,
  state,
  summary,
  replies,
  reply,
  resolve,
  onFold,
  children,
}: {
  tone: Tone;
  state: ThreadState;
  /** What the folded line says, for a thread that folds by itself (a resolved one). */
  summary?: ReactNode;
  replies: readonly CommentReply[];
  reply: ThreadTool | null;
  resolve: ThreadTool | null;
  onFold: () => void;
  children: ReactNode;
}) {
  const agent = tone === "agent";
  const stamp = STATE_STAMP[state];
  return (
    <div
      data-slot={SLOT[tone]}
      data-state={state}
      data-folded="false"
      {...stylex.props(styles.card, agent ? styles.agentCard : styles.gitHubCard, commentCard)}
    >
      {summary && (
        <button
          type="button"
          data-slot="fold-thread"
          aria-expanded={true}
          onClick={onFold}
          {...stylex.props(
            styles.foldedToggle,
            styles.summary,
            agent ? styles.summaryAgent : styles.summaryGitHub,
          )}
        >
          {summary}
        </button>
      )}
      <div {...stylex.props(styles.stack)}>
        {replies.map((entry, index) => (
          <div key={entry.id} {...stylex.props(index > 0 && styles.entryFollowing)}>
            <div {...stylex.props(styles.entryHead)}>
              {agent && entry.role === "agent" && (
                <V2Icon name="sparkle" size={11} xstyle={styles.mark} />
              )}
              {!agent && index === 0 && !summary && (
                <V2Icon name="github" size={12} xstyle={styles.mark} />
              )}
              <span {...stylex.props(styles.author)}>
                {agent ? entry.author : `@${entry.author}`}
              </span>
              <span {...stylex.props(styles.stamp)}>{entry.createdAt}</span>
              {index === 0 && stamp && !summary && (
                <span
                  {...stylex.props(
                    stamp.look === "warning" ? styles.stampWarning : styles.stamp,
                    stamp.look === "accent" && styles.stampAccent,
                  )}
                >
                  {stamp.label}
                </span>
              )}
              {index === 0 && (
                <span {...stylex.props(styles.tools)}>
                  {reply && (
                    <IconButton
                      aria-label={reply.label}
                      title="Reply"
                      xstyle={styles.tool}
                      onClick={reply.onToggle}
                    >
                      <V2Icon name="reply" size={12} />
                    </IconButton>
                  )}
                  {!summary && (
                    <IconButton
                      data-slot="fold-thread"
                      aria-expanded={true}
                      aria-label="Fold thread"
                      title="Fold"
                      xstyle={styles.tool}
                      onClick={onFold}
                    >
                      <V2Icon name="chevron" size={11} />
                    </IconButton>
                  )}
                  {resolve && (
                    <IconButton
                      aria-label={resolve.label}
                      title={resolve.label}
                      xstyle={styles.tool}
                      onClick={resolve.onToggle}
                    >
                      <V2Icon name="check" size={12} />
                    </IconButton>
                  )}
                </span>
              )}
            </div>
            <div {...stylex.props(styles.body)}>{entry.body}</div>
          </div>
        ))}
        {children}
      </div>
    </div>
  );
}

interface ReplyFieldState {
  saving: boolean;
  submit: ReturnType<typeof useCommentSave>["submit"];
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSent: () => void;
}

/** The reply line of a thread. Enter or the button sends; Escape closes and keeps the text. */
export function ReplyField({
  value,
  onChange,
  onClose,
  onSent,
  saving,
  submit,
  onSubmit,
  label,
  placeholder,
  submitLabel,
}: ReplyFieldState & {
  onSubmit?: (body: string) => CommentSave;
  label: string;
  placeholder: string;
  submitLabel: string;
}) {
  const body = value.trim();
  const send = () => {
    if (!body || !onSubmit) return;
    void submit(() => onSubmit(body), onSent);
  };
  return (
    <div {...stylex.props(styles.replyRow)}>
      <input
        ref={focusOnMount}
        type="text"
        aria-label={label}
        value={value}
        readOnly={saving}
        aria-busy={saving}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (saving || event.repeat || event.nativeEvent.isComposing) return;
          if (event.key === "Enter") send();
          if (event.key === "Escape") onClose();
        }}
        placeholder={placeholder}
        {...stylex.props(styles.replyInput)}
      />
      <Button
        xstyle={styles.replyAction}
        variant="primary"
        disabled={saving || !onSubmit || !body}
        onClick={send}
      >
        {submitLabel}
      </Button>
    </div>
  );
}

/**
 * A thread folds when it is resolved and opens when it is not. The reader can
 * fold or open it; a change of the resolution sets it again, in render. The
 * reply text stays while the reply line is closed, until it is sent.
 */
export function useThreadFold(isResolved: boolean) {
  const [resolution, setResolution] = useState(isResolved);
  const [folded, setFolded] = useState(isResolved);
  const [replyOpen, setReplyOpen] = useState(false);
  const [draft, setDraft] = useState("");
  if (resolution !== isResolved) {
    setResolution(isResolved);
    setFolded(isResolved);
    if (isResolved) setReplyOpen(false);
  }
  // The reply line unmounts when closed. Its text and its write lock
  // both belong to this thread until the pending save acknowledges.
  const { saving, submit } = useCommentSave();
  const replyField: ReplyFieldState = {
    saving,
    submit,
    value: draft,
    onChange: setDraft,
    onClose: () => setReplyOpen(false),
    onSent: () => {
      setDraft("");
      setReplyOpen(false);
    },
  };
  return {
    folded,
    // A folded thread closes its reply line: the line takes the focus when it is drawn.
    fold: () => {
      setFolded(true);
      setReplyOpen(false);
    },
    unfold: () => setFolded(false),
    replyOpen,
    toggleReply: () => setReplyOpen((open) => !open),
    replyField,
  };
}

const styles = stylex.create({
  // A folded thread: one line that opens it again.
  foldedBar: {
    display: "flex",
    alignItems: "center",
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "solid",
    fontSize: 12,
    color: tokens.muted,
  },
  foldedBarAgent: { borderColor: tokens.line, backgroundColor: tokens.panel },
  foldedBarGitHub: { borderColor: tokens.ghBorder, backgroundColor: tokens.ghHead },
  foldedToggle: {
    flex: "1",
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 7,
    // The whole line is the target, not its words alone.
    alignSelf: "stretch",
    paddingBlock: 0,
    paddingInline: 11,
    borderWidth: 0,
    borderRadius: 8,
    backgroundColor: "transparent",
    color: "inherit",
    fontFamily: font.ui,
    fontSize: 12,
    textAlign: "left",
    cursor: "pointer",
  },

  // An open thread. The card is the marker that its tools follow.
  card: { borderRadius: 10, borderWidth: 1, borderStyle: "solid" },
  agentCard: { borderColor: tokens.line, backgroundColor: tokens.agentBg },
  gitHubCard: { borderColor: tokens.ghBorder, backgroundColor: tokens.ghBg },
  // The folded line as the card's head: as high as the folded thread, with
  // its text at the same place, and a hairline under it.
  summary: {
    flex: "none",
    width: "100%",
    // With the hairline under it, its words are where the folded line's are.
    height: 31,
    borderRadius: 0,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    color: tokens.muted,
  },
  summaryAgent: { borderBottomColor: tokens.line, backgroundColor: tokens.panel },
  summaryGitHub: { borderBottomColor: tokens.ghBorder, backgroundColor: tokens.ghHead },
  stack: {
    display: "flex",
    flexDirection: "column",
    gap: 11,
    paddingTop: 11,
    paddingInline: 13,
    paddingBottom: 10,
  },
  entryFollowing: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  entryHead: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    marginBottom: 3,
    minHeight: 20,
    fontSize: 12,
  },
  mark: { color: tokens.muted },
  author: { fontWeight: 540, color: tokens.text },
  stamp: { fontSize: 11, color: tokens.faint },
  stampAccent: { color: tokens.accent },
  stampWarning: { fontSize: 11.5, fontWeight: 500, color: tokens.warning },
  // Hidden until the card is hovered or holds focus.
  tools: {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    marginLeft: "auto",
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", commentCard)]: 1,
      [stylex.when.ancestor(":focus-within", commentCard)]: 1,
    },
    transitionProperty: "opacity",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  tool: { width: 22, height: 22 },
  body: { fontSize: 13, lineHeight: "20px", color: tokens.text },
  replyRow: { display: "flex", alignItems: "center", gap: 6, paddingTop: 2 },
  replyAction: { minHeight: { default: 28, "@media (pointer: coarse)": 40 } },
  replyInput: {
    flex: "1",
    minWidth: 0,
    height: { default: 28, "@media (pointer: coarse)": 40 },
    paddingBlock: 0,
    paddingInline: 9,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: { default: 12.5, "@media (pointer: coarse)": 16 },
    outline: "none",
  },
});
