import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentCommentThread, GitHubCommentThread } from "../behaviors/comments";
import { V2Icon } from "../theme/icons";
import { AgentCommentCard, GitHubCommentCard } from "./CommentCards";
import { MarkdownSurface } from "./MarkdownSurface";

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

/** Lightweight syntax tinting using Codex Dark / Codex Light token classes. */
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
    let cls: string | null = null;
    if (token.startsWith("//")) {
      cls = "v2-syn-cmt";
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) {
      cls = "v2-syn-str";
    } else if (/^\d/.test(token)) {
      cls = "v2-syn-num";
    } else if (TS_KEYWORDS.has(token)) {
      cls = "v2-syn-kw";
    } else if (text[match.index + token.length] === "(") {
      cls = "v2-syn-fn";
    }
    if (cls) {
      nodes.push(
        <span key={idx++} className={cls}>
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
  const draftInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draftTarget !== null) draftInputRef.current?.focus();
  }, [draftTarget]);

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
    <div
      data-slot="diff-file"
      style={{
        borderRadius: 10,
        border: "1px solid var(--v2-line)",
        background: "var(--v2-canvas)",
        overflow: "hidden",
      }}
    >
      {/* Quiet file header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          height: 34,
          padding: "0 12px",
          background: "var(--v2-panel)",
          borderBottom: "1px solid var(--v2-line)",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <V2Icon name="files" size={13} style={{ color: "var(--v2-faint)" }} />
          <span
            className="v2-mono"
            style={{
              fontWeight: 500,
              color: "var(--v2-text)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {file.path}
          </span>
          <span className="v2-mono" style={{ fontSize: 11, display: "inline-flex", gap: 5 }}>
            <span style={{ color: "var(--v2-green)" }}>+{file.added}</span>
            <span style={{ color: "var(--v2-red)" }}>−{file.removed}</span>
          </span>
        </div>
        {onToggleStage && (
          <button
            type="button"
            className="v2-btn v2-btn-ghost"
            style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
            onClick={() => onToggleStage(file.path)}
          >
            {file.staged ? "Unstage" : "Stage"}
          </button>
        )}
      </div>

      {/* Hunk header */}
      <div
        className="v2-mono"
        style={{
          padding: "4px 12px",
          fontSize: 11,
          color: "var(--v2-faint)",
          background: "var(--v2-code-bg)",
          borderBottom: "1px solid var(--v2-line)",
        }}
      >
        {file.hunkHeader}
      </div>

      {/* Code lines — hover-revealed + comment affordance */}
      <div className="v2-mono" style={{ fontSize: 12, lineHeight: "20px", paddingBlock: 3 }}>
        {file.lines.map((line, index) => {
          const lineNumber = line.newLine ?? line.oldLine ?? index + 1;
          const isNewSide = line.kind !== "del";
          const matchingAgent = isNewSide
            ? (agentComments ?? []).filter((c) => c.path === file.path && c.line === lineNumber)
            : [];
          const matchingGitHub = isNewSide
            ? (githubComments ?? []).filter((c) => c.path === file.path && c.line === lineNumber)
            : [];
          const bg =
            line.kind === "add"
              ? "var(--v2-diff-add-bg)"
              : line.kind === "del"
                ? "var(--v2-diff-del-bg)"
                : "transparent";
          const prefix = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
          const prefixColor =
            line.kind === "add"
              ? "var(--v2-green)"
              : line.kind === "del"
                ? "var(--v2-red)"
                : "var(--v2-faint)";
          const canComment =
            isNewSide &&
            (commentMode === "agent" ||
              (commentMode === "github" && Boolean(githubConnectorReady)));

          return (
            <div key={index}>
              <div className="v2-diff-line" style={{ backgroundColor: bg }}>
                <span
                  style={{
                    textAlign: "right",
                    paddingRight: 7,
                    color: "var(--v2-faint)",
                    fontSize: 11,
                    userSelect: "none",
                  }}
                >
                  {line.oldLine ?? ""}
                </span>
                <span
                  style={{
                    textAlign: "right",
                    paddingRight: 7,
                    color: "var(--v2-faint)",
                    fontSize: 11,
                    userSelect: "none",
                  }}
                >
                  {line.newLine ?? ""}
                </span>
                <span style={{ display: "inline-flex", justifyContent: "center" }}>
                  {canComment && (
                    <button
                      type="button"
                      className="v2-diff-add-btn"
                      data-open={draftTarget?.row === index ? "true" : "false"}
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
                    >
                      <V2Icon name="plus" size={10} />
                    </button>
                  )}
                </span>
                <span style={{ color: prefixColor, textAlign: "center", userSelect: "none" }}>
                  {prefix}
                </span>
                <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {highlighted[index]}
                </span>
              </div>

              {draftTarget?.row === index && (
                <div
                  style={{
                    fontFamily: "var(--v2-font-ui)",
                    margin: "6px 12px",
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: commentMode === "github" ? "var(--v2-gh-head)" : "var(--v2-panel)",
                    border: "1px solid var(--v2-line-strong)",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <input
                    ref={draftInputRef}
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
                    style={{
                      flex: 1,
                      height: 28,
                      padding: "0 9px",
                      borderRadius: 7,
                      border: "1px solid var(--v2-line)",
                      background: "var(--v2-canvas)",
                      color: "var(--v2-text)",
                      fontFamily: "var(--v2-font-ui)",
                      fontSize: 12.5,
                      outline: "none",
                    }}
                  />
                  <button type="button" className="v2-btn v2-btn-primary" onClick={submitDraft}>
                    {commentMode === "github" ? "Add pending" : "Add note"}
                  </button>
                  <button
                    type="button"
                    className="v2-btn v2-btn-ghost"
                    onClick={() => setDraftTarget(null)}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {(matchingAgent.length > 0 || matchingGitHub.length > 0) && (
                <div
                  style={{
                    fontFamily: "var(--v2-font-ui)",
                    padding: "8px 12px 10px 76px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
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
    <div data-slot="guided-review" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Clean review header */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <V2Icon name="review" size={14} style={{ color: "var(--v2-muted)" }} />
            <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.015em" }}>
              {review.title}
            </span>
            <span className="v2-mono" style={{ fontSize: 11.5, color: "var(--v2-faint)" }}>
              rev {review.revision}
            </span>
          </div>
          {review.attachedToSession && (
            <span style={{ fontSize: 11.5, color: "var(--v2-faint)" }}>
              Attached to {review.attachedToSession}
            </span>
          )}
        </div>
        <p style={{ margin: 0, fontSize: 13, color: "var(--v2-muted)", lineHeight: 1.55 }}>
          {review.summary}
        </p>
      </div>

      {/* Quiet step strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {review.sections.map((section, idx) => {
          const active = section.id === activeSection?.id;
          return (
            <button
              key={section.id}
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{
                height: 28,
                padding: "0 10px",
                fontSize: 12,
                background: active ? "var(--v2-fill-strong)" : undefined,
                color: active ? "var(--v2-text)" : "var(--v2-muted)",
              }}
              onClick={() => setActiveSectionId(section.id)}
            >
              <span className="v2-num" style={{ color: "var(--v2-faint)" }}>
                {idx + 1}.
              </span>
              <span>{section.title}</span>
            </button>
          );
        })}
      </div>

      {activeSection && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            style={{
              padding: "14px 16px",
              borderRadius: 10,
              background: "var(--v2-panel)",
              border: "1px solid var(--v2-line)",
            }}
          >
            <MarkdownSurface markdown={activeSection.narrative} />
          </div>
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
    <div data-slot="branch-diff" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          paddingBottom: 6,
          borderBottom: "1px solid var(--v2-line)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <V2Icon name="branch" size={14} style={{ color: "var(--v2-muted)" }} />
          <span className="v2-mono" style={{ color: "var(--v2-muted)" }}>
            {baseRef}
          </span>
          <span style={{ color: "var(--v2-faint)" }}>→</span>
          <span className="v2-mono" style={{ fontWeight: 550 }}>
            {headRef}
          </span>
        </div>
        <span style={{ fontSize: 12, color: "var(--v2-faint)" }}>
          {files.length} changed · {stagedCount} staged
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "216px 1fr",
          gap: 14,
          alignItems: "start",
        }}
      >
        {/* Discreet file tree */}
        <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {files.map((file) => {
            const active = file.path === activeFile?.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  height: 30,
                  padding: "0 9px",
                  border: 0,
                  borderRadius: 7,
                  background: active ? "var(--v2-fill-strong)" : "transparent",
                  color: "var(--v2-text)",
                  fontFamily: "var(--v2-font-ui)",
                  fontSize: 12.5,
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <span
                  title={file.staged ? "Staged" : "Unstaged"}
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: file.staged ? "var(--v2-green)" : "var(--v2-line-strong)",
                    flexShrink: 0,
                  }}
                />
                <span
                  className="v2-mono"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 11.5,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {file.path.split("/").pop()}
                </span>
                <span className="v2-mono" style={{ fontSize: 10.5, color: "var(--v2-green)" }}>
                  +{file.added}
                </span>
              </button>
            );
          })}
          {onCommit && (
            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
              <input
                type="text"
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
                placeholder="Commit message…"
                style={{
                  height: 28,
                  padding: "0 8px",
                  borderRadius: 7,
                  border: "1px solid var(--v2-line)",
                  background: "var(--v2-canvas)",
                  color: "var(--v2-text)",
                  fontFamily: "var(--v2-font-ui)",
                  fontSize: 12,
                  outline: "none",
                }}
              />
              <button
                type="button"
                className="v2-btn v2-btn-primary"
                disabled={stagedCount === 0 || !commitMessage.trim()}
                onClick={() => {
                  if (!commitMessage.trim()) return;
                  onCommit(commitMessage.trim());
                  setCommitMessage("");
                }}
              >
                Commit ({stagedCount})
              </button>
            </div>
          )}
        </div>

        <div style={{ minWidth: 0 }}>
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
    <div data-slot="commit-diff" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          padding: "10px 14px",
          borderRadius: 10,
          background: "var(--v2-panel)",
          border: "1px solid var(--v2-line)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <V2Icon name="commit" size={14} style={{ color: "var(--v2-muted)" }} />
          <span style={{ fontWeight: 550, fontSize: 13.5 }}>{commit.title}</span>
        </div>
        <div
          className="v2-mono"
          style={{ display: "flex", gap: 10, fontSize: 11.5, color: "var(--v2-faint)" }}
        >
          <span style={{ color: "var(--v2-text)" }}>{commit.shortSha}</span>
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
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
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
