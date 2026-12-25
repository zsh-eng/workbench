import type { HighlightColor } from "@/lib/highlight-constants";
import { bookReadingVisits, type ReadingSessionAnalyticsRecord } from "@/lib/reading-session-stats";

/**
 * One book's reading history: each visit, grouped by the day it began. It
 * is built from the book's reading sessions (where each began and ended,
 * and how long it was active), its highlights and its notes. Pages are the
 * pages of the book as it is set now, so they change with the type size.
 */

export const HISTORY_DAY = 86_400_000;

export interface HistoryVisit {
  id: string;
  startedAt: number;
  activeMs: number;
  /** Chapters by their place in the book. */
  fromChapter: number;
  toChapter: number;
  /** 0 while the book's pages are not counted. */
  fromPage: number;
  toPage: number;
  /** Time from the forward session alone, excluding attached short returns. */
  paceMs: number;
  /** It began earlier in the book than the reading had reached. */
  wentBack: boolean;
  device?: string;
}

export interface HistoryMark {
  id: string;
  at: number;
  kind: "highlight" | "note";
  color: Exclude<HighlightColor, "invisible">;
  page?: number;
}

export interface HistoryChapter {
  index: number;
  title: string;
  /** 0 while the book's pages are not counted. */
  startPage: number;
  endPage: number;
}

export interface HistoryDay {
  /** Midnight, local time. */
  day: number;
  visits: HistoryVisit[];
  activeMs: number;
  /** Both chapter indices are -1 on a day with marks alone. */
  fromChapter: number;
  toChapter: number;
  fromPage: number;
  toPage: number;
  marks: HistoryMark[];
  wentBack: boolean;
}

export interface ReadingHistory {
  now: number;
  addedAt: number;
  /** First listed visit or mark, or `now` for an empty history. */
  startedAt: number;
  /** 0 while the book's pages are not counted. */
  totalPages: number;
  currentPage: number;
  chapters: HistoryChapter[];
  /** Oldest first. */
  visits: HistoryVisit[];
  marks: HistoryMark[];
  /** Newest first. */
  days: HistoryDay[];
  activeMs: number;
}

/** A reading session, as much of it as the history reads. */
export interface HistorySession extends ReadingSessionAnalyticsRecord {
  startSpineIndex: number;
  /** Through its chapter, 0 to 100. */
  startScrollProgress: number;
  endSpineIndex: number;
  endScrollProgress: number;
}

