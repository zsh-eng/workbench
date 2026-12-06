import type { MarkdownBlock, MarkdownDocument, MarkdownHeading } from "@/v2/behaviors/markdown";
import type { CommentThread } from "@/v2/behaviors/markdown-comments";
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

  const detached = document.threads.filter((thread) => !placed.has(thread.id));
  return {
    rows,
    title,
    outline,
    threads: [...rows.flatMap((row) => row.threads), ...detached],
    detached,
    ...(document.meta ? { meta: document.meta } : {}),
  };
}

/** A thread in one line: the first line of its first message. */
export const threadSummary = (thread: CommentThread) =>
  (thread.messages[0]?.body ?? "").split("\n", 1)[0]!.trim() || thread.words || "Comment";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The time of a message as the file holds it: `6 Dec 09:14`, the reader's clock. */
export const commentTime = (date: Date) =>
  `${date.getDate()} ${MONTHS[date.getMonth()]} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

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
