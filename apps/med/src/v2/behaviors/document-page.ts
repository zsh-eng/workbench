import type { MarkdownBlock, MarkdownDocument, MarkdownHeading } from "@/v2/behaviors/markdown";
import type { CommentThread } from "@/v2/behaviors/markdown-comments";

/**
 * A document as a page: its blocks in rows, each with the threads that start
 * at it, and its outline. Pure: the page draws what this gives.
 */

/** The space above a row, by what the row is and what is before it. */
export type RowSpace = "first" | "section" | "subsection" | "afterTitle" | "afterHeading" | "block";

export interface PageRow {
  block: MarkdownBlock;
  space: RowSpace;
  /** The threads whose first mark is in the block, or that are on the block. */
  threads: CommentThread[];
}

export interface OutlineItem {
  heading: MarkdownHeading;
  /** 0 for a section, 1 for a part of a section. */
  depth: 0 | 1;
  /** The open threads from this heading to the next one. */
  comments: number;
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
}

const levelOf = (block: MarkdownBlock) => {
  const level = /^h([1-6])$/.exec(block.node.tagName)?.[1];
  return level ? Number(level) : undefined;
};

export function pageOf(document: MarkdownDocument): DocumentPage {
  const byId = new Map(document.threads.map((thread) => [thread.id, thread]));
  const placed = new Set<string>();
  const rows: PageRow[] = [];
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
    rows.push({ block, space, threads });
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
    for (const row of rows)
      if (row.block.start >= heading.line && row.block.start < next)
        comments += row.threads.filter((thread) => !thread.resolved).length;
    return { heading, depth: heading.level > top ? 1 : 0, comments };
  });

  const detached = document.threads.filter((thread) => !placed.has(thread.id));
  return {
    rows,
    title,
    outline,
    threads: [...rows.flatMap((row) => row.threads), ...detached],
    detached,
  };
}

/**
 * For each row, the row above it that has something in the margin: its
 * threads, or a comment that the reader starts (`also`). What is in a row's
 * margin goes under what is in that row's.
 */
export function marginsBefore(rows: readonly PageRow[], also?: number): (number | undefined)[] {
  let last: number | undefined;
  return rows.map((row, at) => {
    const before = last;
    if (row.threads.length > 0 || at === also) last = at;
    return before;
  });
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
