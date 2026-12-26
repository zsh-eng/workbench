import { studyPeriod, studySummary, type Period } from "@/components/stats/period";
import type { ReviewDay } from "@/lib/db/review-stats";

export function duration(ms: number) {
  const minutes = Math.round(ms / 60000);
  if (ms <= 0) return "0m";
  if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + "s";
  return minutes < 60 ? minutes + "m" : Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

export function breakdown(days: ReviewDay[]) {
  const sum = studySummary(days);
  const rows = [
    { name: "First look", keys: ["new"], color: "var(--orange)" },
    { name: "Learning", keys: ["learning", "relearning"], color: "var(--mint)" },
    { name: "Review", keys: ["review"], color: "var(--violet)" },
  ] as const;
  return {
    ...sum,
    rows: rows.map((row) => ({
      ...row,
      ms: days.reduce(
        (total, d) => total + row.keys.reduce((n, key) => n + d.durations[key], 0),
        0,
      ),
      count: days.reduce(
        (total, d) => total + row.keys.reduce((n, key) => n + d.counts[key], 0),
        0,
      ),
    })),
  };
}

export function studyChart(days: ReviewDay[], today: string, unit: Period, offset: number) {
  const { start, range, group, bars } = studyPeriod(days, today, unit, offset);
  const buckets = new Map<string, ReviewDay[]>();
  for (const day of range) {
    const key = group(day.date);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(day);
  }
  const columns = bars.map(({ date }) => {
    const entries = buckets.get(date) ?? [];
    return {
      date,
      entries,
      ms: entries.reduce((n, d) => n + Object.values(d.durations).reduce((a, b) => a + b, 0), 0),
    };
  });
  const peak = Math.max(...columns.map((c) => c.ms));
  const step =
    [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440].find(
      (n) => n * 60000 >= peak / 2,
    ) ?? Math.ceil(peak / 7200000) * 60;
  return { start, range, columns, max: step * 2 * 60000 };
}
