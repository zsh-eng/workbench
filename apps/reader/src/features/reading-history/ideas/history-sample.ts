import {
  SAMPLE_CHAPTER_ENTRIES,
  SAMPLE_CHAPTER_START_PAGES,
  SAMPLE_TOTAL_PAGES,
} from "@/features/elements/specimens/sample-book-fixture";
import type { HighlightColor } from "@/lib/highlight-constants";

/**
 * A made-up history of reading the sample book, for the Reading history
 * ideas. The real one comes from the book's reading sessions (where each
 * visit started and ended, how long it was active, on which device), its
 * highlights and notes, and its reading status log.
 */

export interface HistoryVisit {
  id: string;
  startedAt: number;
  activeMs: number;
  fromPage: number;
  toPage: number;
  device: "iPhone" | "iPad";
}

export interface HistoryMark {
  id: string;
  at: number;
  page: number;
  kind: "highlight" | "note";
  color: Exclude<HighlightColor, "invisible">;
}

export interface HistoryChapter {
  index: number;
  /** "The Pool of Tears", without "Chapter 2." */
  title: string;
  startPage: number;
  endPage: number;
}

export interface HistoryDay {
  /** Midnight, local time. */
  day: number;
  visits: HistoryVisit[];
  activeMs: number;
  fromPage: number;
  toPage: number;
  marks: HistoryMark[];
  /** Read from earlier in the book than the reading had reached. */
  wentBack: boolean;
}

export interface ReadingHistorySample {
  now: number;
  addedAt: number;
  startedAt: number;
  totalPages: number;
  currentPage: number;
  chapters: HistoryChapter[];
  visits: HistoryVisit[];
  marks: HistoryMark[];
  /** Newest first. */
  days: HistoryDay[];
  activeMs: number;
}

const DAY = 86_400_000;
const MINUTE = 60_000;

// Days before today, the time of day, pages, minutes and device. Reading
// goes forward, stalls for a week, goes back to reread chapter 3, and
// picks up in short visits.
const VISITS: [
  number,
  string,
  number,
  number,
  number,
  HistoryVisit["device"],
][] = [
  [34, "21:10", 1, 9, 18, "iPhone"],
  [33, "07:45", 9, 18, 16, "iPhone"],
  [33, "22:05", 18, 26, 23, "iPad"],
  [31, "21:30", 26, 37, 27, "iPad"],
  [30, "12:20", 37, 41, 6, "iPhone"],
  [22, "20:50", 27, 45, 38, "iPad"],
  [21, "21:15", 45, 58, 24, "iPad"],
  [19, "08:00", 58, 66, 15, "iPhone"],
  [18, "22:10", 66, 80, 41, "iPad"],
  [13, "21:40", 80, 86, 11, "iPhone"],
  [11, "21:00", 86, 94, 19, "iPad"],
  [6, "07:50", 94, 97, 8, "iPhone"],
  [3, "22:20", 97, 101, 9, "iPad"],
  [0, "", 101, 103, 7, "iPhone"],
];

const MARKS: [number, number, HistoryMark["kind"], HistoryMark["color"]][] = [
  [33, 12, "highlight", "yellow"],
  [31, 30, "highlight", "green"],
  [31, 33, "note", "yellow"],
  [22, 29, "highlight", "blue"],
  [22, 41, "highlight", "yellow"],
  [21, 52, "note", "magenta"],
  [18, 70, "highlight", "yellow"],
  [18, 75, "highlight", "green"],
  [11, 90, "highlight", "blue"],
  [6, 95, "highlight", "yellow"],
];

function midnight(time: number) {
  const date = new Date(time);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

function at(now: number, daysAgo: number, clock: string) {
  // Today's visit ended a few minutes ago.
  if (!clock) return now - 40 * MINUTE;
  const [hours, minutes] = clock.split(":").map(Number);
  const date = new Date(midnight(now));
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes);
  return date.getTime();
}

export function createHistorySample(now = Date.now()): ReadingHistorySample {
  const visits = VISITS.map(
    ([daysAgo, clock, fromPage, toPage, minutes, device], index) => ({
      id: `visit-${index}`,
      startedAt: at(now, daysAgo, clock),
      activeMs: minutes * MINUTE,
      fromPage,
      toPage,
      device,
    }),
  );
  // Each mark is made during the visit that read its page.
  const marks = MARKS.map(([daysAgo, page, kind, color], index) => {
    const day = midnight(at(now, daysAgo, "12:00"));
    const visit =
      visits.find(
        (visit) =>
          midnight(visit.startedAt) === day &&
          visit.fromPage <= page &&
          page <= visit.toPage,
      ) ?? visits.find((visit) => midnight(visit.startedAt) === day)!;
    const share =
      (page - visit.fromPage) / Math.max(1, visit.toPage - visit.fromPage);
    return {
      id: `mark-${index}`,
      at: visit.startedAt + share * visit.activeMs,
      page,
      kind,
      color,
    };
  });
  const chapters = SAMPLE_CHAPTER_ENTRIES.map((entry, index) => ({
    index,
    title: entry.title.replace(/^Chapter \d+\.\s*/, ""),
    startPage: SAMPLE_CHAPTER_START_PAGES[index],
    endPage:
      (SAMPLE_CHAPTER_START_PAGES[index + 1] ?? SAMPLE_TOTAL_PAGES + 1) - 1,
  }));

  const days: HistoryDay[] = [];
  let reached = 0;
  for (const visit of visits) {
    const day = midnight(visit.startedAt);
    let entry = days.at(-1);
    if (entry?.day !== day) {
      entry = {
        day,
        visits: [],
        activeMs: 0,
        fromPage: visit.fromPage,
        toPage: visit.toPage,
        marks: [],
        wentBack: false,
      };
      days.push(entry);
    }
    entry.visits.push(visit);
    entry.activeMs += visit.activeMs;
    entry.fromPage = Math.min(entry.fromPage, visit.fromPage);
    entry.toPage = Math.max(entry.toPage, visit.toPage);
    if (visit.fromPage < reached - 1) entry.wentBack = true;
    reached = Math.max(reached, visit.toPage);
  }
  for (const mark of marks) {
    days.find((day) => day.day === midnight(mark.at))?.marks.push(mark);
  }

  return {
    now,
    addedAt: at(now, 41, "19:30"),
    startedAt: visits[0].startedAt,
    totalPages: SAMPLE_TOTAL_PAGES,
    currentPage: visits.at(-1)!.toPage,
    chapters,
    visits,
    marks,
    days: days.reverse(),
    activeMs: visits.reduce((sum, visit) => sum + visit.activeMs, 0),
  };
}

export function chapterAt(
  history: ReadingHistorySample,
  page: number,
): HistoryChapter {
  return (
    [...history.chapters]
      .reverse()
      .find((chapter) => chapter.startPage <= page) ?? history.chapters[0]
  );
}

/** Minutes a day spent in each chapter, by the pages it read in each. */
export function timeByChapter(history: ReadingHistorySample) {
  const spent = new Map<number, number>();
  for (const visit of history.visits) {
    const pages = Math.max(1, visit.toPage - visit.fromPage);
    for (const chapter of history.chapters) {
      const overlap =
        Math.min(visit.toPage, chapter.endPage + 1) -
        Math.max(visit.fromPage, chapter.startPage);
      if (overlap > 0)
        spent.set(
          chapter.index,
          (spent.get(chapter.index) ?? 0) + (visit.activeMs * overlap) / pages,
        );
    }
  }
  return history.chapters.map((chapter) => ({
    chapter,
    activeMs: spent.get(chapter.index) ?? 0,
  }));
}

export const HISTORY_DAY = DAY;
