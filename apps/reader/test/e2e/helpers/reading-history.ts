import type { Page } from "@playwright/test";
import { DATABASE_MODULE } from "./global-setup";

const MINUTE = 60_000;

/** [days ago, hour, minutes read, from and to as chapter and percent]. */
type Visit = [
  daysAgo: number,
  hour: number,
  minutes: number,
  from: [chapter: number, progress: number],
  to: [chapter: number, progress: number],
];

/**
 * Three days of reading: two in a row, then five days away, then a day that
 * goes back to an earlier chapter and reads on.
 */
export const HISTORY_VISITS: Visit[] = [
  [9, 21, 25, [2, 0], [3, 40]],
  [8, 8, 15, [3, 40], [4, 10]],
  [8, 22, 20, [4, 10], [5, 0]],
  [2, 20, 15, [3, 0], [5, 60]],
];

/** Stores reading sessions for a book, as other days' visits left them. */
export async function seedReadingHistory(
  page: Page,
  bookId: string,
  visits: Visit[] = HISTORY_VISITS,
) {
  const now = Date.now();
  const rows = visits.map(([daysAgo, hour, minutes, from, to], index) => {
    const start = new Date(now);
    start.setDate(start.getDate() - daysAgo);
    start.setHours(hour, 0, 0, 0);
    const startedAt = start.getTime();
    const activeMs = minutes * MINUTE;
    return {
      id: `history-${index}`,
      bookId,
      deviceId: "history-device",
      readerInstanceId: `history-reader-${index}`,
      startedAt,
      endedAt: startedAt + activeMs,
      lastActiveAt: startedAt + activeMs,
      activeMs,
      startSpineIndex: from[0],
      startScrollProgress: from[1],
      endSpineIndex: to[0],
      endScrollProgress: to[1],
      isDeleted: false,
    };
  });
  await page.evaluate(
    async ({ path, rows }) => {
      const { syncV2Db } = await import(path);
      await syncV2Db.readingSessions.bulkPut(rows);
    },
    { path: DATABASE_MODULE, rows },
  );
}
