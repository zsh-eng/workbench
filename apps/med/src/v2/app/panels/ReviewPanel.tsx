import * as stylex from "@stylexjs/stylex";
import type { GuidedReview } from "@/v2/app/use-guided-review";
import { GuidedReviewView } from "@/v2/primitives/DiffViewer";
import { tokens } from "@/v2/theme/tokens.stylex";
import type { AgentInbox } from "@/web/data/agent-inbox";

interface ReviewPanelProps {
  review: GuidedReview;
  /** The thread has an agent session: a comment can be sent to it. */
  isSession: boolean;
  inbox: AgentInbox;
  onNotice: (message: string | null) => void;
}

/**
 * The Review panel: the guided review and its comments. A review with notes
 * on the daemon saves comments there; another keeps them as drafts here.
 * `ThreadWorkspace` owns the box that it scrolls in.
 */
export function ReviewPanel({ review, isSession, inbox, onNotice }: ReviewPanelProps) {
  const {
    guidedReview,
    noteContext,
    displayedAgentComments,
    toggleNoteResolved,
    dispatchLocalComments,
    persistNoteMutation,
  } = review;
  if (review.reviewLoading) {
    return <div {...stylex.props(styles.message)}>Loading review…</div>;
  }
  if (!guidedReview) {
    return <div {...stylex.props(styles.message)}>No review attached to this thread.</div>;
  }
  return (
    <GuidedReviewView
      review={guidedReview}
      agentComments={displayedAgentComments}
      onAddAgentComment={(path, line, body) => {
        if (noteContext) {
          void persistNoteMutation({
            type: "add",
            note: { path, side: "new", line, text: body },
          });
        } else {
          dispatchLocalComments({
            type: "add-draft",
            id: `ac-${Date.now()}`,
            path,
            line,
            body,
            createdAt: "just now",
          });
        }
      }}
      onSendAgentComment={(id) => {
        const target = displayedAgentComments.find((c) => c.id === id);
        if (!noteContext) {
          dispatchLocalComments({ type: "send-to-agent", ids: [id] });
        }
        const body = target?.replies[0]?.body ?? "";
        if (isSession && target && body) {
          void inbox
            .send({
              id: crypto.randomUUID(),
              text: `Review comment on ${target.path}:${target.line}:\n${body}`,
              noteIds: noteContext ? [id] : [],
            })
            .catch((err: unknown) =>
              onNotice(err instanceof Error ? err.message : "Could not send comment."),
            );
        }
      }}
      onUserReplyAgent={(id, body) => {
        const parent = displayedAgentComments.find((c) => c.id === id);
        if (noteContext && parent) {
          void persistNoteMutation({
            type: "add",
            note: {
              path: parent.path,
              side: "new",
              line: parent.line,
              text: body,
              parentId: parent.id,
            },
          });
        } else {
          dispatchLocalComments({
            type: "user-reply",
            threadId: id,
            replyId: `r-${Date.now()}`,
            body,
            createdAt: "just now",
          });
        }
      }}
      onToggleResolveAgent={(id) => {
        if (noteContext) {
          toggleNoteResolved(id);
        } else {
          dispatchLocalComments({ type: "toggle-resolve", threadId: id });
        }
      }}
    />
  );
}

const styles = stylex.create({
  message: { fontSize: 12.5, color: tokens.muted },
});
