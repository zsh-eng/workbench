import { useState } from "react";
import type {
  AgentCommentThread,
  GitHubCommentThread,
  GitHubReviewEvent,
  GitHubReviewState,
} from "../behaviors/comments";
import { V2Icon } from "../theme/icons";

/**
 * Local Agent Comment Card:
 * Warm amber-tinted local surface, distinct "Draft / Sent to Agent / Replied" badge,
 * inline user reply + agent reply simulation or real dispatch.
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
  const [reply, setReply] = useState("");
  const badgeText =
    thread.status === "draft"
      ? "Local draft"
      : thread.status === "sent"
        ? "Sent to agent"
        : thread.status === "replied"
          ? "Agent replied"
          : "Resolved";

  return (
    <div
      data-slot="agent-comment"
      data-status={thread.status}
      style={{
        borderRadius: "var(--v2-radius-md)",
        border: "1px solid var(--v2-agent-border)",
        borderLeftWidth: 3,
        background: "var(--v2-agent-bg)",
        overflow: "hidden",
        opacity: thread.status === "resolved" ? 0.68 : 1,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "7px 10px",
          background: "var(--v2-agent-head)",
          borderBottom: "1px solid var(--v2-agent-border)",
          fontSize: 11.5,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <V2Icon name="sparkle" size={12} style={{ color: "var(--v2-agent-accent)" }} />
          <span style={{ fontWeight: 600, color: "var(--v2-agent-accent)" }}>Agent note</span>
          <span
            className="v2-mono"
            style={{
              color: "var(--v2-muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {thread.path}:{thread.line}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            className="v2-pill"
            style={{
              background: "var(--v2-canvas)",
              border: "1px solid var(--v2-agent-border)",
              color: "var(--v2-agent-accent)",
            }}
          >
            {badgeText}
          </span>
          {onToggleResolve && (
            <button
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{ height: 22, padding: "0 6px", fontSize: 11 }}
              onClick={() => onToggleResolve(thread.id)}
            >
              {thread.status === "resolved" ? "Reopen" : "Resolve"}
            </button>
          )}
        </div>
      </div>

      <div style={{ padding: "9px 11px", display: "flex", flexDirection: "column", gap: 8 }}>
        {thread.replies.map((entry) => (
          <div
            key={entry.id}
            style={{
              paddingLeft: entry.role === "agent" ? 8 : 0,
              borderLeft: entry.role === "agent" ? "2px solid var(--v2-agent-accent)" : undefined,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 2,
                fontSize: 11.5,
              }}
            >
              <span style={{ fontWeight: 600 }}>{entry.author}</span>
              {entry.role === "agent" && (
                <span
                  className="v2-pill"
                  style={{
                    height: 16,
                    fontSize: 10,
                    background: "var(--v2-agent-head)",
                    color: "var(--v2-agent-accent)",
                  }}
                >
                  agent
                </span>
              )}
              <span style={{ color: "var(--v2-faint)", marginLeft: "auto" }}>
                {entry.createdAt}
              </span>
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>{entry.body}</div>
          </div>
        ))}

        {thread.status !== "resolved" && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 4 }}>
            {onUserReply && (
              <input
                type="text"
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && reply.trim()) {
                    onUserReply(thread.id, reply.trim());
                    setReply("");
                  }
                }}
                placeholder="Follow up with agent…"
                style={{
                  flex: 1,
                  height: 28,
                  padding: "0 8px",
                  borderRadius: "var(--v2-radius-sm)",
                  border: "1px solid var(--v2-line-strong)",
                  background: "var(--v2-canvas)",
                  color: "var(--v2-text)",
                  fontSize: 12,
                  outline: "none",
                }}
              />
            )}
            {thread.status === "draft" && onSendToAgent && (
              <button
                type="button"
                className="v2-btn v2-btn-primary"
                onClick={() => onSendToAgent(thread.id)}
              >
                <V2Icon name="send" size={12} />
                Send to agent
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Remote GitHub PR Comment Card:
 * Cool GitHub-framed surface with host badge (supports Enterprise domains),
 * Pending / Submitted / Outdated / Resolved status, and explicit connector guard.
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
  const [reply, setReply] = useState("");
  const stateTone =
    thread.state === "pending"
      ? { bg: "var(--v2-warning-soft)", fg: "var(--v2-warning)", label: "Pending review" }
      : thread.state === "resolved"
        ? { bg: "var(--v2-purple-soft)", fg: "var(--v2-purple)", label: "Resolved" }
        : thread.state === "outdated"
          ? { bg: "var(--v2-hover)", fg: "var(--v2-muted)", label: "Outdated" }
          : { bg: "var(--v2-green-soft)", fg: "var(--v2-green)", label: "On GitHub" };

  return (
    <div
      data-slot="github-comment"
      data-state={thread.state}
      style={{
        borderRadius: "var(--v2-radius-md)",
        border: "1px solid var(--v2-gh-border)",
        background: "var(--v2-gh-bg)",
        overflow: "hidden",
        opacity: thread.state === "resolved" ? 0.72 : 1,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "7px 10px",
          background: "var(--v2-gh-head)",
          borderBottom: "1px solid var(--v2-gh-border)",
          fontSize: 11.5,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <V2Icon name="github" size={13} style={{ color: "var(--v2-text)" }} />
          <span style={{ fontWeight: 600 }}>GitHub PR #{thread.prNumber}</span>
          <span className="v2-mono" style={{ color: "var(--v2-faint)", fontSize: 11 }}>
            {thread.host}
          </span>
          <span
            className="v2-mono"
            style={{
              color: "var(--v2-muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {thread.path}:{thread.line}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="v2-pill" style={{ background: stateTone.bg, color: stateTone.fg }}>
            {stateTone.label}
          </span>
          {onToggleResolve && connectorReady && thread.state !== "pending" && (
            <button
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{ height: 22, padding: "0 6px", fontSize: 11 }}
              onClick={() => onToggleResolve(thread.id)}
            >
              {thread.state === "resolved" ? "Unresolve" : "Resolve"}
            </button>
          )}
        </div>
      </div>

      <div style={{ padding: "9px 11px", display: "flex", flexDirection: "column", gap: 9 }}>
        {thread.replies.map((entry) => (
          <div key={entry.id}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11.5,
                marginBottom: 2,
              }}
            >
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  background: "var(--v2-selected)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 10,
                  fontWeight: 600,
                }}
              >
                {entry.author.slice(0, 1).toUpperCase()}
              </span>
              <span style={{ fontWeight: 600 }}>@{entry.author}</span>
              <span style={{ color: "var(--v2-faint)", marginLeft: "auto" }}>
                {entry.createdAt}
              </span>
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.5, paddingLeft: 24 }}>{entry.body}</div>
          </div>
        ))}

        {connectorReady && onReply && thread.state !== "resolved" ? (
          <div style={{ display: "flex", alignItems: "center", gap: 6, paddingLeft: 24 }}>
            <input
              type="text"
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && reply.trim()) {
                  onReply(thread.id, reply.trim());
                  setReply("");
                }
              }}
              placeholder={`Reply on ${thread.host}…`}
              style={{
                flex: 1,
                height: 28,
                padding: "0 8px",
                borderRadius: "var(--v2-radius-sm)",
                border: "1px solid var(--v2-gh-border)",
                background: "var(--v2-canvas)",
                color: "var(--v2-text)",
                fontSize: 12,
                outline: "none",
              }}
            />
            <button
              type="button"
              className="v2-btn"
              disabled={!reply.trim()}
              onClick={() => {
                if (!reply.trim()) return;
                onReply(thread.id, reply.trim());
                setReply("");
              }}
            >
              Post to GitHub
            </button>
          </div>
        ) : (
          !connectorReady && (
            <div
              style={{
                fontSize: 11.5,
                color: "var(--v2-faint)",
                paddingLeft: 24,
              }}
            >
              Read-only — run{" "}
              <code className="v2-mono">gh auth login --hostname {thread.host}</code> to post
              comments.
            </div>
          )
        )}
      </div>
    </div>
  );
}

/** Explicit remote submission bar for batched pending GitHub review comments. */
export function GitHubReviewSubmitBar({
  review,
  onSubmit,
}: {
  review: GitHubReviewState;
  onSubmit: (event: GitHubReviewEvent) => void;
}) {
  const pendingCount = review.threads.filter((thread) => thread.state === "pending").length;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "8px 12px",
        borderRadius: "var(--v2-radius-md)",
        border: "1px solid var(--v2-gh-border)",
        background: "var(--v2-gh-head)",
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <V2Icon name="github" size={14} />
        {review.connectorReady ? (
          <span>
            <strong>{pendingCount}</strong> pending {pendingCount === 1 ? "comment" : "comments"}{" "}
            for <span className="v2-mono">{review.host}</span>
            {review.lastSubmitted && (
              <span style={{ color: "var(--v2-muted)", marginLeft: 8 }}>
                · Last submitted: {review.lastSubmitted.event} ({review.lastSubmitted.count})
              </span>
            )}
          </span>
        ) : (
          <span style={{ color: "var(--v2-muted)" }}>
            GitHub connector disconnected for <span className="v2-mono">{review.host}</span>
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          className="v2-btn"
          disabled={!review.connectorReady}
          onClick={() => onSubmit("COMMENT")}
        >
          Comment
        </button>
        <button
          type="button"
          className="v2-btn"
          disabled={!review.connectorReady}
          onClick={() => onSubmit("REQUEST_CHANGES")}
        >
          Request changes
        </button>
        <button
          type="button"
          className="v2-btn v2-btn-accent"
          disabled={!review.connectorReady}
          onClick={() => onSubmit("APPROVE")}
        >
          <V2Icon name="check" size={12} />
          Approve on GitHub
        </button>
      </div>
    </div>
  );
}
