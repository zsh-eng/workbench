import type { FileDiffMetadata } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { GitHubReviewEvent, GitHubReviewState } from "@/v2/behaviors/comments";
import type { CommentAnchor } from "@/v2/behaviors/markdown-comments";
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
  diffs,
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
  /** The pull request's patch as Pierre read it, by path. */
  diffs: ReadonlyMap<string, FileDiffMetadata>;
  review: GitHubReviewState;
  onToggleConnector?: () => void;
  onAddGitHubComment: (at: CommentAnchor, body: string) => void;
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
              <MarkdownSurface kind="description" markdown={pr.body} />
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
                  <div {...stylex.props(styles.eventHead)}>
                    {event.kind !== "commits" && (
                      <span {...stylex.props(styles.eventAuthor)}>
                        @{event.kind === "force-push" ? event.actor : event.author}
                      </span>
                    )}
                    <span
                      {...stylex.props(
                        styles.eventWhat,
                        event.kind === "review" &&
                          event.verdict === "CHANGES_REQUESTED" &&
                          styles.verdictChanges,
                        event.kind === "review" &&
                          event.verdict === "APPROVED" &&
                          styles.verdictApproved,
                      )}
                    >
                      {eventWords(event)}
                    </span>
                    <span {...stylex.props(styles.eventTime)}>{event.at}</span>
                  </div>
                  {event.kind === "commits" &&
                    event.commits.map((commit) => (
                      <div key={commit.sha} {...stylex.props(styles.pushedCommit)}>
                        <span {...stylex.props(styles.pushedMessage)}>{commit.message}</span>
                        <span {...stylex.props(text.mono, styles.sha)}>{commit.shortSha}</span>
                      </div>
                    ))}
                  {(event.kind === "review" || event.kind === "comment") && event.body && (
                    <div {...stylex.props(styles.eventBody)}>{event.body}</div>
                  )}
                </div>
              ))}

              {localComments.map((comment) => (
                <div key={comment.id} {...stylex.props(styles.event)}>
                  <span {...stylex.props(styles.dot, styles.dotLocal)} />
                  <div {...stylex.props(styles.eventHead)}>
                    <span {...stylex.props(styles.eventAuthor)}>@{comment.author}</span>
                    <span {...stylex.props(styles.eventWhat)}>commented</span>
                    <span {...stylex.props(styles.eventTime)}>{comment.at}</span>
                  </div>
                  <div {...stylex.props(styles.eventBody)}>{comment.body}</div>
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

          {/* The status column: reviewers, then checks */}
          <aside {...stylex.props(styles.status)}>
            <div>
              <div {...stylex.props(styles.statusTitle)}>Reviewers</div>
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

            <div>
              <div {...stylex.props(styles.statusTitle, styles.checksHead)}>
                <span>Checks</span>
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
            diffs={diffs}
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
              <span {...stylex.props(styles.commitMessage)}>{commit.message}</span>
              <span {...stylex.props(styles.commitMeta)}>
                @{commit.author} · {commit.authoredAt}
              </span>
              <span {...stylex.props(text.mono, styles.sha)}>{commit.shortSha}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** What happened, in the words that follow the author's name. */
function eventWords(event: PullRequestDetail["timeline"][number]) {
  switch (event.kind) {
    case "commits":
      return `Pushed ${event.commits.length} ${event.commits.length === 1 ? "commit" : "commits"}`;
    case "review":
      return event.verdict === "APPROVED"
        ? "approved"
        : event.verdict === "CHANGES_REQUESTED"
          ? "requested changes"
          : "commented";
    case "comment":
      return "commented";
    case "force-push":
      return `force-pushed ${event.beforeSha.slice(0, 7)} → ${event.afterSha.slice(0, 7)}`;
  }
}

const styles = stylex.create({
  page: { display: "flex", flexDirection: "column", gap: 18 },

  // The header: where the pull request lives, its title, its state in a line.
  header: { display: "flex", flexDirection: "column", gap: 8 },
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

  // Every part starts at the page's left edge: the title, the tabs' words,
  // the description, the timeline's dots and the comment field. The
  // timeline's text is one step in, at 24px.
  tabs: {
    display: "flex",
    alignItems: "center",
    gap: 22,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  // The line under the open tab is as wide as its words.
  tab: {
    paddingTop: 6,
    paddingInline: 0,
    paddingBottom: 9,
    marginBottom: -1,
    borderWidth: 0,
    borderBottomWidth: 1.5,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 12.5,
    // One weight, open or not: the tabs do not move when one opens.
    fontWeight: 500,
    cursor: "pointer",
  },
  tabActive: { borderBottomColor: tokens.text, color: tokens.text },

  // Overview: the description and the timeline, with the status column beside them.
  overview: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 232px",
    columnGap: 40,
    alignItems: "start",
    paddingTop: 8,
  },
  main: { display: "flex", flexDirection: "column", gap: 28, minWidth: 0 },
  // Plain text on the page: no card.
  description: { minWidth: 0 },
  // The rail goes through the dots' centres; a dot's left edge is the page's.
  timeline: {
    display: "flex",
    flexDirection: "column",
    marginLeft: 4,
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.line,
  },
  // The rail ends with the last event.
  event: {
    position: "relative",
    paddingLeft: 19,
    paddingBottom: { default: 20, ":last-child": 0 },
  },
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
  // One line for each event: who and what, and the time at the right edge.
  eventHead: {
    display: "flex",
    alignItems: "baseline",
    gap: 6,
    fontSize: 12.5,
    lineHeight: "20px",
  },
  eventAuthor: { fontWeight: 550, color: tokens.text },
  eventWhat: { color: tokens.muted },
  verdictChanges: { color: tokens.warning, fontWeight: 500 },
  verdictApproved: { color: tokens.green, fontWeight: 500 },
  eventTime: { marginLeft: "auto", paddingLeft: 12, fontSize: 11.5, color: tokens.faint },
  eventBody: { marginTop: 2, fontSize: 13, lineHeight: "20px", color: tokens.text },
  pushedCommit: {
    display: "flex",
    alignItems: "baseline",
    gap: 12,
    marginTop: 2,
    fontSize: 13,
    lineHeight: "20px",
  },
  pushedMessage: { flex: "1", minWidth: 0, color: tokens.text },
  sha: { flexShrink: 0, fontSize: 11.5, color: tokens.faint },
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

  // The status column: reviewers, then checks. Plain lists under small titles.
  status: { display: "flex", flexDirection: "column", gap: 24 },
  statusTitle: {
    marginBottom: 6,
    fontSize: 12,
    fontWeight: 500,
    lineHeight: "20px",
    color: tokens.muted,
  },
  reviewers: { display: "flex", flexDirection: "column", gap: 4 },
  reviewer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 24,
    fontSize: 12.5,
  },
  reviewerState: { fontSize: 11.5, fontWeight: 500, color: tokens.faint },
  reviewerApproved: { color: tokens.green },
  reviewerChanges: { color: tokens.warning },
  checksHead: { display: "flex", alignItems: "center", justifyContent: "space-between" },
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
  checkName: { flex: "1", minWidth: 0, fontSize: 12.5 },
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

  // Rows with a hairline between them; no frame.
  commits: { display: "flex", flexDirection: "column", paddingTop: 2 },
  commit: {
    display: "flex",
    alignItems: "baseline",
    gap: 12,
    paddingBlock: 10,
    fontSize: 13,
    lineHeight: "20px",
  },
  commitRule: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  commitMessage: { flex: "1", minWidth: 0 },
  commitMeta: { fontSize: 12, color: tokens.faint },
});
