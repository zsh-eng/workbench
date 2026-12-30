import type { CommentSave } from "@/v2/primitives/comments/use-comment-save";
import type { FileDiffMetadata } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { AgentCommentThread, GitHubCommentThread } from "@/v2/behaviors/comments";
import type { CommitDiffData, DiffFile, GuidedReviewData } from "@/v2/behaviors/diff";
import type { CommentAnchor } from "@/v2/behaviors/markdown-comments";
import { CodeWorkers } from "@/v2/primitives/code/CodeWorkers";
import { Button } from "@/v2/primitives/controls";
import { HunkBlock, inputStyle } from "@/v2/primitives/diff/HunkBlock";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

/**
 * In each view, `diffs` is the view's patch as Pierre read it, by path: Pierre
 * draws the lines of every file. Keep a file's object while its diff is the
 * same (`diffsOfPatchAfter`), and Pierre draws nothing again.
 */
type Diffs = ReadonlyMap<string, FileDiffMetadata>;

/**
 * Diff Type 1: Guided Review — arranged narrative sections + markdown + agent notes.
 */
export function GuidedReviewView({
  review,
  diffs,
  agentComments,
  onAddAgentComment,
  onSendAgentComment,
  onUserReplyAgent,
  onToggleResolveAgent,
}: {
  review: GuidedReviewData;
  diffs: Diffs;
  agentComments: readonly AgentCommentThread[];
  onAddAgentComment?: (at: CommentAnchor, body: string) => CommentSave;
  onSendAgentComment: (id: string) => void;
  onUserReplyAgent?: (id: string, body: string) => CommentSave;
  onToggleResolveAgent: (id: string) => void;
}) {
  const [activeSectionId, setActiveSectionId] = useState(review.sections[0]?.id ?? "");
  const activeSection = review.sections.find((s) => s.id === activeSectionId) ?? review.sections[0];

  return (
    <CodeWorkers>
      <div data-slot="guided-review" {...stylex.props(styles.guided)}>
        {/* Clean review header */}
        <div {...stylex.props(styles.guidedHeader)}>
          <div {...stylex.props(styles.titleRow)}>
            <V2Icon name="review" size={14} xstyle={styles.titleIcon} />
            <span {...stylex.props(styles.guidedTitle)}>{review.title}</span>
          </div>
          {review.summary.trim() && <p {...stylex.props(styles.guidedSummary)}>{review.summary}</p>}
        </div>

        {/* Quiet step strip. One step is not a choice, so it shows from two. */}
        {review.sections.length > 1 && (
          <div {...stylex.props(styles.steps)}>
            {review.sections.map((section, idx) => {
              const active = section.id === activeSection?.id;
              return (
                <Button
                  key={section.id}
                  variant="ghost"
                  xstyle={[styles.step, active ? styles.stepActive : styles.stepIdle]}
                  onClick={() => setActiveSectionId(section.id)}
                >
                  <span {...stylex.props(text.num, styles.stepNumber)}>{idx + 1}.</span>
                  <span>{section.title}</span>
                </Button>
              );
            })}
          </div>
        )}

        {activeSection && (
          <div {...stylex.props(styles.section)}>
            {activeSection.narrative.trim() && (
              <div {...stylex.props(styles.narrative)}>
                <MarkdownSurface markdown={activeSection.narrative} />
              </div>
            )}
            {activeSection.files.map((file) => (
              <HunkBlock
                key={file.path}
                file={file}
                diff={diffs.get(file.path)}
                commentMode="agent"
                agentComments={agentComments}
                onAddAgentComment={onAddAgentComment}
                onSendAgentComment={onSendAgentComment}
                onUserReplyAgent={onUserReplyAgent}
                onToggleResolveAgent={onToggleResolveAgent}
              />
            ))}
          </div>
        )}
      </div>
    </CodeWorkers>
  );
}

/**
 * Diff Type 2: Branch / Working Changes Diff — borderless file list, stage/unstage, commit bar.
 */
