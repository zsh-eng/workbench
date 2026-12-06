import type { FileDiffMetadata } from "@pierre/diffs";
import type { DiffSide } from "@/v2/behaviors/diff-lines";
import type { DocumentPage } from "@/v2/behaviors/document-page";
import type { CommentThread } from "@/v2/behaviors/markdown-comments";
import { threadsOfDiff } from "@/v2/behaviors/review-file";

/**
 * Find in a page: the pattern of a query, and where it is in text that the
 * page has as data. Pure.
 *
 * A page of a review draws a diff only when the reader comes near it, and a
 * closed thread shows one line. So the matches in code and in threads are
 * counted here, from the text; the matches in the prose are counted where it
 * is drawn (`effects/use-document-find.ts`).
 */

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** The query is a regular expression. */
  regex?: boolean;
}

/**
 * The pattern that finds `query`: null for no query, and why there is none
 * for a query that is not a regular expression. As classic Med's find.
 */
export function findPattern(
  query: string,
  options: FindOptions = {},
): RegExp | { error: string } | null {
  if (!query) return null;
  const source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = options.matchCase ? "g" : "gi";
  try {
    return new RegExp(
      options.wholeWord
        ? `(?<![\\p{L}\\p{N}\\p{M}_])(?:${source})(?![\\p{L}\\p{N}\\p{M}_])`
        : source,
      `${flags}u`,
    );
  } catch {
    // A pattern as `foo\-bar` or `a{` is one only without the Unicode rules.
    try {
      return new RegExp(options.wholeWord ? `(?<![\\w])(?:${source})(?![\\w])` : source, flags);
    } catch {
      return { error: "Not a valid pattern" };
    }
  }
}

/** How many times the pattern is in the text. A match of no characters is not one. */
export function countIn(text: string, pattern: RegExp): number {
  let count = 0;
  for (const match of text.matchAll(pattern)) if (match[0].length > 0) count++;
  return count;
}

/** A line of a diff that has the pattern, and how many times. */
export interface LineMatch {
  side: DiffSide;
  line: number;
  count: number;
}

/**
 * The lines of a file's diff that have the pattern, in the order that the
 * diff shows them: in a change, the lines that it removed, then the lines
 * that it added.
 */
export function diffMatches(file: FileDiffMetadata, pattern: RegExp): LineMatch[] {
  const found: LineMatch[] = [];
  const read = (side: DiffSide, index: number, line: number) => {
    const text = (side === "new" ? file.additionLines : file.deletionLines)[index];
    const count = text === undefined ? 0 : countIn(text.replace(/\r?\n$/, ""), pattern);
    if (count > 0) found.push({ side, line, count });
  };
  for (const hunk of file.hunks) {
    // The number of the line at an index of the file's lines, in this hunk.
    const added = (index: number) => hunk.additionStart + (index - hunk.additionLineIndex);
    const removed = (index: number) => hunk.deletionStart + (index - hunk.deletionLineIndex);
    for (const part of hunk.hunkContent) {
      if (part.type === "context") {
        for (let at = 0; at < part.lines; at++)
          read("new", part.additionLineIndex + at, added(part.additionLineIndex + at));
        continue;
      }
      for (let at = 0; at < part.deletions; at++)
        read("old", part.deletionLineIndex + at, removed(part.deletionLineIndex + at));
      for (let at = 0; at < part.additions; at++)
        read("new", part.additionLineIndex + at, added(part.additionLineIndex + at));
    }
  }
  return found;
}

/** Where the reader is in the matches: the next one or the one before, around the ends. */
export function stepMatch(current: number, total: number, by: 1 | -1): number {
  if (total <= 0) return 0;
  return (((current + by) % total) + total) % total;
}

/**
 * A place of the page that has matches: a row's prose, a line of a diff, or
 * a thread's words. `row` is the row of the page that it is in; the threads
 * whose words are gone are after the last row.
 */
export type FindPlace =
  | { kind: "prose"; row: number; count: number }
  | { kind: "code"; row: number; path: string; side: DiffSide; line: number; count: number }
  | { kind: "thread"; row: number; id: string; count: number };

/** How many times the pattern is in a thread's words: its quoted code and its messages. */
export function threadMatches(thread: Pick<CommentThread, "quote" | "messages">, pattern: RegExp) {
  let count = thread.quote === undefined ? 0 : countIn(thread.quote, pattern);
  for (const message of thread.messages) count += countIn(message.body, pattern);
  return count;
}

/**
 * The places of a page that have matches, in the order of the page. `prose`
 * is the count of each row's prose, from where it is drawn. In a row of
 * diffs, each file's lines come before the threads on its lines, and the
 * threads on the block are last.
 */
