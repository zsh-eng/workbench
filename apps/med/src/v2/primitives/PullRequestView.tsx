import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { GitHubReviewEvent, GitHubReviewState } from "@/v2/behaviors/comments";
import type { PullRequestDetail } from "@/v2/behaviors/pull-request";
import { GitHubReviewSubmitBar } from "@/v2/primitives/CommentCards";
import { Button } from "@/v2/primitives/controls";
import { PullRequestFilesDiff, type DiffFile } from "@/v2/primitives/DiffViewer";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, tokens } from "@/v2/theme/tokens.stylex";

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
      ? { tone: styles.stateOpen, label: "Open", icon: "pr" as const }
      : pr.state === "merged"
        ? { tone: styles.stateMerged, label: "Merged", icon: "merged" as const }
        : pr.state === "draft"
          ? { tone: styles.stateDraft, label: "Draft", icon: "pr" as const }
          : { tone: styles.stateClosed, label: "Closed", icon: "pr" as const };

  return (
    <div data-slot="pr-page" {...stylex.props(styles.page)}>
      {/* Clean editorial header matching PullRequestView.tsx */}
      <div {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerRow)}>
          <div {...stylex.props(styles.heading)}>
            <div {...stylex.props(text.mono, styles.repoLine)}>
              <V2Icon name="github" size={12} />
              <span>
                {pr.owner}/{pr.repo}#{pr.number}
              </span>
            </div>
            <h1 {...stylex.props(styles.title)}>{pr.title}</h1>
          </div>

          <div {...stylex.props(styles.actions)}>
            {onToggleConnector && !review.connectorReady && (
              <Button variant="ghost" onClick={onToggleConnector} xstyle={styles.reconnect}>
                Reconnect GitHub
              </Button>
            )}
            {onOpenInThread && (
              <Button variant="primary" onClick={onOpenInThread}>
                Review with agent
              </Button>
            )}
          </div>
        </div>

        {/* Quiet metadata line */}
        <div {...stylex.props(styles.meta)}>
          <span {...stylex.props(styles.state, stateTone.tone)}>
            <V2Icon name={stateTone.icon} size={13} />
            {stateTone.label}
          </span>
          <span>
            <strong {...stylex.props(styles.metaAuthor)}>@{pr.author}</strong> wants to merge{" "}
            <span {...stylex.props(text.mono, styles.branch)}>{pr.headBranch}</span> into{" "}
            <span {...stylex.props(text.mono, styles.branch)}>{pr.baseBranch}</span>
          </span>
          <span {...stylex.props(text.mono, styles.counts)}>
            <span {...stylex.props(styles.added)}>+{pr.added}</span>
            <span {...stylex.props(styles.removed)}>−{pr.removed}</span>
            <span {...stylex.props(styles.fileCount)}>· {pr.changedFiles} files</span>
          </span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div role="tablist" aria-label="Pull request sections" {...stylex.props(styles.tabs)}>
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
              {...stylex.props(styles.tab, active && styles.tabActive)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Overview + Timeline + Status Sidebar */}
      {tab === "overview" && (
        <div {...stylex.props(styles.overview)}>
          <div {...stylex.props(styles.main)}>
            {/* PR Description */}
            <div {...stylex.props(styles.description)}>
              <MarkdownSurface markdown={pr.body} />
            </div>

            {/* Chronological Timeline */}
            <div {...stylex.props(styles.timeline)}>
              {pr.timeline.map((event) => (
                <div key={event.id} {...stylex.props(styles.event)}>
                  <span
                    {...stylex.props(
                      styles.dot,
                      event.kind === "review" && event.verdict === "APPROVED" && styles.dotApproved,
                      event.kind === "review" &&
                        event.verdict === "CHANGES_REQUESTED" &&
                        styles.dotChanges,
                    )}
                  />
                  {event.kind === "commits" && (
                    <div>
                      <div {...stylex.props(styles.pushed)}>
                        Pushed {event.commits.length}{" "}
                        {event.commits.length === 1 ? "commit" : "commits"} · {event.at}
                      </div>
                      <div {...stylex.props(styles.pushedCommits)}>
                        {event.commits.map((commit) => (
                          <div key={commit.sha} {...stylex.props(styles.pushedCommit)}>
                            <V2Icon name="commit" size={13} xstyle={styles.commitIcon} />
                            <span {...stylex.props(styles.pushedMessage)}>{commit.message}</span>
                            <span {...stylex.props(text.mono, styles.pushedSha)}>
                              {commit.shortSha}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {event.kind === "review" && (
                    <div {...stylex.props(styles.reviewCard)}>
                      <div
                        {...stylex.props(styles.reviewHead, !!event.body && styles.reviewHeadRule)}
                      >
                        <span {...stylex.props(styles.reviewAuthor)}>@{event.author}</span>
                        <span
                          {...stylex.props(
                            styles.verdict,
                            event.verdict === "APPROVED" && styles.verdictApproved,
                          )}
                        >
                          {event.verdict === "APPROVED"
                            ? "approved"
                            : event.verdict === "CHANGES_REQUESTED"
                              ? "requested changes"
                              : "commented"}
                        </span>
                        <span {...stylex.props(styles.reviewTime)}>{event.at}</span>
                      </div>
                      {event.body && <div {...stylex.props(styles.reviewBody)}>{event.body}</div>}
                    </div>
                  )}
                  {event.kind === "comment" && (
                    <div {...stylex.props(styles.commentCard)}>
                      <div {...stylex.props(styles.commentHead)}>
                        <span {...stylex.props(styles.commentAuthor)}>@{event.author}</span>
                        <span {...stylex.props(styles.commentTime)}>{event.at}</span>
                      </div>
                      <div {...stylex.props(styles.commentBody)}>{event.body}</div>
                    </div>
                  )}
                </div>
              ))}

              {localComments.map((comment) => (
                <div key={comment.id} {...stylex.props(styles.event)}>
                  <span {...stylex.props(styles.dot, styles.dotLocal)} />
                  <div {...stylex.props(styles.commentCard)}>
                    <div {...stylex.props(styles.commentHead)}>
                      <span {...stylex.props(styles.commentAuthor)}>@{comment.author}</span>
                      <span {...stylex.props(styles.commentTime)}>{comment.at}</span>
                    </div>
                    <div {...stylex.props(styles.commentBody)}>{comment.body}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Quiet PR comment input */}
            {review.connectorReady && (
              <div {...stylex.props(styles.composer)}>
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
                  placeholder="Write a comment…"
                  {...stylex.props(styles.input)}
                />
                <Button
                  variant="primary"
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
                </Button>
              </div>
            )}
          </div>

          {/* Right status card matching PullRequestView.tsx */}
          <aside {...stylex.props(styles.status)}>
            <div {...stylex.props(styles.statusSection)}>
              <div {...stylex.props(styles.reviewersTitle)}>Reviewers</div>
              <div {...stylex.props(styles.reviewers)}>
                {pr.reviewers.map((rev) => (
                  <div key={rev.login} {...stylex.props(styles.reviewer)}>
                    <span>@{rev.login}</span>
                    <span
                      {...stylex.props(
                        styles.reviewerState,
                        rev.state === "approved" && styles.reviewerApproved,
                        rev.state === "changes" && styles.reviewerChanges,
                      )}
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

            <div {...stylex.props(styles.statusSection, styles.statusSectionRule)}>
              <div {...stylex.props(styles.checksHead)}>
                <span {...stylex.props(styles.checksTitle)}>Checks</span>
                <span
                  {...stylex.props(
                    text.num,
                    styles.checksCount,
                    failedChecks ? styles.checksFailed : styles.checksPassed,
                  )}
                >
                  {passedChecks}/{pr.checks.length}
                </span>
              </div>
              <div {...stylex.props(styles.checks)}>
                {pr.checks.map((check) => {
                  const open = expandedCheckId === check.id;
                  const icon =
                    check.status === "passed"
                      ? ("check" as const)
                      : check.status === "failed"
                        ? ("x" as const)
                        : ("clock" as const);
                  const tone =
                    check.status === "passed"
                      ? styles.checkPassed
                      : check.status === "failed"
                        ? styles.checkFailed
                        : styles.checkPending;
                  return (
                    <div key={check.id}>
                      <button
                        type="button"
                        onClick={() => setExpandedCheckId(open ? null : check.id)}
                        {...stylex.props(styles.check)}
                      >
                        <V2Icon name={icon} size={12} xstyle={tone} />
                        <span {...stylex.props(text.truncate, styles.checkName)}>{check.name}</span>
                        <span {...stylex.props(text.mono, styles.checkDuration)}>
                          {check.duration}
                        </span>
                      </button>
                      {open && check.logSnippet && (
                        <pre
                          {...stylex.props(
                            text.mono,
                            styles.log,
                            check.status === "failed" && styles.logFailed,
                          )}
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
        <div {...stylex.props(styles.files)}>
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
        <div {...stylex.props(styles.commits)}>
          {pr.commits.map((commit, idx) => (
            <div key={commit.sha} {...stylex.props(styles.commit, idx > 0 && styles.commitRule)}>
              <V2Icon name="commit" size={14} xstyle={styles.commitIcon} />
              <span {...stylex.props(styles.commitMessage)}>{commit.message}</span>
              <span {...stylex.props(styles.commitMeta)}>
                @{commit.author} · {commit.authoredAt}
              </span>
              <span {...stylex.props(text.mono, styles.commitSha)}>{commit.shortSha}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const styles = stylex.create({
  page: { display: "flex", flexDirection: "column", gap: 16 },

  // The header: where the pull request lives, its title, its state in a line.
  header: { display: "flex", flexDirection: "column", gap: 7 },
  headerRow: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
  },
  heading: { minWidth: 0, flex: "1" },
  repoLine: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 11.5,
    color: tokens.faint,
    marginBottom: 4,
  },
  title: {
    margin: 0,
    fontSize: 19,
    fontWeight: 600,
    letterSpacing: "-0.02em",
    lineHeight: 1.3,
  },
  actions: { display: "flex", alignItems: "center", gap: 6, flexShrink: 0 },
  reconnect: { fontSize: 12 },
  meta: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: 12,
    rowGap: 4,
    fontSize: 12.5,
    color: tokens.muted,
  },
  state: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    fontWeight: 550,
  },
  stateOpen: { color: tokens.green },
  stateMerged: { color: tokens.accent },
  stateDraft: { color: tokens.muted },
  stateClosed: { color: tokens.red },
  metaAuthor: { color: tokens.text, fontWeight: 500 },
  branch: { color: tokens.text, fontSize: 12 },
  counts: { fontSize: 11.5, display: "inline-flex", gap: 5 },
  added: { color: tokens.green },
  removed: { color: tokens.red },
  fileCount: { color: tokens.faint },

  tabs: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  tab: {
    paddingBlock: 7,
    paddingInline: 11,
    borderWidth: 0,
    borderBottomWidth: 1.5,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
    backgroundColor: "transparent",
    color: tokens.muted,
    fontFamily: font.ui,
    fontSize: 12.5,
    fontWeight: 450,
    cursor: "pointer",
  },
  tabActive: {
    borderBottomColor: tokens.text,
    color: tokens.text,
    fontWeight: 550,
  },

  // Overview: the description and the timeline, with the status card beside them.
  overview: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 248px",
    gap: 20,
    alignItems: "start",
  },
  main: { display: "flex", flexDirection: "column", gap: 18, minWidth: 0 },
  description: {
    paddingBlock: 14,
    paddingInline: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.panel,
  },
  timeline: {
    display: "flex",
    flexDirection: "column",
    paddingLeft: 14,
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.lineStrong,
  },
  event: { position: "relative", paddingLeft: 16, paddingBottom: 16 },
  dot: {
    position: "absolute",
    left: -4.5,
    top: 6,
    width: 8,
    height: 8,
    borderRadius: "50%",
    backgroundColor: tokens.faint,
    boxShadow: `0 0 0 3px ${tokens.canvas}`,
  },
  dotApproved: { backgroundColor: tokens.green },
  dotChanges: { backgroundColor: tokens.warning },
  dotLocal: { backgroundColor: tokens.accent },
  pushed: { fontSize: 12, color: tokens.faint, marginBottom: 6 },
  pushedCommits: { display: "flex", flexDirection: "column", gap: 4 },
  pushedCommit: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 },
  pushedMessage: { flex: "1", color: tokens.text },
  pushedSha: { fontSize: 11.5, color: tokens.faint },
  commitIcon: { color: tokens.faint },
  reviewCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.ghBorder,
    backgroundColor: tokens.ghBg,
    overflow: "hidden",
  },
  reviewHead: {
    paddingBlock: 7,
    paddingInline: 12,
    backgroundColor: tokens.ghHead,
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
  },
  reviewHeadRule: {
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  reviewAuthor: { fontWeight: 550 },
  verdict: { fontWeight: 500, color: tokens.warning },
  verdictApproved: { color: tokens.green },
  reviewTime: { marginLeft: "auto", fontSize: 11, color: tokens.faint },
  reviewBody: { paddingBlock: 9, paddingInline: 12, fontSize: 13, lineHeight: "20px" },
  commentCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.ghBorder,
    backgroundColor: tokens.ghBg,
    paddingBlock: 9,
    paddingInline: 12,
  },
  commentHead: { display: "flex", alignItems: "center", gap: 6, marginBottom: 4 },
  commentAuthor: { fontSize: 12, fontWeight: 550 },
  commentTime: { fontSize: 11, color: tokens.faint },
  commentBody: { fontSize: 13, lineHeight: "20px" },
  composer: { display: "flex", alignItems: "center", gap: 8 },
  input: {
    flex: "1",
    height: 32,
    paddingBlock: 0,
    paddingInline: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    outline: "none",
  },

  // The status card: reviewers, then checks.
  status: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: 4,
    paddingInline: 14,
    borderRadius: 10,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  statusSection: { paddingBlock: 10 },
  statusSectionRule: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  reviewersTitle: { fontSize: 12, fontWeight: 550, marginBottom: 6 },
  reviewers: { display: "flex", flexDirection: "column", gap: 5 },
  reviewer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 12.5,
  },
  reviewerState: { fontSize: 11.5, fontWeight: 500, color: tokens.faint },
  reviewerApproved: { color: tokens.green },
  reviewerChanges: { color: tokens.warning },
  checksHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  checksTitle: { fontSize: 12, fontWeight: 550 },
  checksCount: { fontSize: 11.5 },
  checksPassed: { color: tokens.green },
  checksFailed: { color: tokens.red },
  checks: { display: "flex", flexDirection: "column", gap: 4 },
  check: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 7,
    minHeight: 24,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12,
    textAlign: "left",
    cursor: "pointer",
  },
  checkPassed: { color: tokens.green },
  checkFailed: { color: tokens.red },
  checkPending: { color: tokens.warning },
  checkName: { flex: "1", minWidth: 0 },
  checkDuration: { fontSize: 11, color: tokens.faint },
  log: {
    marginTop: 4,
    marginRight: 0,
    marginBottom: 4,
    marginLeft: 19,
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    backgroundColor: tokens.fill,
    fontSize: 11,
    color: tokens.muted,
    whiteSpace: "pre-wrap",
  },
  logFailed: { color: tokens.red },

  files: { display: "flex", flexDirection: "column", gap: 12 },

  commits: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    overflow: "hidden",
  },
  commit: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    paddingBlock: 9,
    paddingInline: 14,
    fontSize: 12.5,
  },
  commitRule: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  commitMessage: { flex: "1", fontWeight: 480 },
  commitMeta: { fontSize: 12, color: tokens.faint },
  commitSha: { fontSize: 11.5, color: tokens.muted },
});
