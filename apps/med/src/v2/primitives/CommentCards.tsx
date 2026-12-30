import type { CommentSave } from "@/v2/primitives/comments/use-comment-save";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type {
  AgentCommentThread,
  GitHubCommentThread,
  GitHubReviewEvent,
  GitHubReviewState,
} from "@/v2/behaviors/comments";
import {
  FoldedThread,
  OpenThread,
  ReplyField,
  useThreadFold,
} from "@/v2/primitives/comments/frame";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";

/**
 * A note for the agent on a line of the diff. The text leads: no header band,
 * no rail and no path. Replies stack flat. A resolved note folds to one line,
 * and that line stays as its head while it is open.
 */
export function AgentCommentCard({
  thread,
  onSendToAgent,
  onUserReply,
  onToggleResolve,
}: {
  thread: AgentCommentThread;
  onSendToAgent?: (threadId: string) => void;
  onUserReply?: (threadId: string, body: string) => CommentSave;
  onToggleResolve?: (threadId: string) => void;
}) {
  const isResolved = thread.status === "resolved";
  const fold = useThreadFold(isResolved);
  const first = thread.replies[0];
  const last = thread.replies[thread.replies.length - 1];
  const canReply = Boolean(onUserReply) && !isResolved;

  // The folded line. An open resolved note keeps it as its head, without the preview.
  const summary = (open: boolean) => (
    <>
      <V2Icon
        name="chevron"
        size={11}
        xstyle={[styles.foldedChevron, open && styles.chevronOpen]}
      />
      {isResolved ? (
        <span {...stylex.props(styles.foldedMeta)}>Resolved</span>
      ) : (
        <span {...stylex.props(styles.foldedAuthor)}>{first?.author ?? "You"}</span>
      )}
      {!open && <span {...stylex.props(text.truncate, styles.foldedPreview)}>{first?.body}</span>}
      {thread.replies.length > 1 && (
        <span {...stylex.props(styles.foldedMeta)}>· {thread.replies.length} messages</span>
      )}
      {!isResolved && <span {...stylex.props(styles.foldedShow)}>Show</span>}
    </>
  );

  if (fold.folded) {
    return (
      <FoldedThread
        tone="agent"
        state={thread.status}
        onUnfold={fold.unfold}
        action={
          isResolved &&
          onToggleResolve && (
            <Button
              variant="ghost"
              xstyle={styles.reopen}
              onClick={() => onToggleResolve(thread.id)}
            >
              Reopen
            </Button>
          )
        }
      >
        {summary(false)}
      </FoldedThread>
    );
  }

  return (
    <OpenThread
      tone="agent"
      state={thread.status}
      summary={isResolved ? summary(true) : undefined}
      replies={thread.replies}
      reply={canReply ? { label: "Reply", onToggle: fold.toggleReply } : null}
      resolve={
        onToggleResolve
          ? { label: isResolved ? "Reopen" : "Resolve", onToggle: () => onToggleResolve(thread.id) }
          : null
      }
      onFold={fold.fold}
    >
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

      {fold.replyOpen && !isResolved && (
        <ReplyField
          {...fold.replyField}
          label="Reply to agent note"
          placeholder={last?.role === "agent" ? "Reply to agent…" : "Add follow-up…"}
          submitLabel="Send"
          onSubmit={onUserReply ? (body) => onUserReply(thread.id, body) : undefined}
        />
      )}
    </OpenThread>
  );
}

/**
 * A comment thread of a GitHub review. The GitHub mark and the card's own
 * colours say where it lives; it shows no host, pull request number or path.
 * Replies stack flat. A resolved thread folds to one line.
 */
export function GitHubCommentCard({
  thread,
  connectorReady,
  onReply,
  onToggleResolve,
}: {
  thread: GitHubCommentThread;
  connectorReady: boolean;
  onReply?: (threadId: string, body: string) => void;
  onToggleResolve?: (threadId: string) => void;
}) {
  const isResolved = thread.state === "resolved";
  const fold = useThreadFold(isResolved);
  const first = thread.replies[0];
  const canReply = connectorReady && Boolean(onReply) && !isResolved;

  // The folded line. An open resolved thread keeps it as its head.
  const summary = (open: boolean) => (
    <>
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
      <span {...stylex.props(styles.foldedShow)}>{open ? "Hide" : "Show"}</span>
    </>
  );

  if (fold.folded) {
    return (
      <FoldedThread tone="github" state={thread.state} onUnfold={fold.unfold}>
        {summary(false)}
      </FoldedThread>
    );
  }

  return (
    <OpenThread
      tone="github"
      state={thread.state}
      summary={isResolved ? summary(true) : undefined}
      replies={thread.replies}
      reply={canReply ? { label: "Reply on GitHub", onToggle: fold.toggleReply } : null}
      resolve={
        onToggleResolve && connectorReady && thread.state !== "pending"
          ? {
              label: isResolved ? "Unresolve" : "Resolve",
              onToggle: () => onToggleResolve(thread.id),
            }
          : null
      }
      onFold={fold.fold}
    >
      {fold.replyOpen && canReply && (
        <ReplyField
          {...fold.replyField}
          label="Reply on GitHub"
          placeholder="Write a reply…"
          submitLabel="Reply"
          onSubmit={(body) => onReply?.(thread.id, body)}
        />
      )}

      {!connectorReady && (
        <div {...stylex.props(styles.signInHint)}>Sign in with GitHub CLI to reply</div>
      )}
    </OpenThread>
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
        <V2Icon name="github" size={14} xstyle={styles.submitMark} />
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

const styles = stylex.create({
  // What a folded thread shows on its line.
  foldedChevron: { color: tokens.faint, transform: "rotate(-90deg)" },
  chevronOpen: { transform: "none" },
  foldedMark: { color: tokens.faint },
  foldedMeta: { color: tokens.faint, flexShrink: 0 },
  foldedAuthor: { color: tokens.text, fontWeight: 500, flexShrink: 0 },
  foldedPreview: { color: tokens.faint },
  foldedShow: { marginLeft: "auto", fontSize: 11.5, color: tokens.muted },
  reopen: { height: 22, marginRight: 5, paddingBlock: 0, paddingInline: 6, fontSize: 11.5 },

  // What a card adds below the messages.
  sendRow: { display: "flex", justifyContent: "flex-end", paddingTop: 2 },
  sendToAgent: { height: 24, paddingBlock: 0, paddingInline: 10, fontSize: 11.5 },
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
  submitMark: { color: tokens.muted },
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
