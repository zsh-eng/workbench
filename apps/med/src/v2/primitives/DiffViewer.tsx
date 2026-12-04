import { useEffect, useRef, useState } from "react";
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
        borderRadius: "var(--v2-radius-md)",
        border: "1px solid var(--v2-line)",
        background: "var(--v2-canvas)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "7px 10px",
          background: "var(--v2-panel)",
          borderBottom: "1px solid var(--v2-line)",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <V2Icon name="files" size={13} style={{ color: "var(--v2-muted)" }} />
          <span
            className="v2-mono"
            style={{
              fontWeight: 550,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {file.path}
          </span>
          <span className="v2-mono" style={{ fontSize: 11, display: "inline-flex", gap: 4 }}>
            <span style={{ color: "var(--v2-green)" }}>+{file.added}</span>
            <span style={{ color: "var(--v2-red)" }}>−{file.removed}</span>
          </span>
        </div>
        {onToggleStage && (
          <button
            type="button"
            className="v2-btn"
            style={{ height: 22, padding: "0 8px", fontSize: 11 }}
            onClick={() => onToggleStage(file.path)}
          >
            {file.staged ? "Unstage" : "Stage file"}
          </button>
        )}
      </div>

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

      <div className="v2-mono" style={{ fontSize: 12, lineHeight: 1.65 }}>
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
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "36px 36px 22px 18px 1fr",
                  alignItems: "center",
                  background: bg,
                  paddingRight: 10,
                }}
              >
                <span
                  style={{
                    textAlign: "right",
                    paddingRight: 6,
                    color: "var(--v2-faint)",
                    fontSize: 11,
                  }}
                >
                  {line.oldLine ?? ""}
                </span>
                <span
                  style={{
                    textAlign: "right",
                    paddingRight: 6,
                    color: "var(--v2-faint)",
                    fontSize: 11,
                  }}
                >
                  {line.newLine ?? ""}
                </span>
                <span style={{ display: "inline-flex", justifyContent: "center" }}>
                  {canComment && (
                    <button
                      type="button"
                      aria-label={`Comment on ${file.path}:${lineNumber}`}
                      title={
                        commentMode === "github"
                          ? `Add GitHub review comment on line ${lineNumber}`
                          : `Add agent comment on line ${lineNumber}`
                      }
                      onClick={() =>
                        setDraftTarget(
                          draftTarget?.row === index ? null : { row: index, line: lineNumber },
                        )
                      }
                      style={{
                        width: 16,
                        height: 16,
                        padding: 0,
                        borderRadius: 4,
                        border: "1px solid var(--v2-line-strong)",
                        background: "var(--v2-raised)",
                        color:
                          commentMode === "github" ? "var(--v2-text)" : "var(--v2-agent-accent)",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <V2Icon name="plus" size={10} />
                    </button>
                  )}
                </span>
                <span style={{ color: prefixColor, textAlign: "center" }}>{prefix}</span>
                <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{line.text}</span>
              </div>

              {draftTarget?.row === index && (
                <div
                  style={{
                    fontFamily: "var(--v2-font-ui)",
                    padding: "8px 12px",
                    background:
                      commentMode === "github" ? "var(--v2-gh-head)" : "var(--v2-agent-bg)",
                    borderTop: "1px solid var(--v2-line)",
                    borderBottom: "1px solid var(--v2-line)",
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
                      padding: "0 8px",
                      borderRadius: "var(--v2-radius-sm)",
                      border: "1px solid var(--v2-line-strong)",
                      background: "var(--v2-canvas)",
                      color: "var(--v2-text)",
                      fontSize: 12.5,
                      outline: "none",
                    }}
                  />
                  <button type="button" className="v2-btn v2-btn-primary" onClick={submitDraft}>
                    {commentMode === "github" ? "Add pending" : "Add draft"}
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

              {matchingAgent.length > 0 && (
                <div
                  style={{
                    fontFamily: "var(--v2-font-ui)",
                    padding: "8px 12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    background: "var(--v2-canvas)",
                    borderTop: "1px solid var(--v2-line)",
                    borderBottom: "1px solid var(--v2-line)",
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
                </div>
              )}

              {matchingGitHub.length > 0 && (
                <div
                  style={{
                    fontFamily: "var(--v2-font-ui)",
                    padding: "8px 12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    background: "var(--v2-canvas)",
                    borderTop: "1px solid var(--v2-line)",
                    borderBottom: "1px solid var(--v2-line)",
                  }}
                >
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

/** Mode 1: Guided Review — ordered narrative sections + rearranged diff hunks + Agent feedback. */
export function GuidedReviewView({
  review,
  comments,
  onAddComment,
  onSendAllToAgent,
  onSendOne,
  onUserReply,
  onToggleResolve,
}: {
  review: GuidedReviewData;
  comments: readonly AgentCommentThread[];
  onAddComment?: (path: string, line: number, body: string) => void;
  onSendAllToAgent?: () => void;
  onSendOne?: (id: string) => void;
  onUserReply?: (id: string, body: string) => void;
  onToggleResolve?: (id: string) => void;
}) {
  const [activeSectionId, setActiveSectionId] = useState(review.sections[0]?.id ?? "");
  const draftCount = comments.filter((c) => c.status === "draft").length;
  const activeSection = review.sections.find((s) => s.id === activeSectionId) ?? review.sections[0];

  return (
    <div data-slot="guided-review" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          paddingBottom: 12,
          borderBottom: "1px solid var(--v2-line)",
        }}
      >
        <div style={{ minWidth: 0, flex: "1 1 240px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span
              className="v2-pill"
              style={{
                background: "var(--v2-agent-head)",
                color: "var(--v2-agent-accent)",
                border: "1px solid var(--v2-agent-border)",
              }}
            >
              <V2Icon name="review" size={11} />
              Guided review · r{review.revision}
            </span>
            {review.attachedToSession && (
              <span
                className="v2-pill"
                style={{ background: "var(--v2-panel)", color: "var(--v2-muted)" }}
              >
                Attached to session: {review.attachedToSession}
              </span>
            )}
          </div>
          <h2 style={{ margin: "4px 0 4px", fontSize: 16, fontWeight: 600 }}>{review.title}</h2>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--v2-muted)" }}>{review.summary}</p>
        </div>
        {onSendAllToAgent && (
          <button
            type="button"
            className="v2-btn v2-btn-primary"
            disabled={draftCount === 0}
            onClick={onSendAllToAgent}
          >
            <V2Icon name="send" size={12} />
            Send {draftCount > 0 ? `${draftCount} ` : ""}to agent
          </button>
        )}
      </div>

      {/* Section rail */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {review.sections.map((section, idx) => {
          const active = section.id === activeSection?.id;
          return (
            <button
              key={section.id}
              type="button"
              className="v2-btn"
              onClick={() => setActiveSectionId(section.id)}
              style={{
                background: active ? "var(--v2-selected)" : "var(--v2-panel)",
                borderColor: active ? "var(--v2-line-strong)" : "var(--v2-line)",
                fontWeight: active ? 600 : 450,
              }}
            >
              <span className="v2-mono" style={{ color: "var(--v2-faint)", fontSize: 11 }}>
                0{idx + 1}
              </span>
              {section.title}
            </button>
          );
        })}
      </div>

      {activeSection && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div
            style={{
              padding: "12px 14px",
              borderRadius: "var(--v2-radius-md)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-panel)",
            }}
          >
            <MarkdownSurface markdown={activeSection.narrative} />
          </div>
          {activeSection.files.map((file) => (
            <HunkBlock
              key={file.path}
              file={file}
              commentMode="agent"
              agentComments={comments}
              onAddAgentComment={onAddComment}
              onSendAgentComment={onSendOne}
              onUserReplyAgent={onUserReply}
              onToggleResolveAgent={onToggleResolve}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Mode 2: Branch / Working Changes Diff with file list + stage/commit actions. */
export function BranchDiffView({
  repoName,
  branch,
  baseBranch,
  files,
  isWorktree = true,
  onToggleStage,
  onCommit,
}: {
  repoName: string;
  branch: string;
  baseBranch: string;
  files: readonly DiffFile[];
  isWorktree?: boolean;
  onToggleStage?: (path: string) => void;
  onCommit?: (message: string) => void;
}) {
  const [selectedPath, setSelectedPath] = useState(files[0]?.path ?? "");
  const [commitMessage, setCommitMessage] = useState("");
  const stagedCount = files.filter((file) => file.staged).length;
  const visible = files.find((f) => f.path === selectedPath) ?? files[0];

  return (
    <div data-slot="branch-diff" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingBottom: 10,
          borderBottom: "1px solid var(--v2-line)",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className="v2-pill"
            style={{ background: "var(--v2-panel)", border: "1px solid var(--v2-line)" }}
          >
            <V2Icon name="branch" size={11} />
            {repoName} ·{" "}
            <span className="v2-mono">
              {baseBranch}…{branch}
            </span>
          </span>
          <span style={{ fontSize: 12, color: "var(--v2-muted)" }}>
            {isWorktree ? "Working tree" : "Committed snapshot (read-only)"}
          </span>
        </div>
        {isWorktree && onCommit && (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="text"
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder={`Commit message (${stagedCount} staged)…`}
              style={{
                width: 220,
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
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              disabled={stagedCount === 0 || !commitMessage.trim()}
              onClick={() => {
                onCommit(commitMessage.trim());
                setCommitMessage("");
              }}
            >
              Commit ({stagedCount})
            </button>
          </div>
        )}
      </div>

      <div
        style={{ display: "grid", gridTemplateColumns: "210px 1fr", gap: 12, alignItems: "start" }}
      >
        <div
          style={{
            borderRadius: "var(--v2-radius-md)",
            border: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {files.map((file) => {
            const active = file.path === visible?.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  padding: "6px 8px",
                  borderRadius: "var(--v2-radius-sm)",
                  border: 0,
                  background: active ? "var(--v2-selected)" : "transparent",
                  color: "var(--v2-text)",
                  fontSize: 12,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <span
                  className="v2-mono"
                  style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {file.path.split("/").at(-1)}
                </span>
                <span
                  style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}
                >
                  {file.staged && (
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: "var(--v2-green)",
                      }}
                      title="Staged"
                    />
                  )}
                  <span className="v2-mono" style={{ fontSize: 10.5, color: "var(--v2-green)" }}>
                    +{file.added}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {visible && (
          <HunkBlock
            file={visible}
            commentMode="none"
            onToggleStage={isWorktree ? onToggleStage : undefined}
          />
        )}
      </div>
    </div>
  );
}

/** Mode 3: Commit Diff — immutable single-commit view with SHA/parent header. */
export function CommitDiffView({ commit }: { commit: CommitDiffData }) {
  return (
    <div data-slot="commit-diff" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          padding: "10px 12px",
          borderRadius: "var(--v2-radius-md)",
          border: "1px solid var(--v2-line)",
          background: "var(--v2-panel)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
            <V2Icon name="commit" size={14} style={{ color: "var(--v2-accent)" }} />
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>{commit.title}</span>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--v2-muted)" }}>
            {commit.author} · {commit.authoredAt} · parent{" "}
            <span className="v2-mono">{commit.parentSha}</span>
          </div>
        </div>
        <span
          className="v2-pill v2-mono"
          style={{
            background: "var(--v2-canvas)",
            border: "1px solid var(--v2-line-strong)",
            color: "var(--v2-text)",
          }}
        >
          {commit.shortSha}
        </span>
      </div>
      {commit.files.map((file) => (
        <HunkBlock key={file.path} file={file} commentMode="none" />
      ))}
    </div>
  );
}

/** Shared export for PR Files Changed (diff with GitHub PR comment layer). */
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
