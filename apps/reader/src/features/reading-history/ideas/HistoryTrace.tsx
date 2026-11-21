import { Ribbon } from "@/components/appearance/Ribbon";
import { formatReadingDuration } from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { useState } from "react";
import {
  chapterAt,
  HISTORY_DAY,
  type HistoryDay,
  type ReadingHistorySample,
} from "./history-sample";

/** Row heights, so the trace and the labels beside it line up. */
const DAY_ROW = 30;
const GAP_ROW = 26;
const MONTH_ROW = 40;

type Row =
  | { kind: "month"; label: string; y: number }
  | { kind: "gap"; days: number; y: number }
  | { kind: "day"; day: HistoryDay; y: number };

function layout(history: ReadingHistorySample) {
  const rows: Row[] = [];
  let y = 0;
  let month = "";
  history.days.forEach((day, index) => {
    const label = format(day.day, "MMMM");
    if (label !== month) {
      month = label;
      rows.push({ kind: "month", label, y });
      y += MONTH_ROW;
    }
    rows.push({ kind: "day", day, y });
    y += DAY_ROW;
    const older = history.days[index + 1];
    const between = older
      ? Math.round((day.day - older.day) / HISTORY_DAY) - 1
      : 0;
    if (between >= 3) {
      rows.push({ kind: "gap", days: between, y });
      y += GAP_ROW;
    }
  });
  return { rows, height: y + DAY_ROW };
}

function dayName(day: number, now: number) {
  const days = Math.round((now - day) / HISTORY_DAY);
  if (days < 1) return "Today";
  return format(day, "EEE d");
}

/**
 * Trace: the book runs across the sheet, chapter by chapter, and each day
 * you read draws a stroke over the pages it covered, newest at the top.
 * Reading on climbs to the right; going back steps left. Marks sit on the
 * strokes in their colours. Tap a day for where it went.
 */