export function BranchDiffView({
  baseRef,
  headRef,
  files,
  diffs,
  onToggleStage,
  onCommit,
}: {
  baseRef: string;
  headRef: string;
  files: readonly DiffFile[];
  diffs: Diffs;
  onToggleStage?: (path: string) => void;
  onCommit?: (message: string) => void;
}) {
  const [selectedPath, setSelectedPath] = useState(files[0]?.path ?? "");
  const [commitMessage, setCommitMessage] = useState("");
  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];
  const stagedCount = files.filter((f) => f.staged).length;

  return (
    <CodeWorkers>
      <div data-slot="branch-diff" {...stylex.props(styles.stack, styles.branch)}>
        <div {...stylex.props(styles.branchHeader)}>
          <div {...stylex.props(styles.refs)}>
            <V2Icon name="branch" size={14} xstyle={styles.titleIcon} />
            <span {...stylex.props(text.mono, styles.baseRef)}>{baseRef}</span>
            <span {...stylex.props(styles.refArrow)}>→</span>
            <span {...stylex.props(text.mono, styles.headRef)}>{headRef}</span>
          </div>
          <span {...stylex.props(styles.changeCount)}>
            {files.length} changed · {stagedCount} staged
          </span>
        </div>

        <div {...stylex.props(styles.branchBody)}>
          {/* Discreet file tree */}
          <div {...stylex.props(styles.fileList)}>
            {files.map((file) => {
              const active = file.path === activeFile?.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  {...stylex.props(styles.fileRow, active && styles.fileRowActive)}
                >
                  <span
                    role="img"
                    aria-label={file.staged ? "Staged" : "Unstaged"}
                    {...tooltip(file.staged ? "Staged" : "Unstaged")}
                    {...stylex.props(styles.stageDot, file.staged && styles.stageDotStaged)}
                  />
                  <span {...stylex.props(text.mono, text.truncate, styles.fileRowName)}>
                    {file.path.split("/").pop()}
                  </span>
                  <span {...stylex.props(text.mono, styles.fileRowAdded)}>+{file.added}</span>
                </button>
              );
            })}
            {onCommit && (
              <div {...stylex.props(styles.commitForm)}>
                <input
                  type="text"
                  value={commitMessage}
                  onChange={(event) => setCommitMessage(event.target.value)}
                  placeholder="Commit message…"
                  {...stylex.props(inputStyle, styles.commitInput)}
                />
                <Button
                  variant="primary"
                  disabled={stagedCount === 0 || !commitMessage.trim()}
                  onClick={() => {
                    if (!commitMessage.trim()) return;
                    onCommit(commitMessage.trim());
                    setCommitMessage("");
                  }}
                >
                  Commit ({stagedCount})
                </Button>
              </div>
            )}
          </div>

          <div {...stylex.props(styles.activeFile)}>
            {activeFile && (
              <HunkBlock
                file={activeFile}
                diff={diffs.get(activeFile.path)}
                onToggleStage={onToggleStage}
              />
            )}
          </div>
        </div>
      </div>
    </CodeWorkers>
  );
}

/**
 * Diff Type 3: Commit Diff — immutable single-commit snapshot.
 */
export function CommitDiffView({ commit, diffs }: { commit: CommitDiffData; diffs: Diffs }) {
  return (
    <CodeWorkers>
      <div data-slot="commit-diff" {...stylex.props(styles.stack)}>
        <div {...stylex.props(styles.commitHeader)}>
          <div {...stylex.props(styles.titleRow)}>
            <V2Icon name="commit" size={14} xstyle={styles.titleIcon} />
            <span {...stylex.props(styles.commitTitle)}>{commit.title}</span>
          </div>
          <div {...stylex.props(text.mono, styles.commitMeta)}>
            <span {...stylex.props(styles.commitSha)}>{commit.shortSha}</span>
            <span>parent {commit.parentSha}</span>
            <span>
              {commit.author} · {commit.authoredAt}
            </span>
          </div>
        </div>
        {commit.files.map((file) => (
          <HunkBlock key={file.path} file={file} diff={diffs.get(file.path)} />
        ))}
      </div>
    </CodeWorkers>
  );
}

/**
 * Diff helper for GitHub PR Files Changed tab (remote GitHub review comments).
 */
