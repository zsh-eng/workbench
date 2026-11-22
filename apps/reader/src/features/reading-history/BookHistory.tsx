import { Ribbon } from "@/components/appearance/Ribbon";
import { formatReadingDuration } from "@/lib/reading-session-stats";
import { format } from "date-fns";
import { Fragment } from "react";
import {
  HISTORY_DAY,
  timeLeftAtPace,
  type HistoryDay,
  type ReadingHistory,
} from "./reading-history";

function hoursAndMinutes(ms: number) {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "";
  const m = rest ? `${rest} ${rest === 1 ? "minute" : "minutes"}` : "";
  return [h, m].filter(Boolean).join(" ");
}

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

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The pages a day read, as a thin strip of the whole book. */
function Span({ day, history }: { day: HistoryDay; history: ReadingHistory }) {
  const x = (page: number) => ((page - 1) / history.totalPages) * 100;
  const visits = day.visits.filter((visit) => visit.fromPage > 0);
  if (!visits.length) return null;
  return (
    <span className="relative mt-2.5 block h-[3px] rounded-full bg-foreground/[0.07]">
      {visits.map((visit) => (
        <span
          key={visit.id}
          className="absolute inset-y-0 rounded-full bg-foreground/55"
          style={{
            left: `${x(visit.fromPage)}%`,
            width: `${Math.max(1, x(visit.toPage) - x(visit.fromPage))}%`,
          }}
        />
      ))}
    </span>
  );
}

function Marks({ day }: { day: HistoryDay }) {
  if (!day.marks.length) return null;
  const notes = day.marks.filter((mark) => mark.kind === "note").length;
  const highlights = day.marks.length - notes;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="flex -space-x-[3px]">
        {day.marks.map((mark) => (
          <span
            key={mark.id}
            className="size-[9px] rounded-full ring-[1.5px] ring-background"
            style={{ background: `var(--${mark.color}-secondary)` }}
          />
        ))}
      </span>
      {[
        highlights && plural(highlights, "highlight"),
        notes && plural(notes, "note"),
      ]
        .filter(Boolean)
        .join(", ")}
    </span>
  );
}

/** "Started reading on…", under the oldest day. */
function Beginning({ history }: { history: ReadingHistory }) {
  const before = Math.round(
    (historyDay(history.startedAt) - historyDay(history.addedAt)) / HISTORY_DAY,
  );
  return (
    <li className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 pt-5">
      <span className="relative h-5">
        <span className="absolute top-0 left-2 block h-[18px] w-[11px]">
          <Ribbon className="inset-0" />
        </span>
      </span>
      <span className="text-[13px] text-muted-foreground">
        <span className="block text-foreground">
          Started reading on {format(history.startedAt, "EEEE d MMMM")}
        </span>
        {before > 0
          ? `Added to your Library ${plural(before, "day")} before.`
          : before === 0 && "Added to your Library the same day."}
      </span>
    </li>
  );
}

function historyDay(time: number) {
  return new Date(time).setHours(0, 0, 0, 0);
}

/**
 * A book's reading history as a journal, in Reader tools → History. Each
 * day you read has an entry: its date set large, the chapters it covered,
 * its pages, its time, the marks you made, and a strip of the book with
 * those pages inked. Long pauses and going back are said in words. Pages
 * are left out while the book's pages are not counted.
 */
export function BookHistory({ history }: { history: ReadingHistory }) {
  const readDays = history.days.length;
  if (!readDays)
    return (
      <div className="px-5 pt-1 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <h2 className="font-serif text-[26px] leading-[1.12]">
          No reading yet
        </h2>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Each day you read this book will be listed here, with its chapters,
          its pages and its time.
        </p>
      </div>
    );
  const through = history.totalPages
    ? Math.round((history.currentPage / history.totalPages) * 100)
    : null;
  const left = timeLeftAtPace(history);
  const thisYear = new Date(history.now).getFullYear();
  let month = "";
  return (
    <div className="px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <header className="pt-1">
        <h2 className="font-serif text-[26px] leading-[1.12] text-balance">
          {hoursAndMinutes(history.activeMs) || "Under a minute"}, on{" "}
          {plural(readDays, "day")}
        </h2>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Since {format(history.startedAt, "EEEE d MMMM")}
          {through !== null && `, and ${through}% through the book`}.
          {left !== null &&
            left >= 60_000 &&
            ` About ${hoursAndMinutes(left)} left at your pace.`}
        </p>
      </header>

      <ol className="mt-3">
        {history.days.map((day, index) => {
          const label = format(
            day.day,
            new Date(day.day).getFullYear() === thisYear ? "MMMM" : "MMMM yyyy",
          );
          const showMonth = label !== month;
          month = label;
          const older = history.days[index + 1];
          const pause = older
            ? Math.round((day.day - older.day) / HISTORY_DAY) - 1
            : 0;
          const from = history.chapters[day.fromChapter];
          const to = history.chapters[day.toChapter];
          const today = historyDay(history.now) === day.day;
          return (
            <Fragment key={day.day}>
              {showMonth && (
                <li className="pt-6 pb-1">
                  <h3 className="font-serif text-[19px] leading-tight">
                    {label}
                  </h3>
                </li>
              )}
              <li
                data-history-day=""
                className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 border-b border-border/50 py-3.5"
              >
                <span className="pt-0.5">
                  <span className="block font-serif text-[30px] leading-none tabular-nums">
                    {format(day.day, "d")}
                  </span>
                  <span className="mt-1 block text-[11.5px] text-muted-foreground">
                    {today ? "Today" : format(day.day, "EEE")}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 font-serif text-[17px] leading-snug">
                      {!from || !to
                        ? "Reading"
                        : from.index === to.index
                          ? chapterName(to.title)
                          : `${chapterName(from.title)} to ${chapterName(to.title)}`}
                    </span>
                    <span className="shrink-0 font-numeric text-[12.5px] text-muted-foreground tabular-nums">
                      {formatReadingDuration(day.activeMs)}
                    </span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
                    {day.fromPage > 0 ? (
                      <span className="tabular-nums">
                        {day.wentBack
                          ? "Back to p. "
                          : day.toPage > day.fromPage
                            ? "pp. "
                            : "p. "}
                        {day.fromPage}
                        {day.toPage > day.fromPage && `–${day.toPage}`}
                      </span>
                    ) : (
                      day.wentBack && <span>Went back</span>
                    )}
                    <Marks day={day} />
                  </span>
                  {history.totalPages > 0 && (
                    <Span day={day} history={history} />
                  )}
                </span>
              </li>
              {pause >= 3 && (
                <li className="border-b border-border/50 py-2.5 text-center font-serif text-[14px] text-muted-foreground italic">
                  {pause} days away
                </li>
              )}
            </Fragment>
          );
        })}
        <Beginning history={history} />
      </ol>
    </div>
  );
}
