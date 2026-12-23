import { formatReadingDuration } from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import {
  foldHistoryMonths,
  HISTORY_DAY,
  historyMidnight,
  timeLeftAtPace,
  type HistoryDay,
  type ReadingHistory,
} from "./reading-history";

/**
 * A chapter's name without its number: "CHAPTER II. The Pool of Tears" is
 * "The Pool of Tears". A title that is only its number stays.
 */
export function chapterName(title: string) {
  const name = title.replace(
    /^\s*(?:chapter|part|book)\s+(?:\d+|[ivxlcdm]+)\s*[.:–—-]?\s*/i,
    "",
  );
  return name || title;
}

const SMALL = "text-[12.5px] text-muted-foreground";
/** The rail's column, then the words, then the time. */
const ROW = "grid grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-2";
/** The rail between one row's dot and the next. */
const LINE = "absolute bottom-[-5px] left-[3px] w-px bg-border";

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function dateOf(day: number, now: number) {
  const ago = Math.round((historyMidnight(now) - day) / HISTORY_DAY);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return format(
    day,
    new Date(day).getFullYear() === new Date(now).getFullYear()
      ? "EEE d MMM"
      : "EEE d MMM yyyy",
  );
}

function chaptersOf(history: ReadingHistory, day: HistoryDay) {
  if (!day.visits.length) return plural(day.marks.length, "mark");
  const from = history.chapters[day.fromChapter];
  const to = history.chapters[day.toChapter];
  if (!from || !to) return "Reading";
  return from.index === to.index
    ? chapterName(to.title)
    : `${chapterName(from.title)} to ${chapterName(to.title)}`;
}

function pagesOf({ fromPage, toPage }: { fromPage: number; toPage: number }) {
  if (!fromPage) return null;
  return toPage > fromPage ? `pp. ${fromPage}–${toPage}` : `p. ${fromPage}`;
}