export function historyMidnight(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Visits, oldest first, as days, newest first, each with its marks. */
export function groupHistoryDays(
  visits: readonly HistoryVisit[],
  marks: readonly HistoryMark[],
): HistoryDay[] {
  const days = new Map<number, HistoryDay>();
  const dayOf = (time: number, visit?: HistoryVisit) => {
    const key = historyMidnight(time);
    let day = days.get(key);
    if (!day) {
      day = {
        day: key,
        visits: [],
        activeMs: 0,
        fromChapter: visit?.fromChapter ?? -1,
        toChapter: visit?.toChapter ?? -1,
        fromPage: visit?.fromPage ?? 0,
        toPage: visit?.toPage ?? 0,
        marks: [],
        wentBack: false,
      };
      days.set(key, day);
    }
    return day;
  };
  for (const visit of visits) {
    const day = dayOf(visit.startedAt, visit);
    day.visits.push(visit);
    day.activeMs += visit.activeMs;
    day.fromChapter = Math.min(day.fromChapter, visit.fromChapter);
    day.toChapter = Math.max(day.toChapter, visit.toChapter);
    day.fromPage = Math.min(day.fromPage, visit.fromPage);
    day.toPage = Math.max(day.toPage, visit.toPage);
    day.wentBack ||= visit.wentBack;
  }
  // The visit can be too short to count or assigned to the previous day.
  // Keep the mark on its own date without inventing reading time.
  for (const mark of marks) dayOf(mark.at).marks.push(mark);
  return [...days.values()].sort((a, b) => b.day - a.day);
}

/**
 * The page of a place in a chapter, or 0 while the pages before it are not
 * counted. `starts` holds each chapter's first page.
 */
function pageAt(
  chapter: number,
  progress: number,
  starts: readonly (number | null)[],
  totalPages: number,
): number {
  const start = starts[chapter];
  if (!totalPages || start === null || start === undefined) return 0;
  const next = starts.slice(chapter + 1).find((page): page is number => page !== null);
  const count = (next ?? totalPages + 1) - start;
  if (count <= 0) return 0;
  const share = Math.min(100, Math.max(0, progress)) / 100;
  return Math.min(totalPages, start + Math.round(share * (count - 1)));
}

export function buildReadingHistory({
  now,
  addedAt,
  sessions,
  marks,
  chapterTitles,
  chapterStartPages,
  pages,
}: {
  now: number;
  addedAt: number;
  sessions: readonly HistorySession[];
  marks: readonly HistoryMark[];
  chapterTitles: readonly string[];
  chapterStartPages: readonly (number | null)[];
  /** The page in view and the book's pages, once every chapter is counted. */
  pages: { current: number; total: number } | null;
}): ReadingHistory {
  const totalPages = pages?.total ?? 0;
  const last = chapterTitles.length - 1;
  const chapterOf = (index: number) => Math.min(Math.max(0, index), last);
  // A place in the book as one number: the chapter, then how far through it.
  // The end of a chapter stays in that chapter.
  const placeOf = (chapter: number, progress: number) =>
    chapterOf(chapter) + Math.min(99.99, Math.max(0, progress)) / 100;

  let reached = -1;
  // Short returns add to daily time but their endpoints are not part of the
  // retained session's page range. Keep its original duration for pace.
  const visits = bookReadingVisits(
    sessions.map((session) => ({ ...session, originalMs: session.activeMs })),
    now,
  )
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((session): HistoryVisit => {
      const start = placeOf(session.startSpineIndex, session.startScrollProgress);
      const end = placeOf(session.endSpineIndex, session.endScrollProgress);
      // Reading back through a chapter still covers its pages in order.
      const [from, to] = start <= end ? [start, end] : [end, start];
      const page = (place: number) =>
        pageAt(
          Math.min(last, Math.floor(place)),
          (place - Math.floor(place)) * 100,
          chapterStartPages,
          totalPages,
        );
      // More than a twentieth of a chapter behind the furthest read.
      const wentBack = reached >= 0 && from < reached - 0.05;
      reached = Math.max(reached, to);
      return {
        id: session.id,
        startedAt: session.startedAt,
        activeMs: session.activeMs,
        fromChapter: Math.min(last, Math.floor(from)),
        toChapter: Math.min(last, Math.floor(to)),
        fromPage: page(from),
        toPage: page(to),
        paceMs: end > start ? session.originalMs : 0,
        wentBack,
      };
    });

  const days = groupHistoryDays(visits, marks);
  const firstDay = days.at(-1);
  const starts = chapterStartPages;
  return {
    now,
    addedAt,
    startedAt: firstDay?.visits[0]?.startedAt ?? firstDay?.marks[0]?.at ?? now,
    totalPages,
    currentPage: pages?.current ?? 0,
    chapters: chapterTitles.map((title, index) => {
      const startPage = pageAt(index, 0, starts, totalPages);
      return {
        index,
        title,
        startPage,
        endPage: startPage ? pageAt(index, 100, starts, totalPages) : 0,
      };
    }),
    visits,
    marks: [...marks],
    days,
    activeMs: visits.reduce((sum, visit) => sum + visit.activeMs, 0),
  };
}

export function chapterAt(history: Pick<ReadingHistory, "chapters">, page: number): HistoryChapter {
  return (
    [...history.chapters].reverse().find((chapter) => chapter.startPage <= page) ??
    history.chapters[0]
  );
}

/**
 * Estimate from this book alone. A visit records its endpoints, so a jump
 * inside a longer visit can still look like reading. Ignore obvious scrubs
 * (under two seconds per page), stationary visits and backwards navigation.
 * Keep every visit in the history and its active time in the daily totals.
 */
export function timeLeftAtPace(history: ReadingHistory): number | null {
  if (!history.totalPages) return null;
  let pages = 0;
  let activeMs = 0;
  for (const visit of history.visits) {
    if (!visit.fromPage || !visit.toPage) continue;
    const advanced = visit.toPage - visit.fromPage;
    if (advanced <= 0 || visit.paceMs < advanced * 2_000) continue;
    pages += advanced;
    activeMs += visit.paceMs;
  }
  const left = history.totalPages - history.currentPage;
  if (pages < 10 || left <= 0) return null;
  return (left * activeMs) / pages;
}

/** A month whose reading ended this many days ago, or more, can fold. */
const FOLD_AFTER_DAYS = 21;
/** A month of fewer days than this stays as its days. */
const FOLD_MIN_DAYS = 3;

/** A month of days read, shown as one line until it is opened. */
export interface HistoryMonth {
  /** The first of the month, at midnight, local time. */
  month: number;
  /** Newest first. */
  days: HistoryDay[];
  activeMs: number;
  /** 0 while the book's pages are not counted. */
  fromPage: number;
  toPage: number;
}

export type HistoryEntry =
  | { kind: "day"; day: HistoryDay }
  | { kind: "month"; month: HistoryMonth };

/**
 * A book's days, newest first, with the months read long ago folded to a
 * line each, so a book read over half a year stays a short list. The
 * newest month read always shows its days, and so does a month with
 * reading in the last three weeks, or with only a day or two.
 */
export function foldHistoryMonths(days: readonly HistoryDay[], now: number): HistoryEntry[] {
  const cutoff = historyMidnight(now) - FOLD_AFTER_DAYS * HISTORY_DAY;
  const months: HistoryDay[][] = [];
  let monthKey = -1;
  for (const day of days) {
    const date = new Date(day.day);
    const key = date.getFullYear() * 12 + date.getMonth();
    if (key !== monthKey) months.push([]);
    monthKey = key;
    months.at(-1)!.push(day);
  }
  return months.flatMap((month, index): HistoryEntry[] => {
    if (index === 0 || month.length < FOLD_MIN_DAYS || month[0].day > cutoff)
      return month.map((day) => ({ kind: "day", day }));
    const first = new Date(month[0].day);
    const paged = month.filter((day) => day.fromPage > 0);
    return [
      {
        kind: "month",
        month: {
          month: new Date(first.getFullYear(), first.getMonth(), 1).getTime(),
          days: month,
          activeMs: month.reduce((sum, day) => sum + day.activeMs, 0),
          fromPage: paged.length ? Math.min(...paged.map((day) => day.fromPage)) : 0,
          toPage: paged.length ? Math.max(...paged.map((day) => day.toPage)) : 0,
        },
      },
    ];
  });
}
