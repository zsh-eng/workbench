import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import type { CommentAnchor } from "@/v2/behaviors/markdown-comments";

/**
 * Comments on the lines of a diff that Pierre draws: where a thread goes, and
 * what Pierre is told is under each line. Pure.
 */

/** The lines that a thread or a new comment is on, in one file. */
export type LineAt = Pick<CommentAnchor, "line" | "endLine" | "side">;

/** What is under a line of a diff: its threads, and a comment that the reader starts. */
export interface UnderLine {
  threads: string[];
  draft: boolean;
}

export const sideOf = (at: LineAt) => (at.side === "old" ? "deletions" : "additions");
/** A thread is under the last of its lines. */
export const lastLine = (at: LineAt) => at.endLine ?? at.line;

/**
 * What is under the lines of a file, as text: two that say the same are the
 * same text. `placed` is each thread's id and its lines.
 */
export const underText = (
  placed: readonly (readonly [id: string, at: LineAt])[],
  draft: LineAt | undefined,
): string =>
  JSON.stringify([
    ...placed.map(([id, at]) => [sideOf(at), lastLine(at), id]),
    ...(draft ? [[sideOf(draft), lastLine(draft), ""]] : []),
  ]);

/**
 * What is under each line, from the text that says it. Pierre draws a file's
 * lines again for a new list, so make the list only when the text is new.
 */
export function underLines(text: string): DiffLineAnnotation<UnderLine>[] {
  const lines = new Map<string, DiffLineAnnotation<UnderLine>>();
  for (const [side, lineNumber, id] of JSON.parse(text) as [
    "additions" | "deletions",
    number,
    string,
  ][]) {
    const key = `${side}:${lineNumber}`;
    const line = lines.get(key) ?? { side, lineNumber, metadata: { threads: [], draft: false } };
    if (id) line.metadata.threads.push(id);
    else line.metadata.draft = true;
    lines.set(key, line);
  }
  return [...lines.values()];
}

/**
 * The lines that the reader chose with the control beside a line's number.
 * Lines of the old file and of the new one are not one range: the last line
 * is the comment's line then.
 */
export function anchorOfRange(path: string, range: SelectedLineRange): CommentAnchor {
  const last = range.endSide ?? range.side;
  const oneSide = last === range.side;
  const from = oneSide ? Math.min(range.start, range.end) : range.end;
  const to = oneSide ? Math.max(range.start, range.end) : range.end;
  return {
    path,
    line: from,
    ...(to > from ? { endLine: to } : {}),
    ...(last === "deletions" ? { side: "old" as const } : {}),
  };
}

/** The lines of a comment as Pierre shows them chosen. */
export const rangeOf = (at: LineAt): SelectedLineRange => ({
  start: at.line,
  end: lastLine(at),
  side: sideOf(at),
});
