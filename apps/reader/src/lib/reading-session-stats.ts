import { localDay, readingVisits, summarizeTime } from "@workbench/activity-time";
import {
  differenceInCalendarMonths,
  eachDayOfInterval,
  eachMonthOfInterval,
  eachYearOfInterval,
  endOfMonth,
  endOfYear,
  format,
  startOfDay,
  startOfMonth,
  startOfYear,
  subDays,
} from "date-fns";

export type ReadingSessionRange =
  | { kind: "rolling"; days: 7 | 30 | 365 }
  | { kind: "calendar-month"; year: number; month: number }
  | { kind: "calendar-year"; year: number }
  | { kind: "all" };

export const DEFAULT_READING_SESSION_RANGE: ReadingSessionRange = {
  kind: "rolling",
  days: 30,
};

export interface ReadingSessionAnalyticsRecord {
  id: string;
  bookId: string;
  startedAt: number;
  lastActiveAt?: number;
  activeMs: number;
}

export interface BookFinish {
  source?: "Goodreads";
  bookId: string;
  timestamp: number;
}

export interface ReadingSessionBookRecord {
  id: string;
  title: string;
  author: string;
}

export interface ReadingTimeBucket {
  key: string;
  label: string;
  shortLabel: string;
  activeMs: number;
}

export interface ReadingBookSummary {
  bookId: string;
  title: string;
  author: string;
  activeMs: number;
  sessionCount: number;
  lastReadAt: number;
}

export interface RecentReadingSession {
  id: string;
  bookId: string;
  bookTitle: string;
  startedAt: number;
  activeMs: number;
}

export interface HistoricalTime {
  bookId: string;
  source: "Libby" | "Kindle";
  ms: number;
  /** YYYY-MM-DD for an observed day, YYYY-MM or YYYY for an estimate, empty for undated. */
  period: string;
}
export interface ReadingSessionsOverview {
  /** Start of recorded history, independent of the selected period. */
  firstRecordedAt: number | null;
  firstDay: string;
  lastDay: string;
  imported: HistoricalTime[];
  unchartedMs: number;
  finishedIds: string[];
  rereadCount: number;
  rereadsByBook: Map<string, number>;
  goodreadsCount: number;
  totalActiveMs: number;
  sessionCount: number;
  finishedBookCount: number;
  activeDays: number;
  hasImportedDays: boolean;
  averageSessionMs: number;
  timeBuckets: ReadingTimeBucket[];
  bookSummaries: ReadingBookSummary[];
  recentSessions: RecentReadingSession[];
}

type BucketGranularity = "day" | "month" | "year";

interface BucketDefinition {
  date: Date;
  granularity: BucketGranularity;
  label: string;
  shortLabel: string;
}

interface DateRange {
  start: Date;
  end: Date;
}

function getBucketKey(date: Date, granularity: BucketGranularity): string {
  if (granularity === "day") return format(date, "yyyy-MM-dd");
  if (granularity === "month") return format(date, "yyyy-MM");
  return format(date, "yyyy");
}

function getDateRange(
  range: ReadingSessionRange,
  now: Date,
  firstRecordedAt: number | null,
): DateRange {
  if (range.kind === "rolling") {
    return {
      start: startOfDay(subDays(now, range.days - 1)),
      end: now,
    };
  }

  if (range.kind === "calendar-month") {
    const month = new Date(range.year, range.month, 1);
    return { start: startOfMonth(month), end: endOfMonth(month) };
  }

  if (range.kind === "calendar-year") {
    const year = new Date(range.year, 0, 1);
    return { start: startOfYear(year), end: endOfYear(year) };
  }

  return { start: startOfMonth(firstRecordedAt ?? now), end: now };
}

function getBucketDefinitions(
  range: ReadingSessionRange,
  start: Date,
  end: Date,
): BucketDefinition[] {
  if ((range.kind === "rolling" && range.days !== 365) || range.kind === "calendar-month") {
    return eachDayOfInterval({ start, end }).map((date) => ({
      date,
      granularity: "day",
      label: format(date, "EEEE, d MMMM"),
      shortLabel:
        range.kind === "rolling" && range.days === 7 ? format(date, "EEE") : format(date, "d"),
    }));
  }

  const monthCount = differenceInCalendarMonths(startOfMonth(end), start) + 1;
  const useYears = range.kind === "all" && monthCount > 18;
  if (useYears) {
    return eachYearOfInterval({
      start: startOfYear(start),
      end,
    }).map((date) => ({
      date,
      granularity: "year",
      label: format(date, "yyyy"),
      shortLabel: format(date, "yyyy"),
    }));
  }

  return eachMonthOfInterval({ start, end }).map((date) => ({
    date,
    granularity: "month",
    label: format(date, "MMMM yyyy"),
    shortLabel: range.kind === "all" ? format(date, "MMM yy") : format(date, "MMM"),
  }));
}

