import type { ReadingPosition } from "@/web/data/reading-position";
import { LoadingText } from "@/v2/primitives/LoadingText";
import type { AgentMessage } from "@/shared/agent-inbox";
import { reviewPath } from "@/shared/review-link";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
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
  place?: ReadingPosition;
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
 * agent to read it. Guide comments are the daemon's notes. They went
 * into the file when it was first written, and not after.
 *
 * File and Guide share a toolbar. Each view scrolls below it.
 */
export function ReviewPanel(props: ReviewPanelProps) {
  const saved = props.as === "file" ? props.file : props.review;
  const { file, as, onAs, expanded, isSession, agentLabel, inbox, onNotice } = props;
  const { path } = file;
  const { activeReviewId } = props.review;
  const [copiedId, setCopiedId] = useExpiringState<string>(1200);
  const copied = !!activeReviewId && copiedId === activeReviewId;
  const copyLink = async () => {
    if (!activeReviewId) return;
    try {
      await navigator.clipboard.writeText(location.origin + reviewPath(activeReviewId));
      setCopiedId(activeReviewId);
    } catch {
      setCopiedId(null);
      onNotice("Couldn’t copy the review link.");
    }
  };
  const [sending, setSending] = useState(false);
  return (
    <>
      <div data-slot="review-views" {...stylex.props(styles.bar)}>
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
        <div {...stylex.props(styles.actions)}>
          {as === "file" && isSession && path !== undefined && (
            <button
              type="button"
              data-slot="review-send"
              disabled={sending || file.saving}
              aria-busy={sending || file.saving}
              onClick={() => {
                setSending(true);
                void inbox
                  .send({ id: crypto.randomUUID(), text: fileMessage(path), noteIds: [] })
                  .then((message) => onNotice(deliveryNotice(message, agentLabel, "file")))
                  .catch((err: unknown) =>
                    onNotice(err instanceof Error ? err.message : "Could not send the review."),
                  )
                  .finally(() => setSending(false));
              }}
              {...stylex.props(styles.view, styles.send)}
            >
              Send to {agentLabel}
            </button>
          )}
          {activeReviewId && (
            <IconButton
              shape="pill"
              aria-label="Copy review link"
              title={copied ? "Review link copied" : undefined}
              onClick={copyLink}
              xstyle={styles.copy}
            >
              <V2Icon name={copied ? "check" : "link"} size={15} />
            </IconButton>
          )}
          <span role="status" {...stylex.props(styles.srOnly)}>
            {copied ? "Review link copied" : ""}
          </span>
        </div>
      </div>
      {saved.unconfirmed.length > 0 && (
        <div {...stylex.props(styles.unconfirmed)}>
          <div role="alert" {...stylex.props(styles.message)}>
            Med couldn’t confirm the save. Copy the text before closing this window.
          </div>
          {saved.unconfirmed.map(({ id, body, reason }) => (
            <div key={id} {...stylex.props(styles.recovery)}>
              <input
                type="text"
                value={body}
                readOnly
                aria-label={`Unconfirmed comment. ${reason}`}
                onFocus={(event) => event.currentTarget.select()}
                {...stylex.props(styles.retained)}
              />
              <button
                type="button"
                onClick={() => saved.discard(id)}
                {...stylex.props(styles.view, styles.discard)}
              >
                Discard
              </button>
            </div>
          ))}
        </div>
      )}
      {as === "file" ? (
        <FileView
          key={props.review.activeReviewId}
          reviewId={props.review.activeReviewId}
          place={props.place}
          comments={props.comments}
          failure={file.failure}
          text={file.text}
          diffs={file.diffs}
          diffsLoading={file.diffsLoading}
          change={file.change}
          alone={expanded}
        />
      ) : (
        <div data-slot="review-guide" {...stylex.props(styles.guide)}>
          <GuideView {...props} />
        </div>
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
  place,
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
  place?: ReadingPosition;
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
      <div {...stylex.props(styles.message, styles.messageFile)}>
        <LoadingText>Loading review…</LoadingText>
      </div>
    );
  return (
    <div data-slot="review-file" {...stylex.props(styles.file)}>
      <DocumentView
        markdown={text}
        place={place}
        drafts={comments?.("review:" + reviewId)}
        diffs={diffs}
        diffsLoading={diffsLoading}
        takesFind={alone}
        focusOnOpen={alone}
        onChange={change}
      />
    </div>
  );
});

function deliveryNotice(message: AgentMessage, agent: string, kind: "file" | "comment") {
  const what = kind === "file" ? "review file" : "comment";
  if (message.delivery === "failed") return message.error || `Could not send the ${what}.`;
  if (message.delivery !== "delivered") return `Queued the ${what} for ${agent}.`;
  return kind === "file" ? `${agent} has the review's file.` : `${agent} received the comment.`;
}

function ReadError({ review, notes }: { review: GuidedReview; notes?: boolean }) {
  return (
    <div {...stylex.props(styles.error)}>
      <span role="alert" {...stylex.props(styles.message)}>
        {notes
          ? "Could not read review notes. Adding notes is unavailable."
          : "Could not read this review."}
      </span>
      <button
        type="button"
        disabled={review.retrying}
        aria-busy={review.retrying}
        onClick={review.retry}
        {...stylex.props(styles.view)}
      >
        Retry
      </button>
    </div>
  );
}

function GuideView({ review, isSession, agentLabel, inbox, onNotice }: ReviewPanelProps) {
  const {
    guidedReview,
    guidedDiffs,
    readError,
    displayedAgentComments,
    toggleNoteResolved,
    persistNoteMutation,
  } = review;
  if (review.reviewLoading) {
    return (
      <div {...stylex.props(styles.message)}>
        <LoadingText>Loading review…</LoadingText>
      </div>
    );
  }
  if (!guidedReview && review.activeReviewId) return <ReadError review={review} />;
  if (!guidedReview) {
    return <div {...stylex.props(styles.message)}>No review attached to this thread.</div>;
  }
  return (
    <>
      {readError && <ReadError review={review} notes={readError === "notes"} />}
      <GuidedReviewView
        review={guidedReview}
        diffs={guidedDiffs}
        agentComments={displayedAgentComments}
        onAddAgentComment={
          readError
            ? undefined
            : ({ path, line, endLine, side }, body) =>
                persistNoteMutation({
                  type: "add",
                  note: {
                    path,
                    side: side ?? "new",
                    line,
                    ...(endLine !== undefined && { endLine }),
                    text: body,
                  },
                })
        }
        onSendAgentComment={(id) => {
          const target = displayedAgentComments.find((c) => c.id === id);
          const body = target?.replies[0]?.body ?? "";
          if (isSession && target && body) {
            void inbox
              .send({
                id: crypto.randomUUID(),
                text: `Review comment on ${target.path}:${target.line}:\n${body}`,
                noteIds: [id],
              })
              .then((message) => onNotice(deliveryNotice(message, agentLabel, "comment")))
              .catch((err: unknown) =>
                onNotice(err instanceof Error ? err.message : "Could not send comment."),
              );
          }
        }}
        onUserReplyAgent={
          readError
            ? undefined
            : (id, body) => {
                const parent = displayedAgentComments.find((c) => c.id === id);
                if (!parent) return Promise.resolve(false);
                return persistNoteMutation({
                  type: "add",
                  note: {
                    path: parent.path,
                    side: parent.side ?? "new",
                    line: parent.line,
                    text: body,
                    parentId: parent.id,
                  },
                });
              }
        }
        onToggleResolveAgent={toggleNoteResolved}
      />
    </>
  );
}

const styles = stylex.create({
  // Same 22px inset to the center of the last icon as the workspace bar.
  bar: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    height: 36,
    paddingInlineStart: 7,
    paddingInlineEnd: { default: 8, "@media (pointer: coarse)": 4 },
    boxShadow: `inset 0 -1px 0 0 ${tokens.line}`,
  },
  views: { display: "flex" },
  actions: { display: "flex", alignItems: "center", gap: 5, minWidth: 0 },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  copy: {
    flexShrink: 0,
    outlineOffset: { default: 1, "@media (pointer: coarse)": -2 },
    width: { default: 28, "@media (pointer: coarse)": 36 },
    height: { default: 28, "@media (pointer: coarse)": 36 },
  },
  view: {
    height: { default: 28, "@media (pointer: coarse)": 36 },
    paddingBlock: 0,
    paddingInline: 7,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: tokens.faint, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 12.5,
    fontWeight: 500,
    cursor: "pointer",
    borderRadius: 4,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: { default: 1, "@media (pointer: coarse)": -2 },
  },
  viewChosen: { color: tokens.text },
  send: {
    minWidth: 0,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: { default: tokens.muted, ":hover": tokens.text },
  },
  guide: { flex: "1", minHeight: 0, overflowY: "auto", padding: 14 },
  file: { flex: "1", minHeight: 0 },
  unconfirmed: {
    maxHeight: "38%",
    overflowY: "auto",
    paddingBlock: 10,
    paddingInline: 14,
    boxShadow: `inset 0 -1px 0 0 ${tokens.line}`,
  },
  recovery: { display: "flex", alignItems: "center", gap: 12, marginTop: 8 },
  retained: {
    flex: "1",
    minWidth: 0,
    height: 34,
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontSize: 13,
    borderWidth: 0,
    borderRadius: 6,
    paddingInline: 8,
  },
  discard: { minHeight: 36, color: tokens.muted },
  error: { display: "flex", alignItems: "center", gap: 8, paddingBlock: 8 },
  message: { fontSize: 12.5, color: tokens.muted },
  messageFile: { padding: 14 },
});
