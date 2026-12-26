import { expect, test } from "bun:test";
import { summarizeReviews } from "@/lib/db/review-stats";
import { sampleYear } from "@/elements/study-time/fixture";
import { studyChart, breakdown } from "@/elements/study-time/summary";

test("study time respects the 04:00 boundary, and every minute belongs to one stage", () => {
  const days = summarizeReviews([
    { review: new Date(2024, 2, 1, 3, 59), grade: "Again", state: "Relearning", duration: 1653 },
    { review: new Date(2024, 2, 1, 4), grade: "Hard", state: "New", duration: 61000 },
    { review: new Date(2024, 2, 1, 5), grade: "Good", state: "Review", duration: 16000 },
  ]);
  const feb = studyChart(days, "2024-03-01", "Month", 1);
  expect(feb.columns[28].ms).toBe(1653);
  expect(breakdown(feb.range).rows.map((r) => r.ms)).toEqual([0, 1653, 0]);
  const march = studyChart(days, "2024-03-01", "Month", 0);
  expect(march.columns[0].ms).toBe(77000);
  expect(breakdown(march.range).rows.map((r) => r.ms)).toEqual([61000, 0, 16000]);
  expect(breakdown([]).ms).toBe(0);
});
test("period totals match time bars, stage totals and review counts for sparse sample history", () => {
  const days = sampleYear("2026-12-26");
  for (const unit of ["Year", "Month", "Week"] as const)
    for (let offset = 0; offset < 16; offset++) {
      const { range, columns } = studyChart(days, "2026-12-26", unit, offset);
      const stats = breakdown(range);
      expect(stats.ms).toBe(columns.reduce((n, c) => n + c.ms, 0));
      expect(stats.ms).toBe(stats.rows.reduce((n, r) => n + r.ms, 0));
      expect(stats.total).toBe(stats.rows.reduce((n, r) => n + r.count, 0));
    }
});
