import * as stylex from "@stylexjs/stylex";
import { useMemo, useState, type ReactNode } from "react";
import type { AgentCommentThread, GitHubCommentThread } from "@/v2/behaviors/comments";
import { focusOnMount } from "@/v2/effects/focus";
import { AgentCommentCard, GitHubCommentCard } from "@/v2/primitives/CommentCards";
import { Button } from "@/v2/primitives/controls";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

export interface DiffLine {
  readonly kind: "context" | "add" | "del";
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}

export interface DiffFile {
  readonly path: string;
  readonly status: "modified" | "added" | "deleted";
  readonly added: number;
  readonly removed: number;
  readonly staged?: boolean;
  readonly hunkHeader: string;
  readonly lines: readonly DiffLine[];
}

export interface GuidedReviewSection {
  readonly id: string;
  readonly title: string;
  readonly narrative: string;
  readonly files: readonly DiffFile[];
}

export interface GuidedReviewData {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly revision: number;
  readonly attachedToSession?: string;
  readonly sections: readonly GuidedReviewSection[];
}

export interface CommitDiffData {
  readonly sha: string;
  readonly shortSha: string;
  readonly title: string;
  readonly author: string;
  readonly authoredAt: string;
  readonly parentSha: string;
  readonly files: readonly DiffFile[];
}

const TS_KEYWORDS = new Set([
  "export",
  "import",
  "from",
  "function",
  "const",
  "let",
  "var",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "type",
  "interface",
  "readonly",
  "async",
  "await",
  "new",
  "throw",
  "try",
  "catch",
  "true",
  "false",
  "null",
  "undefined",
  "typeof",
  "in",
  "of",
  "as",
]);

const TOKEN_RE =
  /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\()|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

type SyntaxKind = "comment" | "string" | "number" | "keyword" | "call";

