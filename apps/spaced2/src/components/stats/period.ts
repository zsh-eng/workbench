import type { ReviewDay } from "@/lib/db/review-stats";
import { addStudyDays, addStudyMonths } from "@/lib/study-day";

export type Period = "Week" | "Month" | "Year";

// The week rolls with the study day. Months and years follow the calendar.
// Date keys are already local study days, so don't apply the 04:00 cutoff again.
export function studyPeriod(days: ReviewDay[], today: string, period: Period, offset: number) {
  const year = Number(today.slice(0, 4)) - offset;
  const start =
    period === "Week"
      ? addStudyDays(today, -6 - offset * 7)
      : period === "Month"
        ? addStudyMonths(today.slice(0, 7) + "-01", -offset)
        : year + "-01-01";
  const until =
    period === "Week" ? addStudyDays(start, 7) : addStudyMonths(start, period === "Month" ? 1 : 12);
  const range = days.filter((d) => d.date >= start && d.date < until && d.date <= today);
  const totals = new Map<string, number>();
  const group = (date: string) => (period === "Year" ? date.slice(0, 7) + "-01" : date);
  for (const day of range) {
    const key = group(day.date);
    totals.set(key, (totals.get(key) ?? 0) + day.total);
  }
  const bars = [];
  for (
    let date = start;
    date < until;
    date = period === "Year" ? addStudyMonths(date, 1) : addStudyDays(date, 1)
  ) {
    bars.push({ date, total: totals.get(date) ?? 0 });
  }
  return { start, range, bars, group };
}

export function studySummary(days: ReviewDay[]) {
  let total = 0,
    ms = 0,
    introduced = 0,
    again = 0,
    graded = 0;
  const hours = Array<number>(24).fill(0);
  for (const day of days) {
    total += day.total;
    ms += Object.values(day.durations).reduce((a, b) => a + b, 0);
    introduced += day.counts.new;
    const r = day.ratings;
    graded += r.again + r.hard + r.good + r.easy;
    again += r.again;
    day.hours.forEach((n, i) => {
      hours[i] += n;
    });
  }
  const peak = Math.max(...hours);
  return {
    total,
    ms,
    introduced,
    again,
    graded,
    active: days.length,
    peakHour: peak && hours.indexOf(peak) === hours.lastIndexOf(peak) ? hours.indexOf(peak) : null,
  };
}