/** The marks made on a day, as their colours. */
function MarkDots({ day }: { day: HistoryDay }) {
  if (!day.marks.length) return null;
  return (
    <span
      role="img"
      aria-label={plural(day.marks.length, "mark")}
      className="ml-2 inline-flex items-center gap-[3px] align-middle"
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

function DayRow({
  history,
  day,
  newest,
}: {
  history: ReadingHistory;
  day: HistoryDay;
  newest: boolean;
}) {
  const pages = pagesOf(day);
  return (
    <li data-history-day="" className={cn(ROW, "relative pb-4")}>
      <span aria-hidden="true" className={cn(LINE, "top-[13px]")} />
      <span
        aria-hidden="true"
        className={cn(
          "relative mt-[6px] size-[7px] rounded-full",
          newest ? "bg-foreground" : "bg-foreground/35",
        )}
      />
      <span className="min-w-0">
        <span className="block text-[14px] leading-snug">
          {dateOf(day.day, history.now)}
        </span>
        <span className={cn(SMALL, "mt-0.5 block leading-snug")}>
          {chaptersOf(history, day)}
          {pages ? (
            <>
              , {day.wentBack && "back to "}
              <span className="whitespace-nowrap tabular-nums">{pages}</span>
            </>
          ) : (
            day.wentBack && ", went back"
          )}
          <MarkDots day={day} />
        </span>
      </span>
      <span className={cn(SMALL, "pt-px font-numeric tabular-nums")}>
        {formatReadingDuration(day.activeMs)}
      </span>
    </li>
  );
}

/** Days with no reading: the rail thins to dots and says how long. */
function PauseRow({ days }: { days: number }) {
  return (
    <li className={cn(ROW, "relative pb-4")}>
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
        {days} days away
      </span>
    </li>
  );
}

/**
 * A book's reading history as a timeline, in Reader tools → History. A
 * hairline runs down the left with a dot for each day read: its date, then
 * its chapters, its pages and the colours of its marks in small type, with
 * its time at the right. A pause of three days or more thins the line to
 * dots. A month read long ago is one line, a longer mark on the rail, and
 * a tap opens its days. Pages are left out while the book's pages are not
 * counted.
 */
export function BookHistory({ history }: { history: ReadingHistory }) {
  const entries = useMemo(
    () => foldHistoryMonths(history.days, history.now),
    [history.days, history.now],
  );
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  if (!history.days.length)
    return (
      <p className="px-5 pt-1 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-[13px] leading-relaxed text-pretty text-muted-foreground">
        <span className="text-foreground">No reading yet.</span> Each day you
        read this book will be listed here, with its chapters, its pages and its
        time.
      </p>
    );

  const left = timeLeftAtPace(history);
  const timedDays = history.days.filter((day) => day.activeMs > 0).length;
  const thisYear = new Date(history.now).getFullYear();
  const newest = history.days[0];
  // "Started today", but "Started Fri 13 Nov".
  const startedOn = dateOf(historyMidnight(history.startedAt), history.now);
  const started =
    startedOn === "Today" || startedOn === "Yesterday"
      ? startedOn.toLowerCase()
      : startedOn;
  const dayRows = (days: readonly HistoryDay[]) =>
    days.map((day) => {
      const older = history.days[history.days.indexOf(day) + 1];
      const pause = older
        ? Math.round((day.day - older.day) / HISTORY_DAY) - 1
        : 0;
      return (
        <Fragment key={day.day}>
          <DayRow history={history} day={day} newest={day === newest} />
          {pause >= 3 && <PauseRow days={pause} />}
        </Fragment>
      );
    });

  return (
    <div className="px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <p className="pt-1 text-[13px] leading-relaxed text-pretty text-muted-foreground">
        <span className="text-foreground">
          {formatReadingDuration(history.activeMs)}
        </span>{" "}
        {timedDays ? `over ${plural(timedDays, "day")}` : "recorded"}
        {left !== null &&
          left >= 60_000 &&
          `. About ${formatReadingDuration(left)} left`}
        .
      </p>
      <ol className="mt-4">
        {entries.map((entry) => {
          if (entry.kind === "day") return dayRows([entry.day]);
          const { month } = entry;
          const shown = open.has(month.month);
          const pages = pagesOf(month);
          return (
            <Fragment key={month.month}>
              <li data-history-month="" className="relative pb-4">
                <span
                  aria-hidden="true"
                  className={cn(LINE, shown ? "top-[5px]" : "top-[25px]")}
                />
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() =>
                    setOpen((months) => {
                      const next = new Set(months);
                      if (!next.delete(month.month)) next.add(month.month);
                      return next;
                    })
                  }
                  className={cn(
                    ROW,
                    "relative -my-2 w-full rounded-lg py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  )}
                >
                  {/* A run of days as one mark, until it is opened. */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-[6px] h-[17px] w-[7px] rounded-full bg-foreground/35 transition-opacity duration-150",
                      shown && "opacity-0",
                    )}
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-0.5 text-[14px] leading-snug">
                      {format(
                        month.month,
                        new Date(month.month).getFullYear() === thisYear
                          ? "MMMM"
                          : "MMMM yyyy",
                      )}
                      <ChevronRight
                        aria-hidden="true"
                        strokeWidth={1.75}
                        className={cn(
                          "size-3.5 text-muted-foreground transition-transform duration-150",
                          shown && "rotate-90",
                        )}
                      />
                    </span>
                    <span
                      className={cn(
                        SMALL,
                        "mt-0.5 block leading-snug tabular-nums",
                      )}
                    >
                      {plural(month.days.length, "day")}
                      {pages && `, ${pages}`}
                    </span>
                  </span>
                  <span
                    className={cn(SMALL, "pt-px font-numeric tabular-nums")}
                  >
                    {formatReadingDuration(month.activeMs)}
                  </span>
                </button>
              </li>
              {shown && dayRows(month.days)}
            </Fragment>
          );
        })}
        <li className={ROW}>
          <span
            aria-hidden="true"
            className="mt-[6px] size-[7px] rounded-full border border-foreground/40 bg-background"
          />
          <span className={SMALL}>Started {started}</span>
        </li>
      </ol>
    </div>
  );
}
