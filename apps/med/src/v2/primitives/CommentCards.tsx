import { useEffect, useRef, useState } from "react";
import type {
  AgentCommentThread,
  GitHubCommentThread,
  GitHubReviewEvent,
  GitHubReviewState,
} from "../behaviors/comments";
import { V2Icon } from "../theme/icons";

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
  const [folded, setFolded] = useState(isResolved);
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const replyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFolded(isResolved);
    if (isResolved) setReplyOpen(false);
  }, [isResolved]);

  useEffect(() => {
    if (replyOpen) replyInputRef.current?.focus();
  }, [replyOpen]);

  const first = thread.replies[0];
  const last = thread.replies[thread.replies.length - 1];

  // Collapsed / resolved single-line bar (GitHub-style quiet disclosure)
  if (folded) {
    return (
      <div
        data-slot="agent-comment"
        data-status={thread.status}
        data-folded="true"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          height: 32,
          padding: "0 11px",
          borderRadius: 9,
          border: "1px solid var(--v2-line)",
          background: "var(--v2-panel)",
          fontSize: 12,
          color: "var(--v2-muted)",
        }}
      >
        <button
          type="button"
          data-slot="fold-thread"
          aria-expanded={false}
          onClick={() => setFolded(false)}
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: 7,
            padding: 0,
            border: 0,
            background: "transparent",
            color: "inherit",
            fontFamily: "var(--v2-font-ui)",
            fontSize: 12,
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <V2Icon
            name="chevron"
            size={11}
            style={{ color: "var(--v2-faint)", transform: "rotate(-90deg)" }}
          />
          {isResolved ? (
            <span style={{ color: "var(--v2-faint)", flexShrink: 0 }}>Resolved</span>
          ) : (
            <span style={{ color: "var(--v2-text)", fontWeight: 500, flexShrink: 0 }}>
              {first?.author ?? "You"}
            </span>
          )}
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "var(--v2-faint)",
            }}
          >
            {first?.body}
          </span>
          {thread.replies.length > 1 && (
            <span style={{ color: "var(--v2-faint)", flexShrink: 0 }}>
              · {thread.replies.length} messages
            </span>
          )}
          {!isResolved && (
            <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--v2-muted)" }}>
              Show
            </span>
          )}
        </button>
        {isResolved && onToggleResolve && (
          <button
            type="button"
            className="v2-btn v2-btn-ghost"
            style={{ height: 22, padding: "0 6px", fontSize: 11.5 }}
            onClick={() => onToggleResolve(thread.id)}
          >
            Reopen
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      data-slot="agent-comment"
      data-status={thread.status}
      data-folded="false"
      className="v2-note-card"
      style={{
        borderRadius: 10,
        border: "1px solid var(--v2-line)",
        background: "var(--v2-agent-bg)",
        padding: "11px 13px 10px",
      }}
    >
      {showLocation && (
        <div
          className="v2-mono"
          style={{
            fontSize: 11,
            color: "var(--v2-faint)",
            marginBottom: 6,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {thread.path}:{thread.line}
        </div>
      )}

      {/* Slack-style flat chronological stack — zero indentation */}
      <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
        {thread.replies.map((entry, idx) => (
          <div
            key={entry.id}
            style={{
              paddingTop: idx > 0 ? 10 : 0,
              borderTop: idx > 0 ? "1px solid var(--v2-line)" : undefined,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 3,
                minHeight: 20,
                fontSize: 12,
              }}
            >
              {entry.role === "agent" && (
                <V2Icon name="sparkle" size={11} style={{ color: "var(--v2-muted)" }} />
              )}
              <span style={{ fontWeight: 540, color: "var(--v2-text)" }}>{entry.author}</span>
              <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>{entry.createdAt}</span>
              {idx === 0 && thread.status === "draft" && (
                <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>· Draft</span>
              )}
              {idx === 0 && thread.status === "sent" && (
                <span style={{ fontSize: 11, color: "var(--v2-accent)" }}>· Sent</span>
              )}
              {idx === 0 && isResolved && (
                <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>· Resolved</span>
              )}

              {/* Hover-revealed quiet actions on the first row */}
              {idx === 0 && (
                <span className="v2-card-tools" style={{ marginLeft: "auto" }}>
                  {onUserReply && !isResolved && (
                    <button
                      type="button"
                      className="v2-icon-btn"
                      aria-label="Reply"
                      title="Reply"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setReplyOpen((open) => !open)}
                    >
                      <V2Icon name="reply" size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    data-slot="fold-thread"
                    aria-expanded={true}
                    className="v2-icon-btn"
                    aria-label="Fold thread"
                    title="Fold"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setFolded(true)}
                  >
                    <V2Icon name="chevron" size={11} />
                  </button>
                  {onToggleResolve && (
                    <button
                      type="button"
                      className="v2-icon-btn"
                      aria-label={isResolved ? "Reopen" : "Resolve"}
                      title={isResolved ? "Reopen" : "Resolve"}
                      style={{ width: 22, height: 22 }}
                      onClick={() => onToggleResolve(thread.id)}
                    >
                      <V2Icon name="check" size={12} />
                    </button>
                  )}
                </span>
              )}
            </div>

            <div style={{ fontSize: 13, lineHeight: "20px", color: "var(--v2-text)" }}>
              {entry.body}
            </div>
          </div>
        ))}

        {/* Inline Send to agent action when draft */}
        {thread.status === "draft" && onSendToAgent && (
          <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 2 }}>
            <button
              type="button"
              className="v2-btn v2-btn-primary v2-btn-pill"
              style={{ height: 24, padding: "0 10px", fontSize: 11.5 }}
              onClick={() => onSendToAgent(thread.id)}
            >
              Send to agent
            </button>
          </div>
        )}

        {replyOpen && !isResolved && onUserReply && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 2 }}>
            <input
              ref={replyInputRef}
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
              style={{
                flex: 1,
                height: 28,
                padding: "0 9px",
                borderRadius: 7,
                border: "1px solid var(--v2-line-strong)",
                background: "var(--v2-canvas)",
                color: "var(--v2-text)",
                fontFamily: "var(--v2-font-ui)",
                fontSize: 12.5,
                outline: "none",
              }}
            />
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              disabled={!reply.trim()}
              onClick={() => {
                if (!reply.trim()) return;
                onUserReply(thread.id, reply.trim());
                setReply("");
                setReplyOpen(false);
              }}
            >
              Send
            </button>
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
  const [folded, setFolded] = useState(isResolved);
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const replyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFolded(isResolved);
    if (isResolved) setReplyOpen(false);
  }, [isResolved]);

  useEffect(() => {
    if (replyOpen) replyInputRef.current?.focus();
  }, [replyOpen]);

  const first = thread.replies[0];

  if (folded) {
    return (
      <div
        data-slot="github-comment"
        data-state={thread.state}
        data-folded="true"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          height: 32,
          padding: "0 11px",
          borderRadius: 9,
          border: "1px solid var(--v2-gh-border)",
          background: "var(--v2-gh-head)",
          fontSize: 12,
          color: "var(--v2-muted)",
        }}
      >
        <button
          type="button"
          data-slot="fold-thread"
          aria-expanded={false}
          onClick={() => setFolded(false)}
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: 7,
            padding: 0,
            border: 0,
            background: "transparent",
            color: "inherit",
            fontFamily: "var(--v2-font-ui)",
            fontSize: 12,
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <V2Icon name="github" size={12} style={{ color: "var(--v2-faint)" }} />
          <span style={{ color: "var(--v2-faint)", flexShrink: 0 }}>
            {isResolved ? "Resolved" : `@${first?.author ?? "reviewer"}`}
          </span>
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "var(--v2-faint)",
            }}
          >
            {isResolved && first ? `· @${first.author}` : first?.body}
          </span>
          {thread.replies.length > 1 && (
            <span style={{ color: "var(--v2-faint)", flexShrink: 0 }}>
              · {thread.replies.length} comments
            </span>
          )}
          <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--v2-muted)" }}>Show</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-slot="github-comment"
      data-state={thread.state}
      data-folded="false"
      className="v2-note-card"
      style={{
        borderRadius: 10,
        border: "1px solid var(--v2-gh-border)",
        background: "var(--v2-gh-bg)",
        overflow: "hidden",
      }}
    >
      {showLocation && (
        <div
          className="v2-mono"
          style={{
            padding: "6px 13px 0",
            fontSize: 11,
            color: "var(--v2-faint)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {thread.path}:{thread.line}
        </div>
      )}

      {/* Flat Slack-style chronological stack — GitHub mark leads the first entry */}
      <div style={{ padding: "11px 13px 10px", display: "flex", flexDirection: "column", gap: 11 }}>
        {thread.replies.map((entry, idx) => (
          <div
            key={entry.id}
            style={{
              paddingTop: idx > 0 ? 10 : 0,
              borderTop: idx > 0 ? "1px solid var(--v2-line)" : undefined,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 3,
                minHeight: 20,
                fontSize: 12,
              }}
            >
              {idx === 0 && <V2Icon name="github" size={12} style={{ color: "var(--v2-muted)" }} />}
              <span style={{ fontWeight: 540, color: "var(--v2-text)" }}>@{entry.author}</span>
              <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>{entry.createdAt}</span>
              {idx === 0 && thread.state === "pending" && (
                <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--v2-warning)" }}>
                  · Pending
                </span>
              )}
              {idx === 0 && thread.state === "outdated" && (
                <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>· Outdated</span>
              )}
              {idx === 0 && isResolved && (
                <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>· Resolved</span>
              )}

              {idx === 0 && (
                <span className="v2-card-tools" style={{ marginLeft: "auto" }}>
                  {connectorReady && onReply && !isResolved && (
                    <button
                      type="button"
                      className="v2-icon-btn"
                      aria-label="Reply on GitHub"
                      title="Reply"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setReplyOpen((open) => !open)}
                    >
                      <V2Icon name="reply" size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    data-slot="fold-thread"
                    aria-expanded={true}
                    className="v2-icon-btn"
                    aria-label="Fold thread"
                    title="Fold"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setFolded(true)}
                  >
                    <V2Icon name="chevron" size={11} />
                  </button>
                  {onToggleResolve && connectorReady && thread.state !== "pending" && (
                    <button
                      type="button"
                      className="v2-icon-btn"
                      aria-label={isResolved ? "Unresolve" : "Resolve"}
                      title={isResolved ? "Unresolve" : "Resolve"}
                      style={{ width: 22, height: 22 }}
                      onClick={() => onToggleResolve(thread.id)}
                    >
                      <V2Icon name="check" size={12} />
                    </button>
                  )}
                </span>
              )}
            </div>

            <div style={{ fontSize: 13, lineHeight: "20px", color: "var(--v2-text)" }}>
              {entry.body}
            </div>
          </div>
        ))}

        {connectorReady && onReply && !isResolved && replyOpen && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 2 }}>
            <input
              ref={replyInputRef}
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
              style={{
                flex: 1,
                height: 28,
                padding: "0 9px",
                borderRadius: 7,
                border: "1px solid var(--v2-line-strong)",
                background: "var(--v2-canvas)",
                color: "var(--v2-text)",
                fontFamily: "var(--v2-font-ui)",
                fontSize: 12.5,
                outline: "none",
              }}
            />
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              disabled={!reply.trim()}
              onClick={() => {
                if (!reply.trim()) return;
                onReply(thread.id, reply.trim());
                setReply("");
                setReplyOpen(false);
              }}
            >
              Reply
            </button>
          </div>
        )}

        {!connectorReady && (
          <div style={{ fontSize: 11.5, color: "var(--v2-faint)", paddingTop: 2 }}>
            Sign in with GitHub CLI to reply
          </div>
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
    <div
      data-slot="github-review-submit"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 10,
        padding: "9px 12px",
        borderRadius: 10,
        boxShadow: "inset 0 0 0 1px var(--v2-line)",
        background: "var(--v2-gh-head)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
        <V2Icon name="github" size={14} style={{ color: "var(--v2-muted)" }} />
        <span style={{ fontWeight: 540 }}>
          {pendingCount > 0 ? `${pendingCount} pending` : "Review"}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {(
          [
            { id: "COMMENT", label: "Comment" },
            { id: "APPROVE", label: "Approve" },
            { id: "REQUEST_CHANGES", label: "Request changes" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            className="v2-btn v2-btn-ghost"
            style={{
              height: 26,
              padding: "0 9px",
              fontSize: 12,
              background: event === opt.id ? "var(--v2-fill-strong)" : undefined,
              color: event === opt.id ? "var(--v2-text)" : "var(--v2-muted)",
            }}
            onClick={() => setEvent(opt.id)}
          >
            {opt.label}
          </button>
        ))}
        <button
          type="button"
          className="v2-btn v2-btn-primary"
          disabled={!review.connectorReady || pendingCount === 0}
          onClick={() => onSubmit(event)}
          style={{ height: 26, fontSize: 12 }}
        >
          Submit review
        </button>
      </div>
    </div>
  );
}