/** Lightweight syntax tinting using Codex Dark / Codex Light token colours. */
function highlightCodeLine(text: string): ReactNode {
  if (!text) return " ";
  const nodes: ReactNode[] = [];
  let cursor = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > cursor) {
      nodes.push(text.slice(cursor, match.index));
    }
    const token = match[0];
    let kind: SyntaxKind | null = null;
    if (token.startsWith("//")) {
      kind = "comment";
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) {
      kind = "string";
    } else if (/^\d/.test(token)) {
      kind = "number";
    } else if (TS_KEYWORDS.has(token)) {
      kind = "keyword";
    } else if (text[match.index + token.length] === "(") {
      kind = "call";
    }
    if (kind) {
      nodes.push(
        <span key={idx++} {...stylex.props(syntaxStyles[kind])}>
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function HunkBlock({
  file,
  commentMode,
  agentComments,
  githubComments,
  githubConnectorReady,
  onAddAgentComment,
  onSendAgentComment,
  onUserReplyAgent,
  onToggleResolveAgent,
  onAddGitHubComment,
  onReplyGitHub,
  onToggleResolveGitHub,
  onToggleStage,
}: {
  file: DiffFile;
  commentMode?: "agent" | "github" | "none";
  agentComments?: readonly AgentCommentThread[];
  githubComments?: readonly GitHubCommentThread[];
  githubConnectorReady?: boolean;
  onAddAgentComment?: (path: string, line: number, body: string) => void;
  onSendAgentComment?: (id: string) => void;
  onUserReplyAgent?: (id: string, body: string) => void;
  onToggleResolveAgent?: (id: string) => void;
  onAddGitHubComment?: (path: string, line: number, body: string) => void;
  onReplyGitHub?: (id: string, body: string) => void;
  onToggleResolveGitHub?: (id: string) => void;
  onToggleStage?: (path: string) => void;
}) {
  const [draftTarget, setDraftTarget] = useState<{ row: number; line: number } | null>(null);
  const [draftBody, setDraftBody] = useState("");

  const highlighted = useMemo(
    () => file.lines.map((line) => highlightCodeLine(line.text)),
    [file.lines],
  );

  const submitDraft = () => {
    if (draftTarget === null || !draftBody.trim()) return;
    if (commentMode === "agent") onAddAgentComment?.(file.path, draftTarget.line, draftBody.trim());
    if (commentMode === "github")
      onAddGitHubComment?.(file.path, draftTarget.line, draftBody.trim());
    setDraftTarget(null);
    setDraftBody("");
  };

  return (
    <div data-slot="diff-file" {...stylex.props(styles.file)}>
      {/* Quiet file header */}
      <div {...stylex.props(styles.fileHeader)}>
        <div {...stylex.props(styles.fileTitle)}>
          <V2Icon name="files" size={13} xstyle={styles.fileIcon} />
          <span {...stylex.props(text.mono, text.truncate, styles.filePath)}>{file.path}</span>
          <span {...stylex.props(text.mono, styles.fileCounts)}>
            <span {...stylex.props(styles.added)}>+{file.added}</span>
            <span {...stylex.props(styles.removed)}>−{file.removed}</span>
          </span>
        </div>
        {onToggleStage && (
          <Button
            variant="ghost"
            xstyle={styles.stageButton}
            onClick={() => onToggleStage(file.path)}
          >
            {file.staged ? "Unstage" : "Stage"}
          </Button>
        )}
      </div>

      {/* Hunk header */}
      <div {...stylex.props(text.mono, styles.hunkHeader)}>{file.hunkHeader}</div>

      {/* Code lines — hover-revealed + comment affordance */}
      <div {...stylex.props(text.mono, styles.lines)}>
        {file.lines.map((line, index) => {
          const lineNumber = line.newLine ?? line.oldLine ?? index + 1;
          const isNewSide = line.kind !== "del";
          const matchingAgent = isNewSide
            ? (agentComments ?? []).filter((c) => c.path === file.path && c.line === lineNumber)
            : [];
          const matchingGitHub = isNewSide
            ? (githubComments ?? []).filter((c) => c.path === file.path && c.line === lineNumber)
            : [];
          const prefix = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
          const draftOpen = draftTarget?.row === index;
          const canComment =
            isNewSide &&
            (commentMode === "agent" ||
              (commentMode === "github" && Boolean(githubConnectorReady)));

          return (
            <div key={index}>
              <div {...stylex.props(styles.line, lineStyles[line.kind], stylex.defaultMarker())}>
                <span {...stylex.props(styles.lineNumber)}>{line.oldLine ?? ""}</span>
                <span {...stylex.props(styles.lineNumber)}>{line.newLine ?? ""}</span>
                <span {...stylex.props(styles.commentSlot)}>
                  {canComment && (
                    <button
                      type="button"
                      data-open={draftOpen ? "true" : "false"}
                      aria-label={`Comment on ${file.path}:${lineNumber}`}
                      title={
                        commentMode === "github"
                          ? `Add GitHub review comment on line ${lineNumber}`
                          : `Add agent note on line ${lineNumber}`
                      }
                      onClick={() =>
                        setDraftTarget(
                          draftTarget?.row === index ? null : { row: index, line: lineNumber },
                        )
                      }
                      {...stylex.props(styles.addButton, draftOpen && styles.addButtonOpen)}
                    >
                      <V2Icon name="plus" size={10} />
                    </button>
                  )}
                </span>
                <span {...stylex.props(styles.prefix, prefixStyles[line.kind])}>{prefix}</span>
                <span {...stylex.props(styles.code)}>{highlighted[index]}</span>
              </div>

              {draftTarget?.row === index && (
                <div
                  {...stylex.props(
                    styles.draft,
                    commentMode === "github" ? styles.draftGitHub : styles.draftAgent,
                  )}
                >
                  <input
                    ref={focusOnMount}
                    type="text"
                    value={draftBody}
                    onChange={(event) => setDraftBody(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") submitDraft();
                      if (event.key === "Escape") setDraftTarget(null);
                    }}
                    placeholder={
                      commentMode === "github"
                        ? `Add pending GitHub comment on line ${lineNumber}…`
                        : `Add agent note on line ${lineNumber}…`
                    }
                    {...stylex.props(styles.input, styles.draftInput)}
                  />
                  <Button variant="primary" onClick={submitDraft}>
                    {commentMode === "github" ? "Add pending" : "Add note"}
                  </Button>
                  <Button variant="ghost" onClick={() => setDraftTarget(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {(matchingAgent.length > 0 || matchingGitHub.length > 0) && (
                <div {...stylex.props(styles.comments)}>
                  {matchingAgent.map((thread) => (
                    <AgentCommentCard
                      key={thread.id}
                      thread={thread}
                      onSendToAgent={onSendAgentComment}
                      onUserReply={onUserReplyAgent}
                      onToggleResolve={onToggleResolveAgent}
                    />
                  ))}
                  {matchingGitHub.map((thread) => (
                    <GitHubCommentCard
                      key={thread.id}
                      thread={thread}
                      connectorReady={Boolean(githubConnectorReady)}
                      onReply={onReplyGitHub}
                      onToggleResolve={onToggleResolveGitHub}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Diff Type 1: Guided Review — arranged narrative sections + markdown + agent notes.
 */
export function GuidedReviewView({
  review,
  agentComments,
  onAddAgentComment,
  onSendAgentComment,
  onUserReplyAgent,
  onToggleResolveAgent,
}: {
  review: GuidedReviewData;
  agentComments: readonly AgentCommentThread[];
  onAddAgentComment: (path: string, line: number, body: string) => void;
  onSendAgentComment: (id: string) => void;
  onUserReplyAgent: (id: string, body: string) => void;
  onToggleResolveAgent: (id: string) => void;
}) {
  const [activeSectionId, setActiveSectionId] = useState(review.sections[0]?.id ?? "");
  const activeSection = review.sections.find((s) => s.id === activeSectionId) ?? review.sections[0];

  return (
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
  );
}

/**
 * Diff Type 2: Branch / Working Changes Diff — borderless file list, stage/unstage, commit bar.
 */
export function BranchDiffView({
  baseRef,
  headRef,
  files,
  onToggleStage,
  onCommit,
}: {
  baseRef: string;
  headRef: string;
  files: readonly DiffFile[];
  onToggleStage?: (path: string) => void;
  onCommit?: (message: string) => void;
}) {
  const [selectedPath, setSelectedPath] = useState(files[0]?.path ?? "");
  const [commitMessage, setCommitMessage] = useState("");
  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];
  const stagedCount = files.filter((f) => f.staged).length;

  return (
    <div data-slot="branch-diff" {...stylex.props(styles.stack)}>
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
                  title={file.staged ? "Staged" : "Unstaged"}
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
                {...stylex.props(styles.input, styles.commitInput)}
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
            <HunkBlock file={activeFile} commentMode="none" onToggleStage={onToggleStage} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Diff Type 3: Commit Diff — immutable single-commit snapshot.
 */
export function CommitDiffView({ commit }: { commit: CommitDiffData }) {
  return (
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
        <HunkBlock key={file.path} file={file} commentMode="none" />
      ))}
    </div>
  );
}

/**
 * Diff helper for GitHub PR Files Changed tab (remote GitHub review comments).
 */
export function PullRequestFilesDiff({
  files,
  githubComments,
  connectorReady,
  onAddGitHubComment,
  onReplyGitHub,
  onToggleResolveGitHub,
}: {
  files: readonly DiffFile[];
  githubComments: readonly GitHubCommentThread[];
  connectorReady: boolean;
  onAddGitHubComment: (path: string, line: number, body: string) => void;
  onReplyGitHub: (id: string, body: string) => void;
  onToggleResolveGitHub: (id: string) => void;
}) {
  return (
    <div {...stylex.props(styles.stack)}>
      {files.map((file) => (
        <HunkBlock
          key={file.path}
          file={file}
          commentMode="github"
          githubComments={githubComments}
          githubConnectorReady={connectorReady}
          onAddGitHubComment={onAddGitHubComment}
          onReplyGitHub={onReplyGitHub}
          onToggleResolveGitHub={onToggleResolveGitHub}
        />
      ))}
    </div>
  );
}

const styles = stylex.create({
  // One file of a diff: a header, a hunk header, then the lines.
  file: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    overflow: "hidden",
  },
  fileHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    height: 34,
    paddingBlock: 0,
    paddingInline: 12,
    backgroundColor: tokens.panel,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 12,
  },
  fileTitle: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  fileIcon: { color: tokens.faint },
  filePath: { fontWeight: 500, color: tokens.text },
  fileCounts: { fontSize: 11, display: "inline-flex", gap: 5 },
  added: { color: tokens.green },
  removed: { color: tokens.red },
  stageButton: { height: 24, paddingBlock: 0, paddingInline: 8, fontSize: 11.5 },
  hunkHeader: {
    paddingBlock: 4,
    paddingInline: 12,
    fontSize: 11,
    color: tokens.faint,
    backgroundColor: tokens.codeBg,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  lines: { fontSize: 12, lineHeight: "20px", paddingBlock: 3 },

  // A line is the hover ancestor of its comment button.
  line: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: "38px 38px 20px 18px 1fr",
    alignItems: "baseline",
    paddingRight: 12,
    backgroundImage: {
      default: "none",
      ":hover": `linear-gradient(${tokens.fill}, ${tokens.fill})`,
    },
  },
  lineAdded: { backgroundColor: tokens.diffAddBg },
  lineRemoved: { backgroundColor: tokens.diffDelBg },
  lineContext: { backgroundColor: "transparent" },
  lineNumber: {
    textAlign: "right",
    paddingRight: 7,
    color: tokens.faint,
    fontSize: 11,
    userSelect: "none",
  },
  commentSlot: { display: "inline-flex", justifyContent: "center" },
  // Shown when its line is hovered, when it has the focus, or while its draft is open.
  addButton: {
    width: 16,
    height: 16,
    padding: 0,
    borderWidth: 0,
    borderRadius: 4,
    backgroundColor: { default: tokens.menu, ":hover": tokens.selected },
    boxShadow: `inset 0 0 0 1px ${tokens.lineStrong}`,
    color: { default: tokens.muted, ":hover": tokens.text },
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    opacity: {
      default: 0,
      ":focus-visible": 1,
      [stylex.when.ancestor(":hover")]: 1,
    },
    transform: {
      default: "scale(0.92)",
      ":focus-visible": "scale(1)",
      [stylex.when.ancestor(":hover")]: "scale(1)",
    },
    transitionProperty: "opacity, transform, color",
    transitionDuration: "110ms",
    transitionTimingFunction: ease.out,
  },
  addButtonOpen: { opacity: 1, transform: "scale(1)" },
  prefix: { textAlign: "center", userSelect: "none" },
  prefixAdded: { color: tokens.green },
  prefixRemoved: { color: tokens.red },
  prefixContext: { color: tokens.faint },
  code: { whiteSpace: "pre-wrap", wordBreak: "break-word" },

  syntaxKeyword: { color: tokens.synKw },
  syntaxString: { color: tokens.synStr },
  syntaxComment: { color: tokens.synCmt, fontStyle: "italic" },
  syntaxNumber: { color: tokens.synNum },
  syntaxCall: { color: tokens.synFn },

  // The one-line form for a new comment, under its line.
  draft: {
    fontFamily: font.ui,
    marginBlock: 6,
    marginInline: 12,
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  draftAgent: { backgroundColor: tokens.panel },
  draftGitHub: { backgroundColor: tokens.ghHead },
  input: {
    height: 28,
    paddingBlock: 0,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.ui,
    outline: "none",
  },
  draftInput: { flex: "1", paddingInline: 9, fontSize: 12.5 },
  commitInput: { paddingInline: 8, fontSize: 12 },
  comments: {
    fontFamily: font.ui,
    paddingTop: 8,
    paddingInline: 12,
    paddingBottom: 10,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },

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
  branchBody: {
    display: "grid",
    gridTemplateColumns: "216px 1fr",
    gap: 14,
    alignItems: "start",
  },
  fileList: { display: "flex", flexDirection: "column", gap: 1 },
  fileRow: {
    display: "flex",
    alignItems: "center",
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

const syntaxStyles = {
  keyword: styles.syntaxKeyword,
  string: styles.syntaxString,
  comment: styles.syntaxComment,
  number: styles.syntaxNumber,
  call: styles.syntaxCall,
} satisfies Record<SyntaxKind, unknown>;

const lineStyles = {
  add: styles.lineAdded,
  del: styles.lineRemoved,
  context: styles.lineContext,
} satisfies Record<DiffLine["kind"], unknown>;

const prefixStyles = {
  add: styles.prefixAdded,
  del: styles.prefixRemoved,
  context: styles.prefixContext,
} satisfies Record<DiffLine["kind"], unknown>;
