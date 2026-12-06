import type { FileDiffMetadata } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import type { DiffFile, DiffLine } from "@/v2/behaviors/diff";
import type { AgentCommentThread, GitHubCommentThread } from "@/v2/behaviors/comments";
import { focusOnMount } from "@/v2/effects/focus";
import { DiffLines } from "@/v2/primitives/code/DiffLines";
import { AgentCommentCard, GitHubCommentCard } from "@/v2/primitives/CommentCards";
import { Button } from "@/v2/primitives/controls";
import { highlightCodeLine } from "@/v2/primitives/diff/highlight";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { diffLine } from "@/v2/theme/markers.stylex";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

/**
 * One file of a diff: its header, the hunk header, the lines, the comment
 * draft and the comment cards.
 *
 * With `diff`, the file's diff as Pierre read it from the patch, Pierre draws
 * the lines: each hunk, with the lines between them folded. Give it for a
 * diff that takes no comments. A diff with comment cards on its lines draws
 * the lines of `file` itself.
 */
export function HunkBlock({
  file,
  diff,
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
  diff?: FileDiffMetadata;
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

  const pierre = diff !== undefined && (commentMode ?? "none") === "none";
  const highlighted = useMemo(
    () => (pierre ? [] : file.lines.map((line) => highlightCodeLine(line.text))),
    [pierre, file.lines],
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

      {pierre ? (
        <DiffLines file={diff} />
      ) : (
        <>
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
                ? (githubComments ?? []).filter(
                    (c) => c.path === file.path && c.line === lineNumber,
                  )
                : [];
              const prefix = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
              const draftOpen = draftTarget?.row === index;
              const canComment =
                isNewSide &&
                (commentMode === "agent" ||
                  (commentMode === "github" && Boolean(githubConnectorReady)));

              return (
                <div key={index}>
                  <div {...stylex.props(styles.line, lineStyles[line.kind], diffLine)}>
                    <span {...stylex.props(styles.lineNumber)}>{line.oldLine ?? ""}</span>
                    <span {...stylex.props(styles.lineNumber)}>{line.newLine ?? ""}</span>
                    <span {...stylex.props(styles.commentSlot)}>
                      {canComment && (
                        <button
                          type="button"
                          data-open={draftOpen ? "true" : "false"}
                          aria-label={`Comment on ${file.path}:${lineNumber}`}
                          {...tooltip(
                            commentMode === "github"
                              ? `Add GitHub review comment on line ${lineNumber}`
                              : `Add agent note on line ${lineNumber}`,
                          )}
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
        </>
      )}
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
      [stylex.when.ancestor(":hover", diffLine)]: 1,
    },
    transform: {
      default: "scale(0.92)",
      ":focus-visible": "scale(1)",
      [stylex.when.ancestor(":hover", diffLine)]: "scale(1)",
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
  comments: {
    fontFamily: font.ui,
    paddingTop: 8,
    paddingInline: 12,
    paddingBottom: 10,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
});

/** The text field style. The commit message field uses it too. */
export const inputStyle = styles.input;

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
