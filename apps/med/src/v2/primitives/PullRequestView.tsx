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
  const stateTone =
    pr.state === "open"
      ? { bg: "var(--v2-green-soft)", fg: "var(--v2-green)", label: "Open" }
      : pr.state === "merged"
        ? { bg: "var(--v2-purple-soft)", fg: "var(--v2-purple)", label: "Merged" }
        : pr.state === "draft"
          ? { bg: "var(--v2-hover)", fg: "var(--v2-muted)", label: "Draft" }
          : { bg: "var(--v2-red-soft)", fg: "var(--v2-red)", label: "Closed" };

  return (
    <div data-slot="pr-page" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Header */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="v2-pill" style={{ background: stateTone.bg, color: stateTone.fg }}>
              <V2Icon name="pr" size={11} />
              {stateTone.label}
            </span>
            <span
              className="v2-pill v2-mono"
              style={{
                background: "var(--v2-gh-head)",
                border: "1px solid var(--v2-gh-border)",
                color: "var(--v2-text)",
              }}
              title="Multi-host gh CLI target (--hostname)"
            >
              <V2Icon name="github" size={11} />
              {pr.host}/{pr.owner}/{pr.repo}#{pr.number}
            </span>
            <span className="v2-mono" style={{ fontSize: 11.5, color: "var(--v2-muted)" }}>
              {pr.baseBranch} ← {pr.headBranch}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {onToggleConnector && (
              <button type="button" className="v2-btn" onClick={onToggleConnector}>
                <V2Icon name="github" size={12} />
                gh auth: {review.connectorReady ? "connected" : "disconnected"}
              </button>
            )}
            {onOpenInThread && (
              <button type="button" className="v2-btn v2-btn-primary" onClick={onOpenInThread}>
                <V2Icon name="thread" size={12} />
                Review with agent
              </button>
            )}
          </div>
        </div>

        <h1 style={{ margin: 0, fontSize: 19, fontWeight: 600, letterSpacing: "-0.02em" }}>
          {pr.title}
        </h1>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            fontSize: 12,
            color: "var(--v2-muted)",
            flexWrap: "wrap",
          }}
        >
          <span>
            Opened by <strong style={{ color: "var(--v2-text)" }}>@{pr.author}</strong> ·{" "}
            {pr.createdAt}
          </span>
          <span className="v2-mono" style={{ display: "inline-flex", gap: 5 }}>
            <span style={{ color: "var(--v2-green)" }}>+{pr.added}</span>
            <span style={{ color: "var(--v2-red)" }}>−{pr.removed}</span>
            <span>· {pr.changedFiles} files</span>
          </span>
          <span>
            Checks:{" "}
            <strong style={{ color: failedChecks ? "var(--v2-red)" : "var(--v2-green)" }}>
              {passedChecks}/{pr.checks.length} passed
            </strong>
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
            { id: "overview", label: "Overview & Timeline" },
            { id: "files", label: `Files Changed (${pr.changedFiles})` },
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
                padding: "8px 12px",
                border: 0,
                borderBottom: active ? "2px solid var(--v2-text)" : "2px solid transparent",
                background: "transparent",
                color: active ? "var(--v2-text)" : "var(--v2-muted)",
                fontSize: 12.5,
                fontWeight: active ? 600 : 500,
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Overview + Timeline + CI Checks */}
      {tab === "overview" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 250px",
            gap: 18,
            alignItems: "start",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
            <div
              style={{
                padding: "14px 16px",
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-gh-border)",
                background: "var(--v2-gh-bg)",
              }}
            >
              <MarkdownSurface markdown={pr.body} />
            </div>

            {/* Chronological Timeline */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 0,
                paddingLeft: 14,
                borderLeft: "2px solid var(--v2-line)",
              }}
            >
              {pr.timeline.map((event) => (
                <div
                  key={event.id}
                  style={{ position: "relative", paddingLeft: 14, paddingBottom: 14 }}
                >
                  <span
                    style={{
                      position: "absolute",
                      left: -6,
                      top: 5,
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background:
                        event.kind === "review" && event.verdict === "APPROVED"
                          ? "var(--v2-green)"
                          : event.kind === "review" && event.verdict === "CHANGES_REQUESTED"
                            ? "var(--v2-warning)"
                            : "var(--v2-line-strong)",
                      border: "2px solid var(--v2-canvas)",
                    }}
                  />
                  {event.kind === "commits" && (
                    <div
                      style={{
                        borderRadius: "var(--v2-radius-md)",
                        border: "1px solid var(--v2-line)",
                        background: "var(--v2-panel)",
                        padding: "8px 10px",
                      }}
                    >
                      <div style={{ fontSize: 11.5, color: "var(--v2-muted)", marginBottom: 6 }}>
                        Pushed {event.commits.length}{" "}
                        {event.commits.length === 1 ? "commit" : "commits"} · {event.at}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                        {event.commits.map((commit) => (
                          <div
                            key={commit.sha}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 12,
                            }}
                          >
                            <V2Icon name="commit" size={13} style={{ color: "var(--v2-faint)" }} />
                            <span style={{ flex: 1, fontWeight: 500 }}>{commit.message}</span>
                            <span
                              className="v2-mono"
                              style={{ fontSize: 11, color: "var(--v2-accent)" }}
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
                        borderRadius: "var(--v2-radius-md)",
                        border: "1px solid var(--v2-gh-border)",
                        background: "var(--v2-gh-bg)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          padding: "6px 10px",
                          background: "var(--v2-gh-head)",
                          borderBottom: event.body ? "1px solid var(--v2-gh-border)" : undefined,
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <strong>@{event.author}</strong>
                        <span
                          className="v2-pill"
                          style={{
                            background:
                              event.verdict === "APPROVED"
                                ? "var(--v2-green-soft)"
                                : "var(--v2-warning-soft)",
                            color:
                              event.verdict === "APPROVED"
                                ? "var(--v2-green)"
                                : "var(--v2-warning)",
                          }}
                        >
                          {event.verdict === "APPROVED"
                            ? "Approved"
                            : event.verdict === "CHANGES_REQUESTED"
                              ? "Requested changes"
                              : "Reviewed"}
                        </span>
                        <span
                          style={{ marginLeft: "auto", color: "var(--v2-faint)", fontSize: 11 }}
                        >
                          {event.at}
                        </span>
                      </div>
                      {event.body && (
                        <div style={{ padding: "8px 10px", fontSize: 12.5, lineHeight: 1.5 }}>
                          {event.body}
                        </div>
                      )}
                    </div>
                  )}
                  {event.kind === "comment" && (
                    <div
                      style={{
                        borderRadius: "var(--v2-radius-md)",
                        border: "1px solid var(--v2-gh-border)",
                        background: "var(--v2-gh-bg)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          padding: "6px 10px",
                          background: "var(--v2-gh-head)",
                          borderBottom: "1px solid var(--v2-gh-border)",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <V2Icon name="github" size={12} />
                        <strong>@{event.author}</strong>
                        {event.authorAssociation && (
                          <span
                            className="v2-pill"
                            style={{
                              background: "var(--v2-canvas)",
                              border: "1px solid var(--v2-gh-border)",
                              color: "var(--v2-muted)",
                            }}
                          >
                            {event.authorAssociation}
                          </span>
                        )}
                        <span
                          style={{ marginLeft: "auto", color: "var(--v2-faint)", fontSize: 11 }}
                        >
                          {event.at}
                        </span>
                      </div>
                      <div style={{ padding: "8px 10px", fontSize: 12.5, lineHeight: 1.5 }}>
                        {event.body}
                      </div>
                    </div>
                  )}
                  {event.kind === "force-push" && (
                    <div style={{ fontSize: 12, color: "var(--v2-muted)" }}>
                      <strong>@{event.actor}</strong> force-pushed{" "}
                      <span className="v2-mono">{event.beforeSha}</span> →{" "}
                      <span className="v2-mono">{event.afterSha}</span> · {event.at}
                    </div>
                  )}
                </div>
              ))}

              {localComments.map((item) => (
                <div
                  key={item.id}
                  style={{ position: "relative", paddingLeft: 14, paddingBottom: 14 }}
                >
                  <span
                    style={{
                      position: "absolute",
                      left: -6,
                      top: 5,
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: "var(--v2-accent)",
                      border: "2px solid var(--v2-canvas)",
                    }}
                  />
                  <div
                    style={{
                      borderRadius: "var(--v2-radius-md)",
                      border: "1px solid var(--v2-gh-border)",
                      background: "var(--v2-gh-bg)",
                      padding: "8px 10px",
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ fontSize: 11.5, color: "var(--v2-muted)", marginBottom: 4 }}>
                      <strong style={{ color: "var(--v2-text)" }}>@{item.author}</strong> posted via
                      gh ({pr.host}) · {item.at}
                    </div>
                    {item.body}
                  </div>
                </div>
              ))}
            </div>

            {/* Post issue comment to GitHub */}
            <div
              style={{
                display: "flex",
                gap: 8,
                padding: 10,
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-gh-border)",
                background: "var(--v2-gh-head)",
              }}
            >
              <input
                type="text"
                value={issueComment}
                disabled={!review.connectorReady}
                onChange={(event) => setIssueComment(event.target.value)}
                placeholder={
                  review.connectorReady
                    ? `Comment on ${pr.host}/${pr.owner}/${pr.repo}#${pr.number}…`
                    : `Connect gh CLI (${pr.host}) to post comments`
                }
                style={{
                  flex: 1,
                  height: 30,
                  padding: "0 10px",
                  borderRadius: "var(--v2-radius-sm)",
                  border: "1px solid var(--v2-gh-border)",
                  background: "var(--v2-canvas)",
                  color: "var(--v2-text)",
                  fontSize: 12.5,
                  outline: "none",
                }}
              />
              <button
                type="button"
                className="v2-btn v2-btn-accent"
                disabled={!review.connectorReady || !issueComment.trim()}
                onClick={() => {
                  setLocalComments((prev) => [
                    ...prev,
                    {
                      id: `gh-local-${prev.length}`,
                      author: review.viewerLogin ?? "you",
                      body: issueComment.trim(),
                      at: "just now",
                    },
                  ]);
                  setIssueComment("");
                }}
              >
                Post to GitHub
              </button>
            </div>
          </div>

          {/* Right column: Reviewers + Checks */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: 12,
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
              }}
            >
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: "var(--v2-muted)",
                  marginBottom: 8,
                }}
              >
                Reviewers
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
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
                        fontSize: 11,
                        fontWeight: 550,
                        color:
                          rev.state === "approved"
                            ? "var(--v2-green)"
                            : rev.state === "changes"
                              ? "var(--v2-warning)"
                              : "var(--v2-faint)",
                      }}
                    >
                      {rev.state}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
              }}
            >
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: "var(--v2-muted)",
                  marginBottom: 8,
                }}
              >
                Checks ({passedChecks}/{pr.checks.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {pr.checks.map((check) => {
                  const open = expandedCheckId === check.id;
                  return (
                    <div key={check.id}>
                      <button
                        type="button"
                        onClick={() => setExpandedCheckId(open ? null : check.id)}
                        style={{
                          width: "100%",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "4px 6px",
                          borderRadius: "var(--v2-radius-sm)",
                          border: 0,
                          background: open ? "var(--v2-selected)" : "transparent",
                          color: "var(--v2-text)",
                          fontSize: 12,
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <V2Icon
                          name={
                            check.status === "passed"
                              ? "check"
                              : check.status === "failed"
                                ? "x"
                                : "alert"
                          }
                          size={12}
                          style={{
                            color:
                              check.status === "passed"
                                ? "var(--v2-green)"
                                : check.status === "failed"
                                  ? "var(--v2-red)"
                                  : "var(--v2-warning)",
                          }}
                        />
                        <span
                          style={{
                            flex: 1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {check.name}
                        </span>
                        {check.duration && (
                          <span
                            className="v2-mono"
                            style={{ fontSize: 10.5, color: "var(--v2-faint)" }}
                          >
                            {check.duration}
                          </span>
                        )}
                      </button>
                      {open && check.logSnippet && (
                        <pre
                          className="v2-mono"
                          style={{
                            margin: "4px 0 0",
                            padding: 8,
                            borderRadius: "var(--v2-radius-sm)",
                            background: "var(--v2-code-bg)",
                            border: "1px solid var(--v2-line)",
                            fontSize: 10.5,
                            color: "var(--v2-muted)",
                            overflowX: "auto",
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
          </div>
        </div>
      )}

      {/* Tab 2: Files Changed with GitHub pending review */}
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

      {/* Tab 3: Commits */}
      {tab === "commits" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {pr.commits.map((commit) => (
            <div
              key={commit.sha}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 12px",
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
                fontSize: 12.5,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <V2Icon name="commit" size={14} style={{ color: "var(--v2-accent)" }} />
                <div>
                  <div style={{ fontWeight: 550 }}>{commit.message}</div>
                  <div style={{ fontSize: 11.5, color: "var(--v2-muted)" }}>
                    {commit.author} · {commit.authoredAt} · {commit.filesChanged} files
                  </div>
                </div>
              </div>
              <div
                className="v2-mono"
                style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 }}
              >
                <span style={{ color: "var(--v2-green)" }}>+{commit.added}</span>
                <span style={{ color: "var(--v2-red)" }}>−{commit.removed}</span>
                <span
                  className="v2-pill"
                  style={{
                    background: "var(--v2-canvas)",
                    border: "1px solid var(--v2-line-strong)",
                  }}
                >
                  {commit.shortSha}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
