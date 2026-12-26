import {
  DEFAULT_READING_SESSION_RANGE,
  type ReadingSessionRange,
} from "@/lib/reading-session-stats";
import { differenceInCalendarMonths, subMonths } from "date-fns";

export type ReadingSessionScale = "week" | "month" | "year" | "all";

// Offset 0 is the rolling range, 1 the current calendar period. Compute
// only the two neighbours, even for a library spanning many years.
export function adjacentPeriods(
  range: ReadingSessionRange,
  now: Date,
  earliest: number | null,
): { earlier?: ReadingSessionRange; later?: ReadingSessionRange } {
  const first = new Date(earliest ?? now);
  const year = now.getFullYear();
  if (range.kind === "calendar-month" || (range.kind === "rolling" && range.days === 30)) {
    const offset =
      range.kind === "rolling" ? 0 : (year - range.year) * 12 + now.getMonth() - range.month + 1;
    const month = (index: number): ReadingSessionRange => {
      if (!index) return DEFAULT_READING_SESSION_RANGE;
      const date = subMonths(now, index - 1);
      return { kind: "calendar-month", year: date.getFullYear(), month: date.getMonth() };
    };
    return {
      earlier:
        offset < Math.max(12, differenceInCalendarMonths(now, first) + 1)
          ? month(offset + 1)
          : undefined,
      later: offset ? month(offset - 1) : undefined,
    };
  }
  if (range.kind === "calendar-year" || (range.kind === "rolling" && range.days === 365)) {
    const selected = range.kind === "rolling" ? year + 1 : range.year;
    return {
      earlier:
        selected > Math.min(year - 1, first.getFullYear())
          ? { kind: "calendar-year", year: selected - 1 }
          : undefined,
      later:
        selected > year
          ? undefined
          : selected === year
            ? { kind: "rolling", days: 365 }
            : { kind: "calendar-year", year: selected + 1 },
    };
  }
  return {};
}
