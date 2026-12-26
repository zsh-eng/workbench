import { expect, test } from "bun:test";
import { studyPeriod, studySummary } from "@/components/stats/period";
import { summarizeReviews } from "@/lib/db/review-stats";
import { sampleDays, sampleReviewLogs } from "@/elements/stats-fixture";

test("month and year use study days through today, including a leap day and a 04:00 boundary", () => {
  const days = summarizeReviews(
    [
      new Date(2023, 11, 31, 18),
      new Date(2024, 1, 29, 9),
      new Date(2024, 2, 1, 3, 59),
      new Date(2024, 2, 1, 4),
      new Date(2024, 2, 2, 16),
    ].map((review, i) => ({
      review,
      grade: i === 1 ? "Manual" : "Again",
      state: "New",
      duration: 9000,
    })),
  );
  const feb = studyPeriod(days, "2024-03-01", "Month", 1);
  expect(feb.bars).toHaveLength(29);
  expect(feb.bars[28]).toEqual({ date: "2024-02-29", total: 2 });
  expect(studySummary(feb.range)).toEqual({
    total: 2,
    ms: 18000,
    active: 1,
    graded: 1,
    again: 1,
    introduced: 2,
    peakHour: null,
  });
  const year = studyPeriod(days, "2024-03-01", "Year", 0);
  expect(year.bars.map((b) => b.total)).toEqual([0, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(studySummary(studyPeriod(days, "2024-03-01", "Year", 1).range).peakHour).toBe(18);
  expect(studyPeriod(days, "2024-03-01", "Month", 2).range).toEqual([]);
});

test("each month agrees with the yearly chart across four years of sparse review days", () => {
  const today = "2026-12-31";
  const days = sampleDays(sampleReviewLogs(1461, new Date(2026, 11, 31, 23).getTime()));
  for (let i = 0; i < 4; i++) {
    const year = studyPeriod(days, today, "Year", i);
    for (const [month, bar] of year.bars.entries()) {
      const { bars, range } = studyPeriod(days, today, "Month", i * 12 + 11 - month);
      expect(bars[0].date).toBe(bar.date);
      expect(studySummary(range).total).toBe(bar.total);
      expect(bars.reduce((n, b) => n + b.total, 0)).toBe(bar.total);
    }
  }
});