export function PullRequestFilesDiff({
  files,
  diffs,
  githubComments,
  connectorReady,
  onAddGitHubComment,
  onReplyGitHub,
  onToggleResolveGitHub,
}: {
  files: readonly DiffFile[];
  diffs: Diffs;
  githubComments: readonly GitHubCommentThread[];
  connectorReady: boolean;
  onAddGitHubComment: (at: CommentAnchor, body: string) => void;
  onReplyGitHub: (id: string, body: string) => void;
  onToggleResolveGitHub: (id: string) => void;
}) {
  return (
    <CodeWorkers>
      <div {...stylex.props(styles.stack)}>
        {files.map((file) => (
          <HunkBlock
            key={file.path}
            file={file}
            diff={diffs.get(file.path)}
            commentMode="github"
            githubComments={githubComments}
            githubConnectorReady={connectorReady}
            onAddGitHubComment={onAddGitHubComment}
            onReplyGitHub={onReplyGitHub}
            onToggleResolveGitHub={onToggleResolveGitHub}
          />
        ))}
      </div>
    </CodeWorkers>
  );
}

// A panel beside a thread: the list of files has no room beside the lines.
const slim = "@container (max-width: 620px)";

const styles = stylex.create({
  // A column of files under a view's header.
  stack: { display: "flex", flexDirection: "column", gap: 12 },
  titleRow: { display: "flex", alignItems: "center", gap: 8 },
  titleIcon: { color: tokens.muted },

  guided: { display: "flex", flexDirection: "column", gap: 16 },
  guidedHeader: { display: "flex", flexDirection: "column", gap: 5 },
  guidedTitle: { fontSize: 15, fontWeight: 580, letterSpacing: "-0.015em" },
  guidedSummary: { margin: 0, fontSize: 13, color: tokens.muted, lineHeight: 1.55 },
  steps: { display: "flex", flexWrap: "wrap", gap: 4 },
  step: { height: 28, paddingBlock: 0, paddingInline: 10, fontSize: 12 },
  // A plain colour: a step does not change its text colour on hover.
  stepIdle: { color: tokens.muted },
  stepActive: { backgroundColor: tokens.fillStrong, color: tokens.text },
  stepNumber: { color: tokens.faint },
  section: { display: "flex", flexDirection: "column", gap: 14 },
  narrative: {
    paddingBlock: 14,
    paddingInline: 16,
    borderRadius: radius.md,
    backgroundColor: tokens.panel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
  },

  branchHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap",
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  refs: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 },
  baseRef: { color: tokens.muted },
  refArrow: { color: tokens.faint },
  headRef: { fontWeight: 550 },
  changeCount: { fontSize: 12, color: tokens.faint },
  // The view's own width says if the list of files has room beside the lines.
  branch: { containerType: "inline-size" },
  // The lines' column takes the room that is left, and no more: long lines scroll in it.
  branchBody: {
    display: "grid",
    gridTemplateColumns: { default: "216px minmax(0, 1fr)", [slim]: "minmax(0, 1fr)" },
    gap: 14,
    alignItems: "start",
  },
  // In a slim place the list is over the lines, and five files high at most.
  fileList: {
    display: "flex",
    flexDirection: "column",
    gap: 1,
    maxHeight: { default: "none", [slim]: 154 },
    overflowY: { default: "visible", [slim]: "auto" },
  },
  fileRow: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    gap: 7,
    height: 30,
    paddingBlock: 0,
    paddingInline: 9,
    borderWidth: 0,
    borderRadius: 7,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    textAlign: "left",
    cursor: "pointer",
  },
  fileRowActive: { backgroundColor: tokens.fillStrong },
  stageDot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: tokens.lineStrong,
    flexShrink: 0,
  },
  stageDotStaged: { backgroundColor: tokens.green },
  fileRowName: { flex: "1", minWidth: 0, fontSize: 11.5 },
  fileRowAdded: { fontSize: 10.5, color: tokens.green },
  commitForm: { marginTop: 10, display: "flex", flexDirection: "column", gap: 6 },
  commitInput: { paddingInline: 8, fontSize: 12 },
  activeFile: { minWidth: 0 },

  commitHeader: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 10,
    paddingBlock: 10,
    paddingInline: 14,
    borderRadius: radius.md,
    backgroundColor: tokens.panel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
  },
  commitTitle: { fontWeight: 550, fontSize: 13.5 },
  commitMeta: { display: "flex", gap: 10, fontSize: 11.5, color: tokens.faint },
  commitSha: { color: tokens.text },
});
