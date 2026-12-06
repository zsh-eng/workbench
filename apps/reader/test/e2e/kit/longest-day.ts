import type { BrowserContext, Page } from "@playwright/test";
import { DATABASE_MODULE } from "../helpers/global-setup";
import signedOut from "./signed-out";

/**
 * Charts for the Sessions page's "Your longest day" note: where the longest
 * day falls, and which days around it are nearly as long.
 */
export const LONGEST_DAY_SHAPES = [
  "alone",
  "one-side",
  "both-sides",
  "first",
  "last",
  "first-blocked",
  "last-blocked",
] as const;
export type LongestDayShape = (typeof LONGEST_DAY_SHAPES)[number];

const LONGEST = 120;
/** The other days, under half the longest; a 0 is a day without reading. */
const OTHER_DAYS = [
  26, 41, 0, 33, 52, 18, 45, 29, 0, 38, 57, 22, 35, 48, 15, 40, 31, 0, 50, 27,
  44, 36, 20, 54, 0, 39, 25, 47, 33, 42,
];

/** Minutes read on each of `days` days, oldest first. */
export function longestDayMinutes(
  shape: LongestDayShape,
  days: number,
): number[] {
  const minutes = Array.from(
    { length: days },
    (_, day) => OTHER_DAYS[day % OTHER_DAYS.length],
  );
  const set = (day: number, share: number) => {
    minutes[day] = Math.round(LONGEST * share);
  };
  const middle = Math.floor(days / 2);
  // Toward the side with more room, which the note would choose first.
  const roomier = middle > days - 1 - middle ? -1 : 1;
  if (shape === "alone") set(middle, 1);
  if (shape === "one-side") {
    set(middle, 1);
    set(middle + roomier, 0.94);
    set(middle + 2 * roomier, 0.9);
  }
  if (shape === "both-sides") {
    set(middle, 1);
    set(middle - 1, 0.95);
    set(middle + 1, 0.93);
    set(middle - 2, 0.85);
    set(middle + 2, 0.8);
  }
  if (shape === "first" || shape === "first-blocked") set(0, 1);
  if (shape === "first-blocked") set(1, 0.95);
  if (shape === "last" || shape === "last-blocked") set(days - 1, 1);
  if (shape === "last-blocked") set(days - 2, 0.95);
  return minutes;
}

/**
 * Stores a session at 8 pm on each day read, the last day being today, in a
 * page on the app's origin. Today's starts by now.
 */
export async function seedLongestDay(
  page: Page,
  shape: LongestDayShape,
  days: number,
) {
  const now = Date.now();
  const rows = longestDayMinutes(shape, days).flatMap((minutes, index) => {
    if (!minutes) return [];
    const day = new Date(now);
    day.setDate(day.getDate() - (days - 1 - index));
    day.setHours(0, 0, 0, 0);
    const startedAt = Math.max(
      day.getTime(),
      Math.min(day.getTime() + 20 * 3_600_000, now - 60_000),
    );
    const activeMs = minutes * 60_000;
    return [
      {
        id: `longest-day-${index}`,
        bookId: "longest-day-book",
        deviceId: "longest-day-device",
        readerInstanceId: `longest-day-reader-${index}`,
        startedAt,
        endedAt: startedAt + activeMs,
        lastActiveAt: startedAt + activeMs,
        activeMs,
        startSpineIndex: 0,
        startScrollProgress: 0,
        endSpineIndex: 1,
        endScrollProgress: 0,
        isDeleted: false,
      },
    ];
  });
  await page.evaluate(
    async ({ path, rows }) => {
      const { syncV2Db } = await import(path);
      await syncV2Db.readingSessions.bulkPut(rows);
    },
    { path: DATABASE_MODULE, rows },
  );
}

/**
 * agent-kit `--before`: signed out, with the chart `KIT_SHAPE` (alone) for
 * the period `KIT_PERIOD` (Week) stored. Open `/reading-sessions`, then
 * pick the period in `--steps`.
 */
export default async function longestDay(kit: {
  page: Page;
  context: BrowserContext;
}) {
  await signedOut(kit);
  await kit.page.goto("/");
  await seedLongestDay(
    kit.page,
    (process.env.KIT_SHAPE ?? "alone") as LongestDayShape,
    process.env.KIT_PERIOD === "Month" ? 30 : 7,
  );
  return {};
}
