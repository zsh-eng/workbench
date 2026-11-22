import { formatReadingDuration } from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { chapterName } from "../BookHistory";
import {
  HISTORY_DAY,
  historyMidnight,
  timeLeftAtPace,
  type HistoryDay,
  type ReadingHistory,
} from "../reading-history";

/*
 * Three quieter histories, for Design ideas → Reading history. Each is the
 * Diary's facts in the interface's small type: no large dates, no display
 * headline. Rail is a timeline down a hairline. Ledger is a line a day,
 * and a tap opens one. Folded lists this week and folds the months before.
 */

const SMALL = "text-[12.5px] text-muted-foreground";

function dayName(day: number, now: number, long = true) {
  const ago = Math.round((historyMidnight(now) - day) / HISTORY_DAY);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return format(day, long ? "EEE d MMM" : "EEE d");
}

function chaptersOf(history: ReadingHistory, day: HistoryDay) {
  const from = history.chapters[day.fromChapter];
  const to = history.chapters[day.toChapter];
  if (!from || !to) return "Reading";
  return from.index === to.index
    ? chapterName(to.title)
    : `${chapterName(from.title)} to ${chapterName(to.title)}`;
}

function pagesOf(day: Pick<HistoryDay, "fromPage" | "toPage">) {
  if (!day.fromPage) return null;
  return day.toPage > day.fromPage
    ? `pp. ${day.fromPage}–${day.toPage}`
    : `p. ${day.fromPage}`;
}

/** The marks of a day as their colours, small. */
function MarkDots({ day }: { day: HistoryDay }) {
  if (!day.marks.length) return null;
  return (
    <span
      className="inline-flex items-center gap-[3px] align-middle"
      aria-label={`${day.marks.length} marks`}
    >
      {day.marks.map((mark) => (
        <span
          key={mark.id}
          className="size-[6px] rounded-full"
          style={{ background: `var(--${mark.color}-secondary)` }}
        />
      ))}
    </span>
  );
}

/** One quiet line where the Diary has a headline. */
function Summary({ history }: { history: ReadingHistory }) {
  const left = timeLeftAtPace(history);
  return (
    <p className="pt-1 text-[13px] leading-relaxed text-pretty text-muted-foreground">
      <span className="text-foreground">
        {formatReadingDuration(history.activeMs)}
      </span>{" "}
      over {history.days.length} days
      {left !== null && `. About ${formatReadingDuration(left)} left`}.
    </p>
  );
}

/** The pages a day read, as a hair of the whole book. */
function Hair({
  history,
  days,
  className,
}: {
  history: ReadingHistory;
  days: HistoryDay[];
  className?: string;
}) {
  const x = (page: number) => ((page - 1) / history.totalPages) * 100;
  return (
    <span
      aria-hidden="true"
      className={cn("relative block h-[3px]", className)}
    >
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-foreground/[0.12]" />
      {days.flatMap((day) =>
        day.visits.map((visit) => (
          <span
            key={visit.id}
            className="absolute inset-y-0 rounded-full bg-foreground/60"
            style={{
              left: `${x(visit.fromPage)}%`,
              width: `${Math.max(1.5, x(visit.toPage) - x(visit.fromPage))}%`,
            }}
          />
        )),
      )}
    </span>
  );
}

const WRAP = "px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]";

/**
 * Rail: a hairline down the left with a dot for each day read. A day is
 * its date, then where it read in small type. A pause thins the line to
 * dots and says how long.
 */
export function HistoryRail({ history }: { history: ReadingHistory }) {
  return (
    <div className={WRAP}>
      <Summary history={history} />
      <ol className="mt-4">
        {history.days.map((day, index) => {
          const older = history.days[index + 1];
          const pause = older
            ? Math.round((day.day - older.day) / HISTORY_DAY) - 1
            : 0;
          return (
            <Fragment key={day.day}>
              <li className="relative grid grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-2 pb-4">
                <span
                  aria-hidden="true"
                  className="absolute top-[13px] bottom-[-5px] left-[3px] w-px bg-border"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative mt-[6px] size-[7px] rounded-full ring-[3px] ring-background",
                    index === 0 ? "bg-foreground" : "bg-foreground/35",
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-[14px] leading-snug">
                    {dayName(day.day, history.now)}
                  </span>
                  <span className={cn(SMALL, "mt-0.5 block leading-snug")}>
                    {chaptersOf(history, day)}
                    {pagesOf(day) && (
                      <span className="tabular-nums">
                        , {day.wentBack && "back to "}
                        {pagesOf(day)}
                      </span>
                    )}
                    {day.marks.length > 0 && (
                      <span className="ml-2">
                        <MarkDots day={day} />
                      </span>
                    )}
                  </span>
                </span>
                <span className={cn(SMALL, "pt-px font-numeric tabular-nums")}>
                  {formatReadingDuration(day.activeMs)}
                </span>
              </li>
              {pause >= 3 && (
                <li className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 pb-4">
                  <span
                    aria-hidden="true"
                    className="absolute top-[-5px] bottom-[-5px] left-[3px] w-px bg-background"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute top-[-3px] bottom-[-5px] left-[3px] border-l border-dotted border-foreground/30"
                  />
                  <span />
                  <span className="text-[12px] text-muted-foreground/80">
                    {pause} days away
                  </span>
                </li>
              )}
            </Fragment>
          );
        })}
        <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
          <span
            aria-hidden="true"
            className="mt-[6px] size-[7px] rounded-full border border-foreground/40 bg-background"
          />
          <span className={SMALL}>
            Started {format(history.startedAt, "EEE d MMM")}
          </span>
        </li>
      </ol>
    </div>
  );
}

