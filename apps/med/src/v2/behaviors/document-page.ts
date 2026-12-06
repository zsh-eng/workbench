import type { MarkdownBlock, MarkdownDocument, MarkdownHeading } from "@/v2/behaviors/markdown";
import { commentTime, type CommentThread } from "@/v2/behaviors/markdown-comments";
import { diffPaths } from "@/v2/behaviors/review-file";

/**
 * A document as a page: its blocks in rows, each with the threads that start
 * at it, and its outline. Pure: the page draws what this gives.
 */

/** The space above a row, by what the row is and what is before it. */
export type RowSpace = "first" | "section" | "subsection" | "afterTitle" | "afterHeading" | "block";

export interface PageRow {
  /**
   * The row's name among the rows. A row with threads is named by its first
   * thread, so it stays when the text above it changes, and a reply that is
   * not sent stays with it. A row of diffs is named by its files: a new
   * comment on it does not make it another row, which would draw its diffs again.
   */
  key: string;
  block: MarkdownBlock;
  space: RowSpace;
  /** The threads whose first mark is in the block, or that are on the block. */
  threads: CommentThread[];
  /** The files whose diffs the block shows, when it is a `diff` block of a review. */
  diff?: string[];
}

export interface OutlineItem {
  heading: MarkdownHeading;
  /** 0 for a section, 1 for a part of a section. */
  depth: 0 | 1;
  /** The open threads from this heading to the next one. */
  comments: number;
  /** The files whose diffs are from this heading to the next one, each with its row. */
  files: { path: string; row: number }[];
}

export interface DocumentPage {
  rows: PageRow[];
  /** The document's first heading, when it is the only one of the first level. */
  title?: MarkdownHeading;
  outline: OutlineItem[];
  /**
   * The files whose diffs are before the first section, each with its row: a
   * review with no section has all its files here.
   */
  files: OutlineItem["files"];
  /** The threads in the order of their words, then those whose words are gone. */
  threads: CommentThread[];
  /** The threads that no block names: their words are gone from the text. */
  detached: CommentThread[];
  /** The fields at the start of the file. */
  meta?: Record<string, string>;
}

const levelOf = (block: MarkdownBlock) => {
  const level = /^h([1-6])$/.exec(block.node.tagName)?.[1];
  return level ? Number(level) : undefined;
};

/**
 * `review`: the page has the diffs of a review, so a `diff` block that names
 * files is a row of diffs. Without it such a block is code, as any other.
 */
export function pageOf(document: MarkdownDocument, { review = false } = {}): DocumentPage {
  const byId = new Map(document.threads.map((thread) => [thread.id, thread]));
  const placed = new Set<string>();
  const rows: PageRow[] = [];
  const keys = new Map<string, number>();
  let before: number | "block" | undefined;
  for (const block of document.blocks) {
    const level = levelOf(block);
    const space: RowSpace =
      before === undefined
        ? "first"
        : level !== undefined
          ? level <= 2
            ? "section"
            : "subsection"
          : before === 1
            ? "afterTitle"
            : before === "block"
              ? "block"
              : "afterHeading";
    const threads: CommentThread[] = [];
    for (const id of block.comments) {
      const thread = byId.get(id);
      // A thread whose id is at two places is beside the first one.
      if (!thread || placed.has(id)) continue;
      placed.add(id);
      threads.push(thread);
    }
    const diff = review ? diffPaths(block) : undefined;
    let key = threads[0] ? `thread:${threads[0].id}` : block.key;
    if (diff) {
      const files = diff.join("\n");
      const nth = keys.get(files) ?? 0;
      keys.set(files, nth + 1);
      key = `diff:${nth}:${files}`;
    }
    rows.push({ key, block, space, threads, ...(diff ? { diff } : {}) });
    before = level ?? "block";
  }

  // The outline: a lone first heading is the title, and is not an item.
  const firsts = document.headings.filter((heading) => heading.level === 1);
  const title = firsts.length === 1 && document.headings[0] === firsts[0] ? firsts[0] : undefined;
  const items = document.headings.filter((heading) => heading !== title && heading.level <= 3);
  const top = Math.min(3, ...items.map((heading) => heading.level));
  const outline = items.map((heading, at): OutlineItem => {
    const next = items[at + 1]?.line ?? Infinity;
    let comments = 0;
    const files: OutlineItem["files"] = [];
    for (const [at, row] of rows.entries())
      if (row.block.start >= heading.line && row.block.start < next) {
        comments += row.threads.filter((thread) => !thread.resolved).length;
        for (const path of row.diff ?? []) files.push({ path, row: at });
      }
    return { heading, depth: heading.level > top ? 1 : 0, comments, files };
  });

  const first = items[0]?.line ?? Infinity;
  const files = rows.flatMap((row, at) =>
    row.block.start < first ? (row.diff ?? []).map((path) => ({ path, row: at })) : [],
  );

  const detached = document.threads.filter((thread) => !placed.has(thread.id));
  return {
    rows,
    title,
    outline,
    files,
    threads: [...rows.flatMap((row) => row.threads), ...detached],
    detached,
    ...(document.meta ? { meta: document.meta } : {}),
  };
}

/**
 * The words of Markdown source with no marks, for a place that shows them as
 * one run of plain text: a thread's closed line. It reads the common marks
 * (emphasis, code, a link, an image, the start of a list item, a quote or a
 * heading), not all of Markdown: a rare mark stays as it is written.
 */
export function plainWords(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
        .replace(/(`+)(.+?)\1/g, "$2")
        .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
        .replace(/(?<![\w*])([*_])(?=\S)(.+?)(?<=\S)\1(?![\w*])/g, "$2")
        .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
        .trim(),
    )
    .filter(Boolean)
    .join(" ");
}

/** A thread in one line: the first line of its first message. */
export const threadSummary = (thread: CommentThread) =>
  plainWords((thread.messages[0]?.body ?? "").split("\n", 1)[0]!) || thread.words || "Comment";

export { commentTime };

/**
 * The heading that the reader is in: the last one at or above a line a little
 * under the top of the view. `tops` are the headings' distances from that top.
 * The line is just under the place that the contents list brings a heading
 * to (32px), so the heading after it is not the current one. At the end of
 * the page it is the last heading: a short last section never comes up to
 * the line.
 */
export function currentHeading(
  tops: readonly (number | undefined)[],
  atEnd: boolean,
  line = 40,
): number {
  let current = 0;
  for (let at = 0; at < tops.length; at++) {
    const top = tops[at];
    if (top !== undefined && (atEnd || top <= line)) current = at;
  }
  return current;
}