export function HistoryTrace({ history }: { history: ReadingHistorySample }) {
  const [selected, setSelected] = useState(history.days[0]);
  const { rows, height } = layout(history);
  const x = (page: number) => `${((page - 1) / history.totalPages) * 100}%`;
  const dayRows = rows.filter(
    (row): row is Extract<Row, { kind: "day" }> => row.kind === "day",
  );
  const from = chapterAt(history, selected.fromPage);
  const to = chapterAt(history, selected.toPage);
  const reached = Math.max(...history.days.map((day) => day.toPage));

  return (
    <div className="pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <header className="px-5 pt-1">
        <h2 className="font-serif text-[25px] leading-[1.1] text-balance">
          {history.visits.length} visits over{" "}
          {Math.round((history.now - history.startedAt) / HISTORY_DAY)} days
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {formatReadingDuration(history.activeMs)} since{" "}
          {format(history.startedAt, "EEEE d MMMM")}
        </p>
      </header>

      {/* The chosen day, in words. */}
      <div
        aria-live="polite"
        className="mx-4 mt-4 rounded-[14px] bg-foreground/[0.04] px-3.5 py-2.5"
      >
        <p className="flex items-baseline justify-between gap-3 text-[12.5px] text-muted-foreground">
          <span>{format(selected.day, "EEEE d MMMM")}</span>
          <span className="font-numeric tabular-nums">
            {formatReadingDuration(selected.activeMs)}
          </span>
        </p>
        <p className="mt-0.5 truncate font-serif text-[17px] leading-snug">
          {from.index === to.index ? to.title : `${from.title} to ${to.title}`}
        </p>
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
          {selected.wentBack ? "Back to page " : "Pages "}
          {selected.fromPage}–{selected.toPage}
          {selected.visits.length > 1
            ? `, in ${selected.visits.length} visits`
            : `, on your ${selected.visits[0].device}`}
          {selected.marks.length > 0 &&
            `, ${selected.marks.length} ${selected.marks.length === 1 ? "mark" : "marks"}`}
        </p>
      </div>

      {/* The book, a segment a chapter, inked as far as you have read. */}
      <div className="sticky top-0 z-10 mt-4 bg-background px-4 pt-1 pb-2">
        <div className="ml-[3.25rem] mr-[3.25rem]">
          <div className="flex h-[5px] gap-[2px]">
            {history.chapters.map((chapter) => {
              const pages = chapter.endPage - chapter.startPage + 1;
              const read = Math.min(
                1,
                Math.max(0, (reached - chapter.startPage + 1) / pages),
              );
              return (
                <span
                  key={chapter.index}
                  className="relative overflow-hidden rounded-[1px] bg-foreground/[0.1]"
                  style={{ flexGrow: pages, flexBasis: 0 }}
                >
                  <span
                    className="absolute inset-y-0 left-0 bg-foreground/60"
                    style={{ width: `${read * 100}%` }}
                  />
                </span>
              );
            })}
          </div>
          <div className="relative mt-1.5 h-3 text-[10px] text-muted-foreground tabular-nums">
            {history.chapters.map((chapter) => (
              <span
                key={chapter.index}
                className="absolute"
                style={{ left: x(chapter.startPage) }}
              >
                {chapter.index + 1}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="relative mx-4" style={{ height }}>
        {/* Labels: months, days and their time, the quiet stretches. */}
        {rows.map((row) =>
          row.kind === "month" ? (
            <p
              key={`month-${row.label}`}
              className="absolute left-0 font-serif text-[15px]"
              style={{ top: row.y + 14 }}
            >
              {row.label}
            </p>
          ) : row.kind === "gap" ? (
            <p
              key={`gap-${row.y}`}
              className="absolute left-0 w-[3rem] text-[11px] text-muted-foreground italic"
              style={{ top: row.y + 5 }}
            >
              {row.days} days
            </p>
          ) : (
            <button
              key={row.day.day}
              type="button"
              aria-pressed={selected === row.day}
              aria-label={`${format(row.day.day, "EEEE d MMMM")}: pages ${row.day.fromPage} to ${row.day.toPage}, ${formatReadingDuration(row.day.activeMs)}`}
              onClick={() => setSelected(row.day)}
              className={cn(
                "absolute inset-x-0 flex items-center justify-between rounded-lg px-0 text-[12px] tabular-nums outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                selected === row.day
                  ? "bg-foreground/[0.045] text-foreground"
                  : "text-muted-foreground",
              )}
              style={{ top: row.y, height: DAY_ROW }}
            >
              <span className="w-[3rem] pl-1 text-left">
                {dayName(row.day.day, history.now)}
              </span>
              <span className="w-[3rem] pr-1 text-right font-numeric">
                {formatReadingDuration(row.day.activeMs)}
              </span>
            </button>
          ),
        )}

        {/* The trace, between the labels. */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-[3.25rem] right-[3.25rem] h-full w-[calc(100%-6.5rem)] overflow-visible text-foreground"
        >
          {history.chapters.map((chapter) => (
            <line
              key={chapter.index}
              x1={x(chapter.startPage)}
              x2={x(chapter.startPage)}
              y1={0}
              y2={height}
              className="stroke-foreground/[0.06]"
              strokeWidth={1}
            />
          ))}
          {dayRows.map((row, index) => {
            const older = dayRows[index + 1];
            const mid = row.y + DAY_ROW / 2;
            return (
              <g key={row.day.day}>
                {/* From where the day before stopped to where this began. */}
                {older && (
                  <line
                    x1={x(older.day.toPage)}
                    y1={older.y + DAY_ROW / 2}
                    x2={x(row.day.visits[0].fromPage)}
                    y2={mid}
                    className="stroke-foreground/30"
                    strokeWidth={1}
                    strokeDasharray="1.5 3"
                    strokeLinecap="round"
                  />
                )}
                {row.day.visits.map((visit) => (
                  <line
                    key={visit.id}
                    x1={x(visit.fromPage)}
                    x2={x(visit.toPage)}
                    y1={mid}
                    y2={mid}
                    // Solid, so two visits that meet do not darken.
                    style={{
                      stroke:
                        selected === row.day
                          ? "var(--foreground)"
                          : "color-mix(in srgb, var(--foreground) 68%, var(--background))",
                    }}
                    strokeWidth={5}
                    strokeLinecap="round"
                  />
                ))}
                {row.day.marks.map((mark) => (
                  <circle
                    key={mark.id}
                    cx={x(mark.page)}
                    cy={mid - 7}
                    r={mark.kind === "note" ? 3 : 2.75}
                    style={{
                      fill:
                        mark.kind === "note"
                          ? "var(--background)"
                          : `var(--${mark.color}-secondary)`,
                      stroke: `var(--${mark.color}-secondary)`,
                      strokeWidth: mark.kind === "note" ? 1.75 : 0,
                    }}
                  />
                ))}
              </g>
            );
          })}
          {/* Where it began. */}
          <circle
            cx={x(history.visits[0].fromPage)}
            cy={height - DAY_ROW / 2}
            r={3}
            className="fill-foreground/70"
          />
        </svg>
        <p
          className="absolute left-[3.25rem] text-[11.5px] text-muted-foreground"
          style={{ top: height - DAY_ROW / 2 + 8 }}
        >
          Started {format(history.startedAt, "d MMMM")}
        </p>

        {/* You are here, at the end of today's stroke. */}
        {dayRows[0] && (
          <span
            className="absolute right-[3.25rem] left-[3.25rem]"
            style={{ top: dayRows[0].y + DAY_ROW / 2 - 13 }}
          >
            <span
              className="absolute block h-[13px] w-[8px] -translate-x-1/2"
              style={{ left: x(history.currentPage) }}
            >
              <Ribbon className="inset-0 shadow-sm" />
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
