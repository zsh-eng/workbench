import { useCommentSave, type CommentSave } from "@/v2/primitives/comments/use-comment-save";
import type { FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useMemo, useState } from "react";
import type { DiffFile } from "@/v2/behaviors/diff";
import type { AgentCommentThread, GitHubCommentThread } from "@/v2/behaviors/comments";
import {
  anchorOfRange,
  lastLine,
  rangeOf,
  underLines,
  underText,
  type UnderLine,
} from "@/v2/behaviors/diff-comments";
import { showsLine } from "@/v2/behaviors/diff-lines";
import { anchorText, type CommentAnchor } from "@/v2/behaviors/markdown-comments";
import { focusWhenShown } from "@/v2/effects/focus";
import { DiffLines } from "@/v2/primitives/code/DiffLines";
import { AgentCommentCard, GitHubCommentCard } from "@/v2/primitives/CommentCards";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

type Thread = AgentCommentThread | GitHubCommentThread;
const NONE: readonly Thread[] = [];

/**
 * One file of a diff: its header, and its lines as Pierre draws them from
 * `diff`, the file's diff as Pierre read it from the patch. Pierre shows each
 * hunk, with the lines between them folded.
 *
 * With a `commentMode`, the comment cards are under their lines, and the
 * control beside a line's number starts a comment on that line, or on the
 * lines that the reader drags over. A card whose line the diff does not show
 * is under the file's lines.
 */
