import { motion } from "@/v2/theme/shared";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import { memo } from "react";
import type { ReviewAs } from "@/v2/app/types";
import type { GuidedReview } from "@/v2/app/use-guided-review";
import type { ReviewFileView } from "@/v2/app/use-review-file";
import { GuidedReviewView } from "@/v2/primitives/DiffViewer";
import { DocumentView } from "@/v2/primitives/markdown/DocumentView";
import { font, tokens } from "@/v2/theme/tokens.stylex";
import type { AgentInbox } from "@/web/data/agent-inbox";

const VIEWS: readonly { id: ReviewAs; label: string }[] = [
  { id: "file", label: "File" },
  { id: "guide", label: "Guide" },
];

interface ReviewPanelProps {
  comments?: ReturnType<typeof createDocumentDrafts>;
  review: GuidedReview;
  /** The review as its file: read only while `as` is `file`. */
  file: ReviewFileView;
  as: ReviewAs;
  onAs: (as: ReviewAs) => void;
  /** The panel fills the workspace: the thread is out of view, and ⌘F is the file's. */
  expanded: boolean;
  /** The thread has an agent session: a comment can be sent to it. */
  isSession: boolean;
  /** The agent's name, as in "Send to Claude". */
  agentLabel: string;
  inbox: AgentInbox;
  onNotice: (message: string | null) => void;
}

/** What the agent gets with the file: where it is, and how a thread is answered. */
const fileMessage = (path: string) =>
  [
    `Read this review file and act on its open comments: ${path}`,
    "",
    "Each comment thread is a footnote at the end of the file (`[^c1]: …`); `path:line` in its first line is the code that it is about. Answer in the thread: after its last line, a blank line, then `**Your name** · day and time`, then your answer, each line set in by four spaces as the thread's other lines are. Say in the answer what you changed. Do not change the file's other lines.",
  ].join("\n");

/**
 * The Review panel: a review as its Markdown file, or as classic Med's guide.
 *
 * The file (`@/shared/review-file`) holds its comments: a comment, a reply
 * and a thread's state are edits of the file, and "Send" tells the thread's
 * agent to read it. The guide keeps its comments as the daemon's notes, or as
 * drafts here when the review has none; they went into the file when it was
 * first written, and not after.
 *
 * `ThreadWorkspace` owns the box: the guide scrolls in it, and the file's
 * page is as high as it and scrolls itself.
 */
export function ReviewPanel(props: ReviewPanelProps) {
  const { file, as, onAs, expanded, isSession, agentLabel, inbox, onNotice } = props;
  const { path } = file;
  return (
    <>
      <div
        data-slot="review-views"
        {...stylex.props(styles.bar, as === "guide" && styles.barGuide)}
      >
        <div role="group" aria-label="Show the review as" {...stylex.props(styles.views)}>
          {VIEWS.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={as === view.id}
              onClick={() => onAs(view.id)}
              {...stylex.props(styles.view, as === view.id && styles.viewChosen)}
            >
              {view.label}
            </button>
          ))}
        </div>
        {as === "file" && isSession && path !== undefined && (
          <button
            type="button"
            data-slot="review-send"
            onClick={() => {
              void inbox
                .send({ id: crypto.randomUUID(), text: fileMessage(path), noteIds: [] })
                .then(() => onNotice(`${agentLabel} has the review's file.`))
                .catch((err: unknown) =>
                  onNotice(err instanceof Error ? err.message : "Could not send the review."),
                );
            }}
            {...stylex.props(styles.view, styles.send)}
          >
            Send to {agentLabel}
          </button>
        )}
      </div>
      {as === "file" ? (
        <FileView
          key={props.review.activeReviewId}
          reviewId={props.review.activeReviewId}
          comments={props.comments}
          failure={file.failure}
          text={file.text}
          diffs={file.diffs}
          diffsLoading={file.diffsLoading}
          change={file.change}
          alone={expanded}
        />
      ) : (
        <GuideView {...props} />
      )}
    </>
  );
}

/**
 * The file's page. Its props are the file's parts, each the same value while
 * it says the same: the page is not made again when the thread beside it
 * draws again, which it does for each part of an agent's answer.
 */
const FileView = memo(function FileView({
  reviewId,
  comments,
  failure,
  text,
  diffs,
  diffsLoading,
  change,
  alone,
}: Pick<ReviewFileView, "failure" | "text" | "diffs" | "diffsLoading" | "change"> & {
  /** The thread has no review. */
  reviewId: string | null;
  comments?: ReviewPanelProps["comments"];
  alone: boolean;
}) {
  if (reviewId === null)
    return (
      <div {...stylex.props(styles.message, styles.messageFile)}>
        No review attached to this thread.
      </div>
    );
  if (failure !== undefined)
    return <div {...stylex.props(styles.message, styles.messageFile)}>{failure}</div>;
  if (text === undefined)
    return (
      <div {...stylex.props(styles.message, styles.messageFile, motion.delayed)}>
        Loading review…
      </div>
    );
  return (
    <div data-slot="review-file" {...stylex.props(styles.file)}>
      <DocumentView
        markdown={text}
        drafts={comments?.("review:" + reviewId)}
        diffs={diffs}
        diffsLoading={diffsLoading}
        takesFind={alone}
        onChange={change}
      />
    </div>
  );
});

function GuideView({ review, isSession, inbox, onNotice }: ReviewPanelProps) {
  const {
    guidedReview,
    guidedDiffs,
    noteContext,
    displayedAgentComments,
    toggleNoteResolved,
    dispatchLocalComments,
    persistNoteMutation,
  } = review;
  if (review.reviewLoading) {
    return <div {...stylex.props(styles.message, motion.delayed)}>Loading review…</div>;
  }
  if (!guidedReview) {
    return <div {...stylex.props(styles.message)}>No review attached to this thread.</div>;
  }
  return (
    <GuidedReviewView
      review={guidedReview}
      diffs={guidedDiffs}
      agentComments={displayedAgentComments}
      onAddAgentComment={({ path, line, endLine, side }, body) => {
        if (noteContext) {
          void persistNoteMutation({
            type: "add",
            note: {
              path,
              side: side ?? "new",
              line,
              ...(endLine !== undefined && { endLine }),
              text: body,
            },
          });
        } else {
          dispatchLocalComments({
            type: "add-draft",
            id: `ac-${Date.now()}`,
            path,
            line,
            ...(endLine !== undefined && { endLine }),
            ...(side && { side }),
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
              side: parent.side ?? "new",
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
  // One line over the review: how it shows, and the way to the agent.
  bar: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    height: 36,
    paddingInline: 14,
    boxShadow: `inset 0 -1px 0 0 ${tokens.line}`,
  },
  // The guide's box has its own padding: the line goes out to the box's edges.
  barGuide: { marginTop: -14, marginInline: -14, marginBottom: 14 },
  views: { display: "flex", gap: 14 },
  view: {
    height: 24,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: tokens.faint, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 12.5,
    fontWeight: 500,
    cursor: "pointer",
    borderRadius: 4,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 2,
  },
  viewChosen: { color: tokens.text },
  send: { color: { default: tokens.muted, ":hover": tokens.text } },
  file: { flex: "1", minHeight: 0 },
  message: { fontSize: 12.5, color: tokens.muted },
  messageFile: { padding: 14 },
});
