import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type {
  AgentCommentThread,
  GitHubCommentThread,
  GitHubReviewEvent,
  GitHubReviewState,
} from "@/v2/behaviors/comments";
import { Button, IconButton } from "@/v2/primitives/controls";
import { focusOnMount } from "@/v2/effects/focus";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * Local Agent Comment Card (grounded in Med's NoteCard.tsx):
 * Ultra-discreet panel card. Text leads with zero header banner, no left rail,
 * and no redundant filename/line path unless `showLocation` is explicitly true
 * (e.g. in an "All comments" summary list). Replies stack flush like Slack
 * threads. Supports folding and auto-collapses when resolved.
 */
export function AgentCommentCard({
  thread,
  showLocation = false,
  onSendToAgent,
  onUserReply,
  onToggleResolve,
}: {
  thread: AgentCommentThread;
  /** Show path:line only in aggregate lists; inline diff comments omit it. */
  showLocation?: boolean;
  onSendToAgent?: (threadId: string) => void;
  onUserReply?: (threadId: string, body: string) => void;
  onToggleResolve?: (threadId: string) => void;
}) {
  const isResolved = thread.status === "resolved";
  const { folded, fold, unfold, replyOpen, setReplyOpen } = useThreadFold(isResolved);
  const [reply, setReply] = useState("");

  const first = thread.replies[0];
  const last = thread.replies[thread.replies.length - 1];

  // Collapsed / resolved single-line bar (GitHub-style quiet disclosure)
  if (folded) {
    return (
      <div
        data-slot="agent-comment"
        data-status={thread.status}
        data-folded="true"
        {...stylex.props(styles.foldedBar, styles.foldedBarAgent)}
      >
        <button
          type="button"
          data-slot="fold-thread"
          aria-expanded={false}
          onClick={unfold}
          {...stylex.props(styles.foldedToggle)}
        >
          <V2Icon name="chevron" size={11} xstyle={styles.foldedChevron} />
          {isResolved ? (
            <span {...stylex.props(styles.foldedMeta)}>Resolved</span>
          ) : (
            <span {...stylex.props(styles.foldedAuthor)}>{first?.author ?? "You"}</span>
          )}
          <span {...stylex.props(text.truncate, styles.foldedPreview)}>{first?.body}</span>
          {thread.replies.length > 1 && (
            <span {...stylex.props(styles.foldedMeta)}>· {thread.replies.length} messages</span>
          )}
          {!isResolved && <span {...stylex.props(styles.foldedShow)}>Show</span>}
        </button>
        {isResolved && onToggleResolve && (
          <Button variant="ghost" xstyle={styles.reopen} onClick={() => onToggleResolve(thread.id)}>
            Reopen
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      data-slot="agent-comment"
      data-status={thread.status}
      data-folded="false"
      {...stylex.props(styles.card, styles.agentCard, stylex.defaultMarker())}
    >
      {showLocation && (
        <div {...stylex.props(text.mono, text.truncate, styles.location, styles.agentLocation)}>
          {thread.path}:{thread.line}
        </div>
      )}

      {/* Slack-style flat chronological stack — zero indentation */}
      <div {...stylex.props(styles.stack)}>
        {thread.replies.map((entry, idx) => (
          <div key={entry.id} {...stylex.props(idx > 0 && styles.entryFollowing)}>
            <div {...stylex.props(styles.entryHead)}>
              {entry.role === "agent" && <V2Icon name="sparkle" size={11} xstyle={styles.mark} />}
              <span {...stylex.props(styles.author)}>{entry.author}</span>
              <span {...stylex.props(styles.stamp)}>{entry.createdAt}</span>
              {idx === 0 && thread.status === "draft" && (
                <span {...stylex.props(styles.stamp)}>· Draft</span>
              )}
              {idx === 0 && thread.status === "sent" && (
                <span {...stylex.props(styles.stamp, styles.stampSent)}>· Sent</span>
              )}
              {idx === 0 && isResolved && <span {...stylex.props(styles.stamp)}>· Resolved</span>}

              {/* Hover-revealed quiet actions on the first row */}
              {idx === 0 && (
                <span {...stylex.props(styles.tools)}>
                  {onUserReply && !isResolved && (
                    <IconButton
                      aria-label="Reply"
                      title="Reply"
                      xstyle={styles.tool}
                      onClick={() => setReplyOpen((open) => !open)}
                    >
                      <V2Icon name="reply" size={12} />
                    </IconButton>
                  )}
                  <IconButton
                    data-slot="fold-thread"
                    aria-expanded={true}
                    aria-label="Fold thread"
                    title="Fold"
                    xstyle={styles.tool}
                    onClick={fold}
                  >
                    <V2Icon name="chevron" size={11} />
                  </IconButton>
                  {onToggleResolve && (
                    <IconButton
                      aria-label={isResolved ? "Reopen" : "Resolve"}
                      title={isResolved ? "Reopen" : "Resolve"}
                      xstyle={styles.tool}
                      onClick={() => onToggleResolve(thread.id)}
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

        {/* Inline Send to agent action when draft */}
        {thread.status === "draft" && onSendToAgent && (
          <div {...stylex.props(styles.sendRow)}>
            <Button
              variant="primary"
              pill
              xstyle={styles.sendToAgent}
              onClick={() => onSendToAgent(thread.id)}
            >
              Send to agent
            </Button>
          </div>
        )}

        {replyOpen && !isResolved && onUserReply && (
          <div {...stylex.props(styles.replyRow)}>
            <input
              ref={focusOnMount}
              type="text"
              aria-label="Reply to agent note"
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && reply.trim()) {
                  onUserReply(thread.id, reply.trim());
                  setReply("");
                  setReplyOpen(false);
                }
                if (event.key === "Escape") setReplyOpen(false);
              }}
              placeholder={last?.role === "agent" ? "Reply to agent…" : "Add follow-up…"}
              {...stylex.props(styles.replyInput)}
            />
            <Button
              variant="primary"
              disabled={!reply.trim()}
              onClick={() => {
                if (!reply.trim()) return;
                onUserReply(thread.id, reply.trim());
                setReply("");
                setReplyOpen(false);
              }}
            >
              Send
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Remote GitHub PR Comment Card (grounded in Med's PullRequestComments.tsx):
 * Unmistakably GitHub via its crisp GitHub mark and subtle top frame, with zero
 * redundant hostname, PR number, or inline filename clutter. Replies stack flat
 * like Slack threads, foldable into one line, and resolved threads collapse by default.
 */
export function GitHubCommentCard({
  thread,
  connectorReady,
  showLocation = false,
  onReply,
  onToggleResolve,
}: {
  thread: GitHubCommentThread;
  connectorReady: boolean;
  showLocation?: boolean;
  onReply?: (threadId: string, body: string) => void;
  onToggleResolve?: (threadId: string) => void;
}) {
  const isResolved = thread.state === "resolved";
  const { folded, fold, unfold, replyOpen, setReplyOpen } = useThreadFold(isResolved);
  const [reply, setReply] = useState("");

  const first = thread.replies[0];

  if (folded) {
    return (
      <div
        data-slot="github-comment"
        data-state={thread.state}
        data-folded="true"
        {...stylex.props(styles.foldedBar, styles.foldedBarGitHub)}
      >
        <button
          type="button"
          data-slot="fold-thread"
          aria-expanded={false}
          onClick={unfold}
          {...stylex.props(styles.foldedToggle)}
        >
          <V2Icon name="github" size={12} xstyle={styles.foldedMark} />
          <span {...stylex.props(styles.foldedMeta)}>
            {isResolved ? "Resolved" : `@${first?.author ?? "reviewer"}`}
          </span>
          <span {...stylex.props(text.truncate, styles.foldedPreview)}>
            {isResolved && first ? `· @${first.author}` : first?.body}
          </span>
          {thread.replies.length > 1 && (
            <span {...stylex.props(styles.foldedMeta)}>· {thread.replies.length} comments</span>
          )}
          <span {...stylex.props(styles.foldedShow)}>Show</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-slot="github-comment"
      data-state={thread.state}
      data-folded="false"
      {...stylex.props(styles.card, styles.gitHubCard, stylex.defaultMarker())}
    >
      {showLocation && (
        <div {...stylex.props(text.mono, text.truncate, styles.location, styles.gitHubLocation)}>
          {thread.path}:{thread.line}
        </div>
      )}

      {/* Flat Slack-style chronological stack — GitHub mark leads the first entry */}
      <div {...stylex.props(styles.stack, styles.gitHubStack)}>
        {thread.replies.map((entry, idx) => (
          <div key={entry.id} {...stylex.props(idx > 0 && styles.entryFollowing)}>
            <div {...stylex.props(styles.entryHead)}>
              {idx === 0 && <V2Icon name="github" size={12} xstyle={styles.mark} />}
              <span {...stylex.props(styles.author)}>@{entry.author}</span>
              <span {...stylex.props(styles.stamp)}>{entry.createdAt}</span>
              {idx === 0 && thread.state === "pending" && (
                <span {...stylex.props(styles.stampPending)}>· Pending</span>
              )}
              {idx === 0 && thread.state === "outdated" && (
                <span {...stylex.props(styles.stamp)}>· Outdated</span>
              )}
              {idx === 0 && isResolved && <span {...stylex.props(styles.stamp)}>· Resolved</span>}

              {idx === 0 && (
                <span {...stylex.props(styles.tools)}>
                  {connectorReady && onReply && !isResolved && (
                    <IconButton
                      aria-label="Reply on GitHub"
                      title="Reply"
                      xstyle={styles.tool}
                      onClick={() => setReplyOpen((open) => !open)}
                    >
                      <V2Icon name="reply" size={12} />
                    </IconButton>
                  )}
                  <IconButton
                    data-slot="fold-thread"
                    aria-expanded={true}
                    aria-label="Fold thread"
                    title="Fold"
                    xstyle={styles.tool}
                    onClick={fold}
                  >
                    <V2Icon name="chevron" size={11} />
                  </IconButton>
                  {onToggleResolve && connectorReady && thread.state !== "pending" && (
                    <IconButton
                      aria-label={isResolved ? "Unresolve" : "Resolve"}
                      title={isResolved ? "Unresolve" : "Resolve"}
                      xstyle={styles.tool}
                      onClick={() => onToggleResolve(thread.id)}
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

        {connectorReady && onReply && !isResolved && replyOpen && (
          <div {...stylex.props(styles.replyRow)}>
            <input
              ref={focusOnMount}
              type="text"
              aria-label="Reply on GitHub"
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && reply.trim()) {
                  onReply(thread.id, reply.trim());
                  setReply("");
                  setReplyOpen(false);
                }
                if (event.key === "Escape") setReplyOpen(false);
              }}
              placeholder="Write a reply…"
              {...stylex.props(styles.replyInput)}
            />
            <Button
              variant="primary"
              disabled={!reply.trim()}
              onClick={() => {
                if (!reply.trim()) return;
                onReply(thread.id, reply.trim());
                setReply("");
                setReplyOpen(false);
              }}
            >
              Reply
            </Button>
          </div>
        )}

        {!connectorReady && (
          <div {...stylex.props(styles.signInHint)}>Sign in with GitHub CLI to reply</div>
        )}
      </div>
    </div>
  );
}

/** Quiet pending review submit box matching PullRequestComments.tsx. */
export function GitHubReviewSubmitBar({
  review,
  onSubmit,
}: {
  review: GitHubReviewState;
  onSubmit: (event: GitHubReviewEvent) => void;
}) {
  const [event, setEvent] = useState<GitHubReviewEvent>("COMMENT");
  const pendingCount = review.threads.filter((t) => t.state === "pending").length;

  return (
    <div data-slot="github-review-submit" {...stylex.props(styles.submitBar)}>
      <div {...stylex.props(styles.submitSummary)}>
        <V2Icon name="github" size={14} xstyle={styles.mark} />
        <span {...stylex.props(styles.submitCount)}>
          {pendingCount > 0 ? `${pendingCount} pending` : "Review"}
        </span>
      </div>

      <div {...stylex.props(styles.submitActions)}>
        {(
          [
            { id: "COMMENT", label: "Comment" },
            { id: "APPROVE", label: "Approve" },
            { id: "REQUEST_CHANGES", label: "Request changes" },
          ] as const
        ).map((opt) => (
          <Button
            key={opt.id}
            variant="ghost"
            xstyle={[styles.reviewEvent, event === opt.id && styles.reviewEventChosen]}
            onClick={() => setEvent(opt.id)}
          >
            {opt.label}
          </Button>
        ))}
        <Button
          variant="primary"
          disabled={!review.connectorReady || pendingCount === 0}
          onClick={() => onSubmit(event)}
          xstyle={styles.submit}
        >
          Submit review
        </Button>
      </div>
    </div>
  );
}

/**
 * A thread folds when it is resolved and opens when it is not. The reader can
 * fold or open it; a change of the resolution sets it again, in render.
 */
function useThreadFold(isResolved: boolean) {
  const [resolution, setResolution] = useState(isResolved);
  const [folded, setFolded] = useState(isResolved);
  const [replyOpen, setReplyOpen] = useState(false);
  if (resolution !== isResolved) {
    setResolution(isResolved);
    setFolded(isResolved);
    if (isResolved) setReplyOpen(false);
  }
  return {
    folded,
    // A folded thread closes its reply field: the field takes the focus when it is drawn.
    fold: () => {
      setFolded(true);
      setReplyOpen(false);
    },
    unfold: () => setFolded(false),
    replyOpen,
    setReplyOpen,
  };
}

const styles = stylex.create({
  // A folded thread: one line that opens it again.
  foldedBar: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: 32,
    paddingBlock: 0,
    paddingInline: 11,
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
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: "inherit",
    fontFamily: font.ui,
    fontSize: 12,
    textAlign: "left",
    cursor: "pointer",
  },
  foldedChevron: { color: tokens.faint, transform: "rotate(-90deg)" },
  foldedMark: { color: tokens.faint },
  foldedMeta: { color: tokens.faint, flexShrink: 0 },
  foldedAuthor: { color: tokens.text, fontWeight: 500, flexShrink: 0 },
  foldedPreview: { color: tokens.faint },
  foldedShow: { marginLeft: "auto", fontSize: 11.5, color: tokens.muted },
  reopen: { height: 22, paddingBlock: 0, paddingInline: 6, fontSize: 11.5 },

  // An open thread. The card is the marker that its tools follow.
  card: { borderRadius: 10, borderWidth: 1, borderStyle: "solid" },
  agentCard: {
    borderColor: tokens.line,
    backgroundColor: tokens.agentBg,
    paddingTop: 11,
    paddingInline: 13,
    paddingBottom: 10,
  },
  gitHubCard: {
    borderColor: tokens.ghBorder,
    backgroundColor: tokens.ghBg,
    overflow: "hidden",
  },
  location: { fontSize: 11, color: tokens.faint },
  agentLocation: { marginBottom: 6 },
  gitHubLocation: { paddingTop: 6, paddingInline: 13, paddingBottom: 0 },
  stack: { display: "flex", flexDirection: "column", gap: 11 },
  gitHubStack: { paddingTop: 11, paddingInline: 13, paddingBottom: 10 },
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
  stampSent: { color: tokens.accent },
  stampPending: { fontSize: 11.5, fontWeight: 500, color: tokens.warning },
  // Hidden until the card is hovered or holds focus.
  tools: {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    marginLeft: "auto",
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      [stylex.when.ancestor(":focus-within")]: 1,
    },
    transitionProperty: "opacity",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  tool: { width: 22, height: 22 },
  body: { fontSize: 13, lineHeight: "20px", color: tokens.text },
  sendRow: { display: "flex", justifyContent: "flex-end", paddingTop: 2 },
  sendToAgent: { height: 24, paddingBlock: 0, paddingInline: 10, fontSize: 11.5 },
  replyRow: { display: "flex", alignItems: "center", gap: 6, paddingTop: 2 },
  replyInput: {
    flex: "1",
    height: 28,
    paddingBlock: 0,
    paddingInline: 9,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    outline: "none",
  },
  signInHint: { fontSize: 11.5, color: tokens.faint, paddingTop: 2 },

  // The pending review and how to submit it.
  submitBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 10,
    paddingBlock: 9,
    paddingInline: 12,
    borderRadius: 10,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    backgroundColor: tokens.ghHead,
  },
  submitSummary: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 },
  submitCount: { fontWeight: 540 },
  submitActions: { display: "flex", alignItems: "center", gap: 6 },
  // The plain colour holds on hover; only the fill of an event not chosen changes.
  reviewEvent: {
    height: 26,
    paddingBlock: 0,
    paddingInline: 9,
    fontSize: 12,
    color: tokens.muted,
  },
  reviewEventChosen: { backgroundColor: tokens.fillStrong, color: tokens.text },
  submit: { height: 26, fontSize: 12 },
});