/**
 * Ledger: a line a day, its date, a hair of the book and its time, so a
 * month fits a screen. A tap opens the day's chapters, pages and marks.
 */
export function HistoryLedger({ history }: { history: ReadingHistory }) {
  const [open, setOpen] = useState<number | null>(history.days[0]?.day ?? null);
  let month = "";
  return (
    <div className={WRAP}>
      <Summary history={history} />
      <ol className="mt-3">
        {history.days.map((day) => {
          const label = format(day.day, "MMMM");
          const first = label !== month;
          month = label;
          const shown = open === day.day;
          return (
            <Fragment key={day.day}>
              {first && (
                <li className="pt-3 pb-1 text-[12px] text-muted-foreground">
                  {label}
                </li>
              )}
              <li className="border-t border-border/50">
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? null : day.day)}
                  className="grid w-full grid-cols-[3.25rem_minmax(0,1fr)_3.75rem] items-center gap-x-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <span className="text-[13px] tabular-nums">
                    {dayName(day.day, history.now, false)}
                  </span>
                  <Hair history={history} days={[day]} />
                  <span
                    className={cn(
                      SMALL,
                      "text-right font-numeric tabular-nums",
                    )}
                  >
                    {formatReadingDuration(day.activeMs)}
                  </span>
                </button>
                {shown && (
                  <p className={cn(SMALL, "pb-3 pl-[4rem] leading-relaxed")}>
                    <span className="text-foreground">
                      {chaptersOf(history, day)}
                    </span>
                    <br />
                    {day.wentBack && "Back to "}
                    {pagesOf(day)} <MarkDots day={day} />
                  </p>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      <p className={cn(SMALL, "border-t border-border/50 pt-3")}>
        Started {format(history.startedAt, "EEEE d MMMM")}
      </p>
    </div>
  );
}

/**
 * Folded: the last seven days a line each, and every month before as one
 * line that opens to its days. A long read stays a short list.
 */
export function HistoryFolded({ history }: { history: ReadingHistory }) {
  const weekAgo = historyMidnight(history.now) - 6 * HISTORY_DAY;
  const recent = history.days.filter((day) => day.day >= weekAgo);
  const months = new Map<string, HistoryDay[]>();
  for (const day of history.days) {
    if (day.day >= weekAgo) continue;
    const key = format(day.day, "MMMM");
    months.set(key, [...(months.get(key) ?? []), day]);
  }
  const [open, setOpen] = useState<string | null>(null);
  const line = (day: HistoryDay) => (
    <li
      key={day.day}
      className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2"
    >
      <span className="min-w-0">
        <span className="block truncate text-[14px]">
          {chaptersOf(history, day)}
        </span>
        <span className={cn(SMALL, "flex items-center gap-2")}>
          {dayName(day.day, history.now)}
          <span className="tabular-nums">{pagesOf(day)}</span>
          <MarkDots day={day} />
        </span>
      </span>
      <span className={cn(SMALL, "font-numeric tabular-nums")}>
        {formatReadingDuration(day.activeMs)}
      </span>
    </li>
  );
  return (
    <div className={WRAP}>
      <Summary history={history} />
      {recent.length > 0 && (
        <>
          <h3 className="mt-4 text-[12px] text-muted-foreground">
            The last seven days
          </h3>
          <ol>{recent.map(line)}</ol>
        </>
      )}
      <ol className="mt-3">
        {[...months].map(([month, days]) => {
          const shown = open === month;
          const time = days.reduce((sum, day) => sum + day.activeMs, 0);
          return (
            <li key={month} className="border-t border-border/50">
              <button
                type="button"
                aria-expanded={shown}
                onClick={() => setOpen(shown ? null : month)}
                className="grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-1.5 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <ChevronRight
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className={cn(
                    "size-3.5 text-muted-foreground transition-transform duration-150",
                    shown && "rotate-90",
                  )}
                />
                <span className="min-w-0">
                  <span className="text-[14px]">{month}</span>{" "}
                  <span className={SMALL}>
                    {days.length} {days.length === 1 ? "day" : "days"},{" "}
                    {pagesOf({
                      fromPage: Math.min(...days.map((day) => day.fromPage)),
                      toPage: Math.max(...days.map((day) => day.toPage)),
                    })}
                  </span>
                  <Hair history={history} days={days} className="mt-2" />
                </span>
                <span className={cn(SMALL, "font-numeric tabular-nums")}>
                  {formatReadingDuration(time)}
                </span>
              </button>
              {shown && (
                <ol className="pb-2 pl-[1.375rem]">{days.map(line)}</ol>
              )}
            </li>
          );
        })}
      </ol>
      <p className={cn(SMALL, "border-t border-border/50 pt-3")}>
        Started {format(history.startedAt, "EEEE d MMMM")}
      </p>
    </div>
  );
}
