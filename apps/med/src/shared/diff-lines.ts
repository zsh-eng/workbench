import { parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs";

/**
 * Reads of one file's diff as Pierre parses it from a patch. Pure.
 *
 * A line is of the file after the change (`new`) or before it (`old`). A
 * patch has only the changed lines and the lines around them.
 */

export type DiffSide = "new" | "old";

/**
 * The diff of each file of a patch, by the file's path. A file that the
 * change moved is also at the path that it had. A large patch takes time:
 * read it once for a review, not for each view of it.
 */
export function diffsOfPatch(patch: string): Map<string, FileDiffMetadata> {
  const diffs = new Map<string, FileDiffMetadata>();
  for (const { files } of parsePatchFiles(patch))
    for (const file of files) {
      diffs.set(file.name, file);
      if (file.prevName !== undefined && !diffs.has(file.prevName)) diffs.set(file.prevName, file);
    }
  return diffs;
}

/** How many lines the change added and removed. */
export function changedLines(file: FileDiffMetadata) {
  let added = 0;
  let removed = 0;
  for (const hunk of file.hunks) {
    added += hunk.additionLines;
    removed += hunk.deletionLines;
  }
  return { added, removed };
}

/** Where a line's text is in the file's lines, when the diff shows the line. */
function indexOf(file: FileDiffMetadata, side: DiffSide, line: number): number | undefined {
  for (const hunk of file.hunks) {
    const start = side === "new" ? hunk.additionStart : hunk.deletionStart;
    const count = side === "new" ? hunk.additionCount : hunk.deletionCount;
    if (line >= start && line < start + count)
      return (side === "new" ? hunk.additionLineIndex : hunk.deletionLineIndex) + (line - start);
  }
  return undefined;
}

/** True when the diff shows the line: a comment can be drawn under it. */
export const showsLine = (file: FileDiffMetadata, side: DiffSide, line: number) =>
  indexOf(file, side, line) !== undefined;

/** The code of lines `from` to `to` that the diff shows, for a comment's quote. */
export function codeOf(file: FileDiffMetadata, side: DiffSide, from: number, to = from) {
  const lines = side === "new" ? file.additionLines : file.deletionLines;
  const found: string[] = [];
  for (let line = Math.min(from, to); line <= Math.max(from, to); line++) {
    const index = indexOf(file, side, line);
    if (index !== undefined && lines[index] !== undefined)
      found.push(lines[index].replace(/\r?\n$/, ""));
  }
  return found.length > 0 ? found.join("\n") : undefined;
}

/**
 * The same code as a comment quotes it: without the space that all its lines
 * start with, so one line of a nested block starts at the quote's edge.
 */
export function quoteOf(file: FileDiffMetadata, side: DiffSide, from: number, to = from) {
  const code = codeOf(file, side, from, to);
  if (code === undefined) return undefined;
  const lines = code.split("\n");
  const indent = Math.min(
    ...lines.filter((line) => line.trim() !== "").map((line) => /^[ \t]*/.exec(line)![0].length),
  );
  return Number.isFinite(indent) ? lines.map((line) => line.slice(indent)).join("\n") : code;
}
