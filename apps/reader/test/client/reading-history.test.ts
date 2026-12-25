import {
  buildReadingHistory,
  foldHistoryMonths,
  timeLeftAtPace,
  type HistoryMark,
  type HistorySession,
} from "@/features/reading-history/reading-history";
import { describe, expect, it } from "vite-plus/test";

const MINUTE = 60_000;
const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime();

function session(
  id: string,
  startedAt: number,
  minutes: number,
  from: [chapter: number, progress: number],
  to: [chapter: number, progress: number],
): HistorySession {
  return {
    id,
    bookId: "book",
    startedAt,
    activeMs: minutes * MINUTE,
    startSpineIndex: from[0],
    startScrollProgress: from[1],
    endSpineIndex: to[0],
    endScrollProgress: to[1],
  };
}

// Three chapters of ten, twenty and ten pages.
const book = {
  now: at(22, 12),
  addedAt: at(1, 9),
  chapterTitles: ["One", "Two", "Three"],
  chapterStartPages: [1, 11, 31],
  pages: { current: 20, total: 40 },
};

describe("a book's reading history", () => {
  it("lists each day read, newest first, with its chapters, pages and time", () => {
    const history = buildReadingHistory({
      ...book,
      marks: [],
      sessions: [
        session("b", at(12, 21), 20, [1, 0], [1, 50]),
        session("a", at(10, 8), 10, [0, 0], [0, 100]),
        session("c", at(12, 23), 5, [1, 50], [1, 100]),
      ],
    });
    expect(history.startedAt).toBe(at(10, 8));
    expect(history.activeMs).toBe(35 * MINUTE);
    expect(history.days.map((day) => new Date(day.day).getDate())).toEqual([12, 10]);
    const [later, first] = history.days;
    expect(first).toMatchObject({ fromChapter: 0, toChapter: 0, fromPage: 1 });
    expect(first.toPage).toBe(10);
    expect(later).toMatchObject({
      activeMs: 25 * MINUTE,
      fromChapter: 1,
      toChapter: 1,
      fromPage: 11,
      toPage: 30,
      wentBack: false,
    });
    expect(later.visits.map((visit) => visit.id)).toEqual(["b", "c"]);
  });

  it("says when a day went back to earlier pages", () => {
    const history = buildReadingHistory({
      ...book,
      marks: [],
      sessions: [
        session("a", at(10, 8), 30, [0, 0], [1, 80]),
        session("b", at(11, 8), 10, [0, 20], [0, 60]),
        session("c", at(12, 8), 10, [1, 80], [2, 10]),
      ],
    });
    expect(history.days.map((day) => day.wentBack)).toEqual([false, true, false]);
  });

  it("lists qualifying visits under a minute even without marks", () => {
    const marks: HistoryMark[] = [{ id: "h", at: at(14, 9), kind: "highlight", color: "yellow" }];
    const history = buildReadingHistory({
      ...book,
      marks,
      sessions: [
        session("a", at(10, 8), 10, [0, 0], [0, 50]),
        {
          ...session("stray", at(11, 8), 0, [0, 50], [0, 50]),
          activeMs: 19_999,
        },
        { ...session("b", at(13, 8), 0, [0, 50], [0, 50]), activeMs: 20_000 },
        { ...session("c", at(14, 9), 0, [0, 50], [0, 55]), activeMs: 30_000 },
      ],
    });
    expect(history.days.map((day) => new Date(day.day).getDate())).toEqual([14, 13, 10]);
    expect(history.days[0].marks).toEqual(marks);
    expect(history.activeMs).toBe(10 * MINUTE + 50_000);
    expect(history.visits.map((visit) => visit.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps highlights and notes on their own days without a timed visit", () => {
    const history = buildReadingHistory({
      ...book,
      marks: [
        { id: "h", at: at(10, 16), kind: "highlight", color: "yellow" },
        { id: "n", at: at(12, 0), kind: "note", color: "blue" },
      ],
      sessions: [
        { ...session("stray", at(10, 16), 0, [0, 0], [0, 0]), activeMs: 2_000 },
        session("timed", at(11, 23), 61, [1, 0], [1, 50]),
        {
          ...session("return", at(12, 0), 0, [1, 50], [1, 50]),
          activeMs: 4_000,
        },
      ],
    });
    expect(history.startedAt).toBe(at(10, 16));
    expect(history.activeMs).toBe(61 * MINUTE + 4_000);
    expect(history.days).toMatchObject([
      { day: at(12, 0), activeMs: 0, visits: [], marks: [{ id: "n" }] },
      { day: at(11, 0), activeMs: 61 * MINUTE + 4_000, marks: [] },
      { day: at(10, 0), activeMs: 0, visits: [], marks: [{ id: "h" }] },
    ]);
  });

  it("has no pages while the book's pages are not counted", () => {
    const history = buildReadingHistory({
      ...book,
      chapterStartPages: [1, null, null],
      pages: null,
      marks: [],
      sessions: [session("a", at(10, 8), 10, [0, 0], [1, 50])],
    });
    expect(history.totalPages).toBe(0);
    expect(history.days[0]).toMatchObject({
      fromChapter: 0,
      toChapter: 1,
      fromPage: 0,
      toPage: 0,
    });
    expect(timeLeftAtPace(history)).toBeNull();
  });

  it("is empty for a book not read yet", () => {
    const history = buildReadingHistory({ ...book, marks: [], sessions: [] });
    expect(history.days).toEqual([]);
    expect(history.startedAt).toBe(book.now);
  });

  it("keeps time from browsing but learns pace only from forward reading in this book", () => {
    const browsing = [
      session("reverse", at(8, 9), 10, [2, 100], [0, 0]),
      session("stationary", at(9, 9), 6, [1, 0], [1, 0]),
      session("scrub", at(9, 12), 1, [0, 0], [2, 100]),
    ];
    const history = (sessions: HistorySession[]) =>
      buildReadingHistory({ ...book, marks: [], sessions });
    const skim = history(browsing);
    expect(skim.activeMs).toBe(17 * MINUTE);
    expect(skim.visits[0]).toMatchObject({ fromPage: 1, toPage: 40 });
    expect(timeLeftAtPace(skim)).toBeNull();
    const shortReturn = {
      ...session("return", at(9, 12) + 2 * MINUTE, 0, [2, 100], [2, 100]),
      activeMs: 19_000,
    };
    const returned = history([...browsing, shortReturn]);
    expect(returned.activeMs).toBe(17 * MINUTE + 19_000);
    expect(timeLeftAtPace(returned)).toBeNull();
    const dense = history([...browsing, session("read", at(10, 8), 38, [0, 0], [1, 45])]);
    const quick = history([
      { ...session("other", at(10, 9), 19, [0, 0], [1, 45]), bookId: "other" },
    ]);
    expect(timeLeftAtPace(quick)).toBe(20 * MINUTE);
    expect(timeLeftAtPace(dense)).toBe(40 * MINUTE);
    expect(dense.activeMs).toBe(55 * MINUTE);
  });

  it("tells the time left at the pace so far", () => {
    // Nineteen pages in thirty-eight minutes; twenty pages are left.
    const history = buildReadingHistory({
      ...book,
      marks: [],
      sessions: [session("a", at(10, 8), 38, [0, 0], [1, 45])],
    });
    expect(history.days[0]).toMatchObject({ fromPage: 1, toPage: 20 });
    expect(timeLeftAtPace(history)).toBe(40 * MINUTE);
  });
});

describe("the months of a reading history", () => {
  // Read on these days of September, October and November 2026.
  const read = (days: [month: number, day: number][], today = 22) =>
    buildReadingHistory({
      ...book,
      now: new Date(2026, 10, today, 12).getTime(),
      marks: [],
      sessions: days.map(([month, day], index) =>
        session(
          `s${index}`,
          new Date(2026, month, day, 8).getTime(),
          10,
          [0, index * 10],
          [0, index * 10 + 10],
        ),
      ),
    });
  const shape = (history: ReturnType<typeof read>) =>
    foldHistoryMonths(history.days, history.now).map((entry) =>
      entry.kind === "day"
        ? new Date(entry.day.day).getDate()
        : `${new Date(entry.month.month).getMonth() + 1}: ${entry.month.days.length}`,
    );

  it("folds a month read more than three weeks ago to one line", () => {
    const history = read([
      [8, 3],
      [8, 4],
      [8, 9],
      [9, 2],
      [9, 3],
      [9, 20],
      [10, 5],
      [10, 21],
    ]);
    expect(shape(history)).toEqual([21, 5, "10: 3", "9: 3"]);
    const october = foldHistoryMonths(history.days, history.now)[2];
    expect(october).toMatchObject({
      kind: "month",
      month: {
        month: new Date(2026, 9, 1).getTime(),
        activeMs: 30 * MINUTE,
        fromPage: 4,
        toPage: 6,
      },
    });
  });

  it("keeps the days of the newest month read, however long ago", () => {
    expect(
      shape(
        read([
          [8, 3],
          [8, 4],
          [8, 9],
          [8, 12],
        ]),
      ),
    ).toEqual([12, 9, 4, 3]);
  });

  it("keeps the days of a month with reading in the last three weeks, or with a day or two", () => {
    expect(
      shape(
        read(
          [
            [8, 28],
            [8, 29],
            [9, 6],
            [9, 7],
            [9, 31],
            [10, 2],
            [10, 14],
          ],
          15,
        ),
      ),
    ).toEqual([14, 2, 31, 7, 6, 29, 28]);
  });
});
