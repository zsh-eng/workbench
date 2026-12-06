import type { MarkdownOptions } from "@/v2/behaviors/markdown";
import {
  addBlockComment,
  addReply,
  readComments,
  setResolved,
  type CommentAnchor,
  type CommentMessage,
  type CommentThread,
} from "@/v2/behaviors/markdown-comments";
import { commentOnSelection, type SelectedWords } from "@/v2/behaviors/selection-comment";

/**
 * An edit of a file's text that can be made again.
 *
 * A page makes an edit on the text that it shows. The file can have a newer
 * text by then: an agent answered a comment, or another window wrote one. The
 * one who keeps the file then makes the edit again on the newer text, and
 * the other writer's lines stay.
 */

/** The edit, made on `markdown`, or nothing when it cannot be made there. */
export type DocumentEdit = (markdown: string) => string | undefined;

/**
 * Where the lines `start` to `end` of `before` (from 1) are in `now`: the
 * same lines, at one place only. A block that changed, or that the text has
 * twice, is at no place.
 */
export function sameLines(
  before: string,
  start: number,
  end: number,
  now: string,
): { start: number; end: number } | undefined {
  const wanted = before
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(start - 1, end);
  if (wanted.length === 0 || wanted.length !== end - start + 1) return undefined;
  const lines = now.replace(/\r\n?/g, "\n").split("\n");
  let found: number | undefined;
  for (let at = 0; at + wanted.length <= lines.length; at++) {
    if (lines[at] !== wanted[0]) continue;
    if (!wanted.every((line, index) => lines[at + index] === line)) continue;
    if (found !== undefined) return undefined;
    found = at;
  }
  return found === undefined ? undefined : { start: found + 1, end: found + wanted.length };
}

/**
 * True when `markdown` has the thread that the page showed: its id and its
 * first message. An id alone is not the thread: a new version of a review
 * file numbers its new threads from the ids that are free.
 */
function hasThread(markdown: string, thread: Pick<CommentThread, "id" | "messages">) {
  const now = readComments(markdown).threads.find((given) => given.id === thread.id);
  const first = thread.messages[0];
  const same = now?.messages[0];
  return (
    now !== undefined &&
    first?.author === same?.author &&
    first?.at === same?.at &&
    first?.body === same?.body
  );
}

/** A reply in a thread that the page shows. */
export const replyEdit =
  (thread: Pick<CommentThread, "id" | "messages">, message: CommentMessage): DocumentEdit =>
  (markdown) =>
    hasThread(markdown, thread) ? addReply(markdown, thread.id, message) : undefined;

/** A thread that the page shows, resolved or open again. */
export const resolveEdit =
  (thread: Pick<CommentThread, "id" | "messages">, resolved: boolean): DocumentEdit =>
  (markdown) =>
    hasThread(markdown, thread) ? setResolved(markdown, thread.id, resolved) : undefined;

/** The lines of a block of `made` in `markdown`: the same lines, where they are now. */
const blockIn = (made: string, block: { start: number; end: number }, markdown: string) =>
  markdown === made
    ? { start: block.start, end: block.end }
    : sameLines(made, block.start, block.end, markdown);

/**
 * A comment on a block of the text `made`, the lines `start` to `end`: on
 * lines of code that a `diff` block shows, with `code`.
 */
export const blockCommentEdit =
  (
    made: string,
    block: { start: number; end: number },
    message: CommentMessage,
    code?: { anchor: CommentAnchor; quote?: string },
  ): DocumentEdit =>
  (markdown) => {
    const at = blockIn(made, block, markdown);
    const edit = at && addBlockComment(markdown, at.end, message, code);
    return edit?.ok ? edit.markdown : undefined;
  };

/** A comment on words that the reader selected in a block of the text `made`. */
export const wordsCommentEdit =
  (
    made: string,
    words: SelectedWords,
    message: CommentMessage,
    options: MarkdownOptions,
  ): DocumentEdit =>
  (markdown) => {
    const at = blockIn(made, words, markdown);
    const edit = at && commentOnSelection(markdown, { ...words, ...at }, message, options);
    return edit?.ok ? edit.markdown : undefined;
  };
