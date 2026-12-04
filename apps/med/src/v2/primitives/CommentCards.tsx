import { useState } from "react";
import type {
  AgentCommentThread,
  GitHubCommentThread,
  GitHubReviewEvent,
  GitHubReviewState,
} from "../behaviors/comments";
import { V2Icon } from "../theme/icons";

/**
 * Local Agent Comment Card (grounded in Med's NoteCard.tsx):
 * Quiet panel surface, no loud header banner or boxed pills. Text leads;
 * a delicate left rail marks it as a private local note for the agent,
 * and hover/focus reveals Resolve & Reply tools.
 */
export function AgentCommentCard({
  thread,
  onSendToAgent,
  onUserReply,
  onToggleResolve,
}: {
  thread: AgentCommentThread;
  onSendToAgent?: (threadId: string) => void;
  onUserReply?: (threadId: string, body: string) => void;
  onToggleResolve?: (threadId: string) => void;
}) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const statusWord =
    thread.status === "draft"
      ? { text: "Draft", color: "var(--v2-muted)" }
      : thread.status === "sent"
        ? { text: "Sent to agent", color: "var(--v2-accent)" }
        : thread.status === "replied"
          ? { text: "Replied", color: "var(--v2-green)" }
          : { text: "Resolved", color: "var(--v2-faint)" };

  return (
    <div
      data-slot="agent-comment"
      data-status={thread.status}
      className="v2-note-card"
      style={{
        position: "relative",
        borderRadius: 10,
        border: "1px solid var(--v2-line)",
        background: "var(--v2-agent-bg)",
        padding: "10px 12px 9px 14px",
        opacity: thread.status === "resolved" ? 0.62 : 1,
        transition: "border-color 140ms var(--v2-ease-out), opacity 140ms var(--v2-ease-out)",
      }}
    >
      {/* Subtle 2px local-note rail */}
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          top: 9,
          bottom: 9,
          width: 2,
          borderRadius: 2,
          background: "var(--v2-agent-rail)",
        }}
      />

      {/* Quiet inline metadata row — no filled banner, no pill borders */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          marginBottom: 5,
          minHeight: 20,
          fontSize: 12,
        }}
      >
        <V2Icon name="sparkle" size={12} style={{ color: "var(--v2-muted)" }} />
        <span style={{ fontWeight: 550, color: "var(--v2-text)" }}>Agent note</span>
        <span
          className="v2-mono"
          style={{
            fontSize: 11,
            color: "var(--v2-faint)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {thread.path}:{thread.line}
        </span>
        <span
          style={{
            marginLeft: "auto",
            fontSize: 11.5,
            fontWeight: 500,
            color: statusWord.color,
            flexShrink: 0,
          }}
        >
          {statusWord.text}
        </span>
        <span className="v2-card-tools">
          {onUserReply && thread.status !== "resolved" && (
            <button
              type="button"
              className="v2-icon-btn"
              aria-label="Reply to agent note"
              title="Reply"
              style={{ width: 22, height: 22 }}
              onClick={() => setReplyOpen((open) => !open)}
            >
              <V2Icon name="reply" size={12} />
            </button>
          )}
          {onToggleResolve && (
            <button
              type="button"
              className="v2-icon-btn"
              aria-label={thread.status === "resolved" ? "Reopen note" : "Resolve note"}
              title={thread.status === "resolved" ? "Reopen" : "Resolve"}
              style={{ width: 22, height: 22 }}
              onClick={() => onToggleResolve(thread.id)}
            >
              <V2Icon name="check" size={12} />
            </button>
          )}
        </span>
      </div>

      {/* Replies — clean prose stack */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {thread.replies.map((entry, idx) => (
          <div
            key={entry.id}
            style={{
              paddingLeft: entry.role === "agent" ? 10 : 0,
              borderLeft: entry.role === "agent" ? "1.5px solid var(--v2-line-strong)" : undefined,
            }}
          >
            {(idx > 0 || entry.role === "agent") && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginBottom: 2,
                  fontSize: 11.5,
                }}
              >
                <span style={{ fontWeight: 550, color: "var(--v2-text)" }}>{entry.author}</span>
                <span style={{ color: "var(--v2-faint)", fontSize: 11 }}>{entry.createdAt}</span>
              </div>
            )}
            <div style={{ fontSize: 13, lineHeight: "20px", color: "var(--v2-text)" }}>
              {entry.body}
            </div>
            {idx === 0 && entry.role === "user" && (
              <div
                style={{
                  marginTop: 5,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 11.5,
                  color: "var(--v2-faint)",
                }}
              >
                <span>
                  {entry.author} · {entry.createdAt}
                </span>
                {thread.status === "draft" && onSendToAgent && (
                  <button
                    type="button"
                    className="v2-btn v2-btn-primary v2-btn-pill"
                    style={{ height: 24, padding: "0 10px", fontSize: 11.5 }}
                    onClick={() => onSendToAgent(thread.id)}
                  >
                    Send to agent
                  </button>
                )}
              </div>
            )}
          </div>
        ))}

        {replyOpen && thread.status !== "resolved" && onUserReply && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 2 }}>
            <input
              type="text"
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
              placeholder="Follow up with agent…"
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
 * Unmistakably remote GitHub via its crisp top header strip, GitHub mark,
 * @author, Enterprise host, and word-colored state — yet equally restrained.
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
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const stateWord =
    thread.state === "pending"
      ? { color: "var(--v2-warning)", label: "Pending" }
      : thread.state === "resolved"
        ? { color: "var(--v2-faint)", label: "Resolved" }
        : thread.state === "outdated"
          ? { color: "var(--v2-faint)", label: "Outdated" }
          : { color: "var(--v2-green)", label: "On GitHub" };

  return (
    <div
      data-slot="github-comment"
      data-state={thread.state}
      className="v2-note-card"
      style={{
        borderRadius: 10,
        border: "1px solid var(--v2-gh-border)",
        background: "var(--v2-gh-bg)",
        overflow: "hidden",
        opacity: thread.state === "resolved" ? 0.65 : 1,
      }}
    >
      {/* Distinct GitHub header bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          padding: "7px 12px",
          background: "var(--v2-gh-head)",
          borderBottom: "1px solid var(--v2-line)",
          fontSize: 12,
        }}
      >
        <V2Icon name="github" size={13} style={{ color: "var(--v2-muted)" }} />
        <span
          style={{
            fontWeight: 550,
            color: "var(--v2-text)",
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          PR #{thread.prNumber}
        </span>
        <span
          className="v2-mono"
          style={{
            fontSize: 11,
            color: "var(--v2-faint)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {thread.host} · {thread.path}:{thread.line}
        </span>
        <span
          style={{
            marginLeft: "auto",
            fontSize: 11.5,
            fontWeight: 500,
            color: stateWord.color,
            flexShrink: 0,
          }}
        >
          {stateWord.label}
        </span>
        <span className="v2-card-tools">
          {connectorReady && onReply && thread.state !== "resolved" && (
            <button
              type="button"
              className="v2-icon-btn"
              aria-label="Reply on GitHub"
              title="Reply on GitHub"
              style={{ width: 22, height: 22 }}
              onClick={() => setReplyOpen((open) => !open)}
            >
              <V2Icon name="reply" size={12} />
            </button>
          )}
          {onToggleResolve && connectorReady && thread.state !== "pending" && (
            <button
              type="button"
              className="v2-icon-btn"
              aria-label={thread.state === "resolved" ? "Unresolve thread" : "Resolve thread"}
              title={thread.state === "resolved" ? "Unresolve" : "Resolve"}
              style={{ width: 22, height: 22 }}
              onClick={() => onToggleResolve(thread.id)}
            >
              <V2Icon name="check" size={12} />
            </button>
          )}
        </span>
      </div>

      {/* Comments stack */}
      <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
        {thread.replies.map((entry) => (
          <div key={entry.id}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 3,
                fontSize: 12,
              }}
            >
              <span style={{ fontWeight: 550, color: "var(--v2-text)" }}>@{entry.author}</span>
              <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>{entry.createdAt}</span>
            </div>
            <div style={{ fontSize: 13, lineHeight: "20px", color: "var(--v2-text)" }}>
              {entry.body}
            </div>
          </div>
        ))}

        {connectorReady && onReply && thread.state !== "resolved" && replyOpen && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 2 }}>
            <input
              type="text"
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
              placeholder={`Reply on ${thread.host}…`}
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
              Post to GitHub
            </button>
          </div>
        )}

        {!connectorReady && (
          <div
            className="v2-mono"
            style={{
              fontSize: 11,
              color: "var(--v2-faint)",
              paddingTop: 2,
            }}
          >
            gh auth login --hostname {thread.host} to reply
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
        <span style={{ fontWeight: 550 }}>
          {pendingCount > 0 ? `${pendingCount} pending` : "GitHub review"}
        </span>
        <span className="v2-mono" style={{ fontSize: 11, color: "var(--v2-faint)" }}>
          {review.host}
          {review.threads[0] ? ` · #${review.threads[0].prNumber}` : ""}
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
          title={
            review.connectorReady
              ? "Submit review via gh CLI"
              : "Connect gh CLI first to publish to GitHub"
          }
          onClick={() => onSubmit(event)}
          style={{ height: 26, fontSize: 12 }}
        >
          Submit review
        </button>
      </div>
    </div>
  );
}