export function findPlaces(
  page: Pick<DocumentPage, "rows" | "detached">,
  diffs: ReadonlyMap<string, FileDiffMetadata> | undefined,
  prose: readonly number[],
  pattern: RegExp,
): FindPlace[] {
  const places: FindPlace[] = [];
  const thread = (row: number) => (given: CommentThread) => {
    const count = threadMatches(given, pattern);
    if (count > 0) places.push({ kind: "thread", row, id: given.id, count });
  };
  page.rows.forEach(({ threads, diff }, row) => {
    const count = prose[row] ?? 0;
    if (count > 0) places.push({ kind: "prose", row, count });
    if (!diff || !diffs) {
      threads.forEach(thread(row));
      return;
    }
    const { lines, block } = threadsOfDiff(threads, diff);
    for (const path of diff) {
      const file = diffs.get(path);
      if (file)
        for (const match of diffMatches(file, pattern))
          places.push({ kind: "code", row, path, ...match });
      lines.get(path)?.forEach(thread(row));
    }
    block.forEach(thread(row));
  });
  page.detached.forEach(thread(page.rows.length));
  return places;
}

/** The place of the match at `index`, and which of the place's matches it is, from 0. */
export function matchAt(
  places: readonly FindPlace[],
  index: number,
): { place: FindPlace; nth: number } | undefined {
  let before = 0;
  for (const place of places) {
    if (index < before + place.count) return { place, nth: index - before };
    before += place.count;
  }
  return undefined;
}

/** A match by what it is in, not by its number in the page: the `nth` one of its place, from 0. */
export type FindAim =
  | { kind: "prose"; row: number; nth: number }
  | { kind: "code"; row: number; path: string; side: DiffSide; line: number; nth: number }
  | { kind: "thread"; id: string; nth: number };

/** The match at `index`, by what it is in. */
export function aimAt(places: readonly FindPlace[], index: number): FindAim | undefined {
  const found = matchAt(places, index);
  if (!found) return undefined;
  const { place, nth } = found;
  if (place.kind === "prose") return { kind: "prose", row: place.row, nth };
  if (place.kind === "thread") return { kind: "thread", id: place.id, nth };
  return {
    kind: "code",
    row: place.row,
    path: place.path,
    side: place.side,
    line: place.line,
    nth,
  };
}

/**
 * The index of a match in the places of a new text of the page: the reader
 * stays on the match that they are on when text before it gets more matches
 * or fewer. Undefined when the match is gone.
 */
export function indexOfAim(places: readonly FindPlace[], aim: FindAim): number | undefined {
  let before = 0;
  for (const place of places) {
    if (holds(place, aim)) return aim.nth < place.count ? before + aim.nth : undefined;
    before += place.count;
  }
  return undefined;
}

function holds(place: FindPlace, aim: FindAim): boolean {
  if (place.kind === "prose") return aim.kind === "prose" && place.row === aim.row;
  if (place.kind === "thread") return aim.kind === "thread" && place.id === aim.id;
  return (
    aim.kind === "code" &&
    place.row === aim.row &&
    place.path === aim.path &&
    place.side === aim.side &&
    place.line === aim.line
  );
}

/** The index of the first match in the row `row` or after it: the first one of all, if none. */
export function firstMatchFrom(places: readonly FindPlace[], row: number): number {
  let before = 0;
  for (const place of places) {
    if (place.row >= row) return before;
    before += place.count;
  }
  return 0;
}

/** The key of a file of the contents list: a file can be in two rows. */
export const fileKey = (row: number, path: string) => `${row}:${path}`;

/**
 * How many matches each line of the contents list has: a heading (by its
 * id) has those from it to the next heading, and a file (`fileKey`) those in
 * its lines.
 */
export function contentsMatches(
  page: Pick<DocumentPage, "rows" | "title" | "outline">,
  places: readonly FindPlace[],
) {
  const headings = new Map<string, number>();
  const files = new Map<string, number>();
  const marks = [
    ...(page.title ? [page.title] : []),
    ...page.outline.map((item) => item.heading),
  ].toSorted((a, b) => a.line - b.line);
  for (const place of places) {
    const line = page.rows[place.row]?.block.start;
    // A thread whose words are gone is in no section.
    const heading = line === undefined ? undefined : marks.findLast((mark) => mark.line <= line);
    if (heading) headings.set(heading.id, (headings.get(heading.id) ?? 0) + place.count);
    if (place.kind === "code") {
      const key = fileKey(place.row, place.path);
      files.set(key, (files.get(key) ?? 0) + place.count);
    }
  }
  return { headings, files };
}

export type ContentsMatches = ReturnType<typeof contentsMatches>;