export function HunkBlock({
  file,
  diff,
  commentMode = "none",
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
  /** Undefined: the patch has no lines for the file. */
  diff: FileDiffMetadata | undefined;
  commentMode?: "agent" | "github" | "none";
  agentComments?: readonly AgentCommentThread[];
  githubComments?: readonly GitHubCommentThread[];
  githubConnectorReady?: boolean;
  onAddAgentComment?: (at: CommentAnchor, body: string) => CommentSave;
  onSendAgentComment?: (id: string) => void;
  onUserReplyAgent?: (id: string, body: string) => CommentSave;
  onToggleResolveAgent?: (id: string) => void;
  onAddGitHubComment?: (at: CommentAnchor, body: string) => void;
  onReplyGitHub?: (id: string, body: string) => void;
  onToggleResolveGitHub?: (id: string) => void;
  onToggleStage?: (path: string) => void;
}) {
  const [draft, setDraft] = useState<CommentAnchor>();
  const [draftBody, setDraftBody] = useState("");
  const github = commentMode === "github";
  const { path } = file;

  const all: readonly Thread[] =
    (commentMode === "agent" ? agentComments : github ? githubComments : undefined) ?? NONE;
  const threads = all.filter((thread) => thread.path === path);
  // A thread whose line the diff does not show is under the file's lines.
  const placed = threads.filter(
    (thread) => diff && showsLine(diff, thread.side ?? "new", lastLine(thread)),
  );
  const loose = threads.filter((thread) => !placed.includes(thread));

  // The same text gives the same objects, so Pierre does not draw the lines again.
  const under = underText(
    placed.map((thread) => [thread.id, thread] as const),
    draft,
  );
  const [kept, setKept] = useState(() => ({ under, lines: underLines(under) }));
  const current = kept.under === under ? kept : { under, lines: underLines(under) };
  if (current !== kept) setKept(current);
  const picked = useMemo(() => (draft ? rangeOf(draft) : null), [draft]);

  const { writing, saving, submit, leave, discard } = useCommentSave();
  const cancelDraft = () => {
    discard();
    setDraft(undefined);
  };
  const canComment =
    commentMode === "agent"
      ? Boolean(onAddAgentComment)
      : github && Boolean(githubConnectorReady) && Boolean(onAddGitHubComment);
  // One function for the life of the file: Pierre draws again for a new one.
  const startComment = useCallback(
    (range: SelectedLineRange) => {
      if (writing.current) return;
      leave();
      setDraft(anchorOfRange(path, range));
      setDraftBody("");
    },
    [path, writing, leave],
  );
  const submitDraft = () => {
    const body = draftBody.trim();
    const add = github ? onAddGitHubComment : onAddAgentComment;
    if (!draft || !body || !canComment || !add) return;
    void submit(
      () => add(draft, body),
      () => {
        setDraft(undefined);
        setDraftBody("");
      },
    );
  };

  const card = (thread: Thread) =>
    "status" in thread ? (
      <AgentCommentCard
        key={thread.id}
        thread={thread}
        onSendToAgent={onSendAgentComment}
        onUserReply={onUserReplyAgent}
        onToggleResolve={onToggleResolveAgent}
      />
    ) : (
      <GitHubCommentCard
        key={thread.id}
        thread={thread}
        connectorReady={Boolean(githubConnectorReady)}
        onReply={onReplyGitHub}
        onToggleResolve={onToggleResolveGitHub}
      />
    );
  const where = draft
    ? `${draft.endLine ? `lines ${draft.line}–${draft.endLine}` : `line ${draft.line}`}${draft.side === "old" ? " (old)" : ""}`
    : "";

  return (
    <div data-slot="diff-file" {...stylex.props(styles.file)}>
      {/* Quiet file header */}
      <div {...stylex.props(styles.fileHeader, !diff && loose.length === 0 && styles.headerAlone)}>
        <div {...stylex.props(styles.fileTitle)}>
          <V2Icon name="files" size={13} xstyle={styles.fileIcon} />
          <span {...stylex.props(text.mono, text.truncate, styles.filePath)}>{path}</span>
          <span {...stylex.props(text.mono, styles.fileCounts)}>
            <span {...stylex.props(styles.added)}>+{file.added}</span>
            <span {...stylex.props(styles.removed)}>−{file.removed}</span>
          </span>
        </div>
        {onToggleStage && (
          <Button variant="ghost" xstyle={styles.stageButton} onClick={() => onToggleStage(path)}>
            {file.staged ? "Unstage" : "Stage"}
          </Button>
        )}
      </div>

      {diff && diff.hunks.length > 0 ? (
        <DiffLines<UnderLine>
          file={diff}
          annotations={commentMode === "none" ? undefined : current.lines}
          selected={picked}
          onLines={canComment ? startComment : undefined}
          linesLabel={github ? "Add a GitHub comment" : "Add a note for the agent"}
          renderAnnotation={({ metadata }) => (
            <div data-slot="diff-comments" {...stylex.props(styles.band)}>
              {metadata.threads.map((id) => {
                const thread = placed.find((given) => given.id === id);
                return thread && card(thread);
              })}
              {metadata.draft && draft && (
                <div
                  data-slot="comment-draft"
                  {...stylex.props(styles.draft, github ? styles.draftGitHub : styles.draftAgent)}
                >
                  <input
                    ref={focusWhenShown}
                    type="text"
                    value={draftBody}
                    readOnly={saving}
                    aria-busy={saving}
                    aria-label={`${github ? "Comment" : "Note"} on ${anchorText(draft)}`}
                    onChange={(event) => setDraftBody(event.target.value)}
                    onKeyDown={(event) => {
                      if (saving || event.repeat || event.nativeEvent.isComposing) return;
                      if (event.key === "Enter") submitDraft();
                      if (event.key === "Escape") cancelDraft();
                    }}
                    placeholder={
                      github
                        ? `Add pending GitHub comment on ${where}…`
                        : `Add agent note on ${where}…`
                    }
                    {...stylex.props(styles.input, styles.draftInput)}
                  />
                  <div {...stylex.props(styles.actions)}>
                    <Button
                      xstyle={styles.action}
                      variant="primary"
                      disabled={!canComment || saving || !draftBody.trim()}
                      onClick={submitDraft}
                    >
                      {github ? "Add pending" : "Add note"}
                    </Button>
                    <Button
                      xstyle={styles.action}
                      variant="ghost"
                      disabled={saving}
                      onClick={cancelDraft}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        />
      ) : (
        diff && (
          <div {...stylex.props(styles.noLines)}>
            {diff.type === "rename-pure" && diff.prevName !== undefined
              ? `Moved from ${diff.prevName}. No line changed.`
              : "No lines to show."}
          </div>
        )
      )}
      {loose.length > 0 && (
        <div data-slot="diff-comments" {...stylex.props(styles.band, styles.bandLoose)}>
          {loose.map(card)}
        </div>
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
  // The header of a file with nothing under it has no line under it.
  headerAlone: { borderBottomWidth: 0 },
  noLines: { paddingBlock: 9, paddingInline: 12, fontSize: 12, color: tokens.faint },

  // What is under a line: the cards and the form for a new comment. Pierre
  // puts it at the left edge of the code's column, and the code's first
  // character is 7px in: a card starts where the code does.
  band: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    maxWidth: 720,
    paddingTop: 8,
    paddingBottom: 10,
    paddingLeft: 7,
    paddingRight: 12,
    fontFamily: font.ui,
    whiteSpace: "normal",
  },
  // Under the file's lines there is no column: a card starts where the file's path does.
  bandLoose: {
    maxWidth: "none",
    paddingLeft: 12,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  // The two actions move together under the field when a narrow split
  // or phone cannot fit both. Let the field shrink past its native size.
  draft: {
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
    justifyContent: "flex-end",
  },
  actions: { display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" },
  action: { minHeight: { default: 28, "@media (pointer: coarse)": 40 } },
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
  draftInput: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: { default: 156, "@media (pointer: coarse)": 200 },
    minWidth: 0,
    paddingInline: 9,
    minHeight: { default: 28, "@media (pointer: coarse)": 40 },
    fontSize: { default: 12.5, "@media (pointer: coarse)": 16 },
  },
});

/** The text field style. The commit message field uses it too. */
export const inputStyle = styles.input;