/** Prepare once across the full history so a return can cross midnight. */
export function bookReadingVisits<T extends ReadingSessionAnalyticsRecord>(
  sessions: readonly T[],
  now: number,
) {
  return readingVisits(
    sessions.map((session) => ({
      ...session,
      subject: { kind: "book", id: session.bookId },
    })),
    now,
    30_000, // Reader treats isolated opens under half a minute as accidental.
  );
}

export function getTotalRecordedReadingTime(
  sessions: readonly ReadingSessionAnalyticsRecord[],
  now = Date.now(),
): number {
  return getRecordedReadingTimeSummary(sessions, now).totalMs;
}

/** Uses the same session-start day assignment as the Sessions page. */
export function getRecordedReadingTimeSummary(
  sessions: readonly ReadingSessionAnalyticsRecord[],
  now = Date.now(),
): { todayMs: number; totalMs: number } {
  const summary = summarizeTime(bookReadingVisits(sessions, now), { to: now });
  return {
    todayMs: summary.buckets.get(localDay(now)) ?? 0,
    totalMs: summary.activeMs,
  };
}

/**
 * Builds the product-facing reading summary from session records. Reading time
 * is assigned to the session start bucket because sessions store accumulated
 * active time, not a timestamp for every active interval. The totals follow
 * the shared rules of `summarizeTime` (`packages/activity-time`).
 */
