import { languageOf, textOf, type MarkdownBlock } from "@/v2/behaviors/markdown";
import type { CommentThread } from "@/v2/behaviors/markdown-comments";
import { isPatchLine, pathOfLine } from "@/shared/review-file";

// A review as one Markdown file: the format and its writer are in
// `@/shared/review-file` (the host writes the file). This is what the page
// reads from a file that it draws.
export {
  carriedThreads,
  writeReviewFile,
  type CarriedThread,
  type ReviewFileSource,
} from "@/shared/review-file";

/**
 * The files that a `diff` code block names, one path a line. A block that
 * holds a patch (`+`, `-`, `@@`) is code, and names none. `./` starts a path
 * that would read as a line of a patch, and is not a part of it.
 */
export function diffPaths(block: Pick<MarkdownBlock, "node">): string[] | undefined {
  if (block.node.tagName !== "pre") return undefined;
  const code = block.node.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element" || languageOf(code) !== "diff") return undefined;
  const lines = textOf(code)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  if (lines.length === 0 || lines.some(isPatchLine)) return undefined;
  return [...new Set(lines.map(pathOfLine))];
}

/** A name with its commit, as a field has it: `main @ 9f3e85d`. */
const named = (field: string | undefined) => field?.split(" @ ", 1)[0]!.trim() || undefined;

/** What a review file says about itself, in one line: `workbench · thread-store → main`. */
export function reviewLine(meta: Readonly<Record<string, string>> | undefined): string | undefined {
  if (!meta) return undefined;
  const base = named(meta.base);
  const head = named(meta.head);
  const range = head && base ? `${head} → ${base}` : (head ?? base);
  const line = [meta.repo?.trim(), range].filter(Boolean).join(" · ");
  return line || undefined;
}

/**
 * The threads of a `diff` block: those on a line of one of its files, by
 * file, and the others, which are about the block.
 */
export function threadsOfDiff(threads: readonly CommentThread[], paths: readonly string[]) {
  const lines = new Map<string, CommentThread[]>();
  const block: CommentThread[] = [];
  for (const thread of threads) {
    const path = thread.anchor?.path;
    if (path === undefined || !paths.includes(path)) block.push(thread);
    else lines.set(path, [...(lines.get(path) ?? []), thread]);
  }
  return { lines, block };
}
