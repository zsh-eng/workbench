import { useState } from "react";
import type { GitHubReviewEvent, GitHubReviewState } from "../behaviors/comments";
import type { PullRequestDetail } from "../behaviors/connectors";
import { V2Icon } from "../theme/icons";
import { GitHubReviewSubmitBar } from "./CommentCards";
import { PullRequestFilesDiff, type DiffFile } from "./DiffViewer";
import { MarkdownSurface } from "./MarkdownSurface";

type PrSubTab = "overview" | "files" | "commits";

export function PullRequestView({
  pr,
  files,
  review,
  onToggleConnector,
  onAddGitHubComment,
  onReplyGitHub,
  onToggleResolveGitHub,
  onSubmitReview,
  onOpenInThread,
}: {
  pr: PullRequestDetail;
  files: readonly DiffFile[];
  review: GitHubReviewState;
  onToggleConnector?: () => void;
  onAddGitHubComment: (path: string, line: number, body: string) => void;
  onReplyGitHub: (id: string, body: string) => void;
  onToggleResolveGitHub: (id: string) => void;
  onSubmitReview: (event: GitHubReviewEvent) => void;
  onOpenInThread?: () => void;
}) {
  const [tab, setTab] = useState<PrSubTab>("overview");
  const [expandedCheckId, setExpandedCheckId] = useState<string | null>(null);
  const [issueComment, setIssueComment] = useState("");
  const [localComments, setLocalComments] = useState<
    { id: string; author: string; body: string; at: string }[]
  >([]);

  const passedChecks = pr.checks.filter((c) => c.status === "passed").length;
  const failedChecks = pr.checks.filter((c) => c.status === "failed").length;
  // "The state in a word with its mark, in its colour; no pill."
  const stateTone =
    pr.state === "open"
      ? { color: "var(--v2-green)", label: "Open", icon: "pr" as const }
      : pr.state === "merged"
        ? { color: "var(--v2-purple)", label: "Merged", icon: "merged" as const }
        : pr.state === "draft"
          ? { color: "var(--v2-muted)", label: "Draft", icon: "pr" as const }
          : { color: "var(--v2-red)", label: "Closed", icon: "pr" as const };

  return (
    <div data-slot="pr-page" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Clean editorial header matching PullRequestView.tsx */}
      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              className="v2-mono"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontSize: 11.5,
                color: "var(--v2-faint)",
                marginBottom: 4,
              }}
            >
              <V2Icon name="github" size={12} />
              <span>
                {pr.host}/{pr.owner}/{pr.repo}#{pr.number}
              </span>
            </div>
            <h1
              style={{
                margin: 0,
                fontSize: 19,
                fontWeight: 600,
                letterSpacing: "-0.02em",
                lineHeight: 1.3,
              }}
            >
              {pr.title}
            </h1>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {onToggleConnector && (
              <button
                type="button"
                className="v2-btn v2-btn-ghost"
                onClick={onToggleConnector}
                style={{ fontSize: 12 }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: review.connectorReady ? "var(--v2-green)" : "var(--v2-faint)",
                  }}
                />
                gh: {review.connectorReady ? "connected" : "offline"}
              </button>
            )}
            {onOpenInThread && (
              <button type="button" className="v2-btn v2-btn-primary" onClick={onOpenInThread}>
                Review with agent
              </button>
            )}
          </div>
        </div>

        {/* Quiet metadata line */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            columnGap: 12,
            rowGap: 4,
            fontSize: 12.5,
            color: "var(--v2-muted)",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              color: stateTone.color,
              fontWeight: 550,
            }}
          >
            <V2Icon name={stateTone.icon} size={13} />
            {stateTone.label}
          </span>
          <span>
            <strong style={{ color: "var(--v2-text)", fontWeight: 500 }}>@{pr.author}</strong> wants
            to merge{" "}
            <span className="v2-mono" style={{ color: "var(--v2-text)", fontSize: 12 }}>
              {pr.headBranch}
            </span>{" "}
            into{" "}
            <span className="v2-mono" style={{ color: "var(--v2-text)", fontSize: 12 }}>
              {pr.baseBranch}
            </span>
          </span>
          <span className="v2-mono" style={{ fontSize: 11.5, display: "inline-flex", gap: 5 }}>
            <span style={{ color: "var(--v2-green)" }}>+{pr.added}</span>
            <span style={{ color: "var(--v2-red)" }}>−{pr.removed}</span>
            <span style={{ color: "var(--v2-faint)" }}>· {pr.changedFiles} files</span>
          </span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div
        role="tablist"
        aria-label="Pull request sections"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          borderBottom: "1px solid var(--v2-line)",
        }}
      >
        {(
          [
            { id: "overview", label: "Overview" },
            { id: "files", label: `Files (${pr.changedFiles})` },
            { id: "commits", label: `Commits (${pr.commits.length})` },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              style={{
                padding: "7px 11px",
                border: 0,
                borderBottom: active ? "1.5px solid var(--v2-text)" : "1.5px solid transparent",
                background: "transparent",
                color: active ? "var(--v2-text)" : "var(--v2-muted)",
                fontFamily: "var(--v2-font-ui)",
                fontSize: 12.5,
                fontWeight: active ? 550 : 450,
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Overview + Timeline + Status Sidebar */}
      {tab === "overview" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) 248px",
            gap: 20,
            alignItems: "start",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
            {/* PR Description */}
            <div
              style={{
                padding: "14px 16px",
                borderRadius: 10,
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
              }}
            >
              <MarkdownSurface markdown={pr.body} />
            </div>

            {/* Chronological Timeline */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                paddingLeft: 14,
                borderLeft: "1px solid var(--v2-line-strong)",
              }}
            >
              {pr.timeline.map((event) => (
                <div
                  key={event.id}
                  style={{ position: "relative", paddingLeft: 16, paddingBottom: 16 }}
                >
                  <span
                    style={{
                      position: "absolute",
                      left: -4.5,
                      top: 6,
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background:
                        event.kind === "review" && event.verdict === "APPROVED"
                          ? "var(--v2-green)"
                          : event.kind === "review" && event.verdict === "CHANGES_REQUESTED"
                            ? "var(--v2-warning)"
                            : "var(--v2-faint)",
                      boxShadow: "0 0 0 3px var(--v2-canvas)",
                    }}
                  />
                  {event.kind === "commits" && (
                    <div>
                      <div style={{ fontSize: 12, color: "var(--v2-faint)", marginBottom: 6 }}>
                        Pushed {event.commits.length}{" "}
                        {event.commits.length === 1 ? "commit" : "commits"} · {event.at}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {event.commits.map((commit) => (
                          <div
                            key={commit.sha}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 12.5,
                            }}
                          >
                            <V2Icon name="commit" size={13} style={{ color: "var(--v2-faint)" }} />
                            <span style={{ flex: 1, color: "var(--v2-text)" }}>
                              {commit.message}
                            </span>
                            <span
                              className="v2-mono"
                              style={{ fontSize: 11.5, color: "var(--v2-faint)" }}
                            >
                              {commit.shortSha}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {event.kind === "review" && (
                    <div
                      style={{
                        borderRadius: 10,
                        border: "1px solid var(--v2-gh-border)",
                        background: "var(--v2-gh-bg)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          padding: "7px 12px",
                          background: "var(--v2-gh-head)",
                          borderBottom: event.body ? "1px solid var(--v2-line)" : undefined,
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          fontSize: 12,
                        }}
                      >
                        <span style={{ fontWeight: 550 }}>@{event.author}</span>
                        <span
                          style={{
                            fontWeight: 500,
                            color:
                              event.verdict === "APPROVED"
                                ? "var(--v2-green)"
                                : "var(--v2-warning)",
                          }}
                        >
                          {event.verdict === "APPROVED"
                            ? "approved"
                            : event.verdict === "CHANGES_REQUESTED"
                              ? "requested changes"
                              : "commented"}
                        </span>
                        <span
                          style={{ marginLeft: "auto", fontSize: 11, color: "var(--v2-faint)" }}
                        >
                          {event.at}
                        </span>
                      </div>
                      {event.body && (
                        <div style={{ padding: "9px 12px", fontSize: 13, lineHeight: "20px" }}>
                          {event.body}
                        </div>
                      )}
                    </div>
                  )}
                  {event.kind === "comment" && (
                    <div
                      style={{
                        borderRadius: 10,
                        border: "1px solid var(--v2-gh-border)",
                        background: "var(--v2-gh-bg)",
                        padding: "9px 12px",
                      }}
                    >
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 550 }}>@{event.author}</span>
                        <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>{event.at}</span>
                      </div>
                      <div style={{ fontSize: 13, lineHeight: "20px" }}>{event.body}</div>
                    </div>
                  )}
                </div>
              ))}

              {localComments.map((comment) => (
                <div
                  key={comment.id}
                  style={{ position: "relative", paddingLeft: 16, paddingBottom: 16 }}
                >
                  <span
                    style={{
                      position: "absolute",
                      left: -4.5,
                      top: 6,
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: "var(--v2-accent)",
                      boxShadow: "0 0 0 3px var(--v2-canvas)",
                    }}
                  />
                  <div
                    style={{
                      borderRadius: 10,
                      border: "1px solid var(--v2-gh-border)",
                      background: "var(--v2-gh-bg)",
                      padding: "9px 12px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 550 }}>@{comment.author}</span>
                      <span style={{ fontSize: 11, color: "var(--v2-faint)" }}>{comment.at}</span>
                    </div>
                    <div style={{ fontSize: 13, lineHeight: "20px" }}>{comment.body}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Quiet PR comment input */}
            {review.connectorReady && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="text"
                  value={issueComment}
                  onChange={(event) => setIssueComment(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && issueComment.trim()) {
                      setLocalComments((prev) => [
                        ...prev,
                        {
                          id: `local-${prev.length + 1}`,
                          author: "you",
                          body: issueComment.trim(),
                          at: "just now",
                        },
                      ]);
                      setIssueComment("");
                    }
                  }}
                  placeholder={`Comment on ${pr.host}…`}
                  style={{
                    flex: 1,
                    height: 32,
                    padding: "0 10px",
                    borderRadius: 8,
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
                  disabled={!issueComment.trim()}
                  onClick={() => {
                    if (!issueComment.trim()) return;
                    setLocalComments((prev) => [
                      ...prev,
                      {
                        id: `local-${prev.length + 1}`,
                        author: "you",
                        body: issueComment.trim(),
                        at: "just now",
                      },
                    ]);
                    setIssueComment("");
                  }}
                >
                  Comment
                </button>
              </div>
            )}
          </div>

          {/* Right status card matching PullRequestView.tsx */}
          <aside
            style={{
              display: "flex",
              flexDirection: "column",
              padding: "4px 14px",
              borderRadius: 10,
              boxShadow: "inset 0 0 0 1px var(--v2-line)",
            }}
          >
            <div style={{ paddingBlock: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 550, marginBottom: 6 }}>Reviewers</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                {pr.reviewers.map((rev) => (
                  <div
                    key={rev.login}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12.5,
                    }}
                  >
                    <span>@{rev.login}</span>
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 500,
                        color:
                          rev.state === "approved"
                            ? "var(--v2-green)"
                            : rev.state === "changes"
                              ? "var(--v2-warning)"
                              : "var(--v2-faint)",
                      }}
                    >
                      {rev.state === "approved"
                        ? "Approved"
                        : rev.state === "changes"
                          ? "Changes"
                          : "Pending"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ paddingBlock: 10, borderTop: "1px solid var(--v2-line)" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 6,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 550 }}>Checks</span>
                <span
                  className="v2-num"
                  style={{
                    fontSize: 11.5,
                    color: failedChecks ? "var(--v2-red)" : "var(--v2-green)",
                  }}
                >
                  {passedChecks}/{pr.checks.length}
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {pr.checks.map((check) => {
                  const open = expandedCheckId === check.id;
                  const icon =
                    check.status === "passed"
                      ? ("check" as const)
                      : check.status === "failed"
                        ? ("x" as const)
                        : ("clock" as const);
                  const color =
                    check.status === "passed"
                      ? "var(--v2-green)"
                      : check.status === "failed"
                        ? "var(--v2-red)"
                        : "var(--v2-warning)";
                  return (
                    <div key={check.id}>
                      <button
                        type="button"
                        onClick={() => setExpandedCheckId(open ? null : check.id)}
                        style={{
                          width: "100%",
                          display: "flex",
                          alignItems: "center",
                          gap: 7,
                          minHeight: 24,
                          padding: 0,
                          border: 0,
                          background: "transparent",
                          color: "var(--v2-text)",
                          fontFamily: "var(--v2-font-ui)",
                          fontSize: 12,
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <V2Icon name={icon} size={12} style={{ color }} />
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {check.name}
                        </span>
                        <span
                          className="v2-mono"
                          style={{ fontSize: 11, color: "var(--v2-faint)" }}
                        >
                          {check.duration}
                        </span>
                      </button>
                      {open && check.logSnippet && (
                        <pre
                          className="v2-mono"
                          style={{
                            margin: "4px 0 4px 19px",
                            padding: "6px 8px",
                            borderRadius: 6,
                            background: "var(--v2-fill)",
                            fontSize: 11,
                            color: check.status === "failed" ? "var(--v2-red)" : "var(--v2-muted)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {check.logSnippet}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      )}

      {tab === "files" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <GitHubReviewSubmitBar review={review} onSubmit={onSubmitReview} />
          <PullRequestFilesDiff
            files={files}
            githubComments={review.threads}
            connectorReady={review.connectorReady}
            onAddGitHubComment={onAddGitHubComment}
            onReplyGitHub={onReplyGitHub}
            onToggleResolveGitHub={onToggleResolveGitHub}
          />
        </div>
      )}

      {tab === "commits" && (
        <div
          style={{
            borderRadius: 10,
            border: "1px solid var(--v2-line)",
            overflow: "hidden",
          }}
        >
          {pr.commits.map((commit, idx) => (
            <div
              key={commit.sha}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "9px 14px",
                borderTop: idx > 0 ? "1px solid var(--v2-line)" : undefined,
                fontSize: 12.5,
              }}
            >
              <V2Icon name="commit" size={14} style={{ color: "var(--v2-faint)" }} />
              <span style={{ flex: 1, fontWeight: 480 }}>{commit.message}</span>
              <span style={{ fontSize: 12, color: "var(--v2-faint)" }}>
                @{commit.author} · {commit.authoredAt}
              </span>
              <span className="v2-mono" style={{ fontSize: 11.5, color: "var(--v2-muted)" }}>
                {commit.shortSha}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