export function buildReadingSessionsOverview({
  sessions,
  books,
  finishes,
  history,
  range,
  now = Date.now(),
}: {
  sessions: readonly ReadingSessionAnalyticsRecord[];
  books: readonly ReadingSessionBookRecord[];
  finishes: readonly BookFinish[];
  history?: {
    times: HistoricalTime[];
    days: Set<string>;
    undatedFinishes: Set<string>;
    recalledFinishes?: Set<string>;
    monthFinishes?: { bookId: string; month: string; reconstructed?: boolean }[];
    rereads?: { bookId: string; dates: string[]; undated: number }[];
  };
  range: ReadingSessionRange;
  now?: number;
}): ReadingSessionsOverview {
  const visits = bookReadingVisits(sessions, now);
  let earliest = Infinity;
  for (const visit of visits) earliest = Math.min(earliest, visit.startedAt);
  for (const { month } of history?.monthFinishes ?? []) {
    const at = new Date(month + (month.length === 4 ? "-01-01T00:00" : "-01T00:00")).getTime();
    if (at <= now) earliest = Math.min(earliest, at);
  }
  for (const { timestamp } of finishes) {
    if (timestamp <= now) earliest = Math.min(earliest, timestamp);
  }
  for (const date of history?.days ?? []) {
    const at = new Date(date + "T00:00").getTime();
    if (at <= now) earliest = Math.min(earliest, at);
  }
  const firstRecordedAt = Number.isFinite(earliest) ? earliest : null;
  const dateRange = getDateRange(range, new Date(now), firstRecordedAt);
  const from = dateRange.start.getTime();
  const to = Math.min(dateRange.end.getTime(), now);
  // A reread can have a finish in a different year. Use the dated events,
  // not today's shelf, and count each title only once per period.
  const goodreads = new Set(range.kind === "all" ? history?.undatedFinishes : undefined);
  // A partial date belongs only to calendar periods of equal or coarser precision.
  const inMonthRange = (month: string) =>
    range.kind !== "rolling" &&
    (month.length === 7 || range.kind !== "calendar-month") &&
    month >= localDay(from).slice(0, month.length) &&
    month <= localDay(to).slice(0, month.length);
  const finishedBooks = new Set(goodreads);
  for (const { bookId, month, reconstructed } of history?.monthFinishes ?? []) {
    if (!inMonthRange(month)) continue;
    finishedBooks.add(bookId);
    if (!reconstructed) goodreads.add(bookId);
  }
  if (range.kind === "all") {
    for (const id of history?.recalledFinishes ?? []) finishedBooks.add(id);
  }
  for (const { bookId, timestamp, source } of finishes) {
    if (timestamp < from || timestamp > to) continue;
    finishedBooks.add(bookId);
    if (source === "Goodreads") goodreads.add(bookId);
  }
  const booksById = new Map(books.map((book) => [book.id, book]));
  const bucketDefinitions = getBucketDefinitions(range, dateRange.start, dateRange.end);
  const granularity = bucketDefinitions[0]?.granularity ?? "month";
  const summary = summarizeTime(visits, {
    from,
    to,
    bucket: (startedAt) => getBucketKey(new Date(startedAt), granularity),
  });
  const firstDay = localDay(from),
    lastDay = localDay(to);
  const days = new Set(summary.sessions.map((s) => localDay(s.startedAt)));
  let hasImportedDays = false;
  for (const day of history?.days ?? []) {
    if (day < firstDay || day > lastDay) continue;
    days.add(day);
    hasImportedDays = true;
  }

  const bookTimes = new Map<string, ReadingBookSummary>();
  function timeFor(bookId: string) {
    let row = bookTimes.get(bookId);
    if (!row) {
      const book = booksById.get(bookId);
      row = {
        bookId,
        title: book?.title ?? "Unavailable book",
        author: book?.author ?? "",
        activeMs: 0,
        sessionCount: 0,
        lastReadAt: 0,
      };
      bookTimes.set(bookId, row);
    }
    return row;
  }
  for (const total of summary.subjects) {
    const row = timeFor(total.subject.id);
    row.activeMs = total.activeMs;
    row.sessionCount = total.sessions;
    row.lastReadAt = total.lastStartedAt;
  }
  const timeBuckets = bucketDefinitions.map((bucket) => {
    const key = getBucketKey(bucket.date, bucket.granularity);
    return {
      key,
      label: bucket.label,
      shortLabel: bucket.shortLabel,
      activeMs: summary.buckets.get(key) ?? 0,
    };
  });
  const buckets = new Map(timeBuckets.map((b) => [b.key, b]));
  const precision = timeBuckets[0]?.key.length ?? 10;
  let totalActiveMs = summary.activeMs,
    unchartedMs = 0;
  const imported: HistoricalTime[] = [];
  for (const credit of history?.times ?? []) {
    const { period, ms } = credit;
    // Never turn a book timer into a visit. A calendar year can include
    // year-only evidence that cannot be assigned to its monthly bars.
    if (range.kind !== "all") {
      if (
        !period ||
        period < firstDay.slice(0, period.length) ||
        period > lastDay.slice(0, period.length)
      )
        continue;
      if (
        range.kind === "rolling" &&
        (period.length < precision ||
          (period.length === 7 && period === firstDay.slice(0, 7) && !firstDay.endsWith("-01")))
      )
        continue;
      if (range.kind === "calendar-month" && period.length < 7) continue;
    }
    if (period > lastDay) continue;
    imported.push(credit);
    totalActiveMs += ms;
    timeFor(credit.bookId).activeMs += ms;
    const bucket = buckets.get(period.slice(0, precision));
    if (bucket) bucket.activeMs += ms;
    else unchartedMs += ms;
  }
  const sessionCount = summary.sessions.length;
  const finishedIds = [...finishedBooks];
  const rereadsByBook = new Map<string, number>();
  let rereadCount = 0;
  for (const { bookId, dates, undated } of history?.rereads ?? []) {
    if (!finishedBooks.has(bookId)) continue;
    const count =
      dates.filter((day) =>
        day.length < 10 ? inMonthRange(day) : day >= firstDay && day <= lastDay,
      ).length + (range.kind === "all" ? undated : 0);
    if (count) rereadsByBook.set(bookId, count);
    rereadCount += count;
  }
  return {
    firstRecordedAt,
    firstDay,
    lastDay,
    totalActiveMs,
    sessionCount,
    imported,
    unchartedMs,
    finishedIds,
    rereadCount,
    rereadsByBook,
    goodreadsCount: goodreads.size,
    finishedBookCount: finishedBooks.size,
    activeDays: days.size,
    hasImportedDays,
    averageSessionMs: sessionCount === 0 ? 0 : summary.activeMs / sessionCount,
    timeBuckets,
    bookSummaries: [...bookTimes.values()].sort(
      (a, b) => b.activeMs - a.activeMs || b.lastReadAt - a.lastReadAt,
    ),
    recentSessions: summary.sessions.slice(0, 14).map((session) => ({
      id: session.id,
      bookId: session.bookId,
      bookTitle: booksById.get(session.bookId)?.title ?? "Unavailable book",
      startedAt: session.startedAt,
      activeMs: session.activeMs,
    })),
  };
}

export function formatReadingDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "0 min";

  const totalMinutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (totalMinutes < 60) return `${totalMinutes} min`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}
