import { Ribbon } from "@/components/appearance/Ribbon";
import { formatReadingDuration } from "@/lib/reading-session-stats";
import { format } from "date-fns";
import { Fragment } from "react";
import {
  chapterAt,
  HISTORY_DAY,
  type HistoryDay,
  type ReadingHistorySample,
} from "./history-sample";

function hoursAndMinutes(ms: number) {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "";
  const m = rest ? `${rest} ${rest === 1 ? "minute" : "minutes"}` : "";
  return [h, m].filter(Boolean).join(" ");
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The pages a day read, as a thin strip of the whole book. */
function Span({
  day,
  history,
}: {
  day: HistoryDay;
  history: ReadingHistorySample;
}) {
  const x = (page: number) => ((page - 1) / history.totalPages) * 100;
  return (
    <span className="relative mt-2.5 block h-[3px] rounded-full bg-foreground/[0.07]">
      {day.visits.map((visit) => (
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

/**
 * Diary: the history as a reading journal. Each day you read has an entry:
 * its date set large, the chapters it covered, its pages, its time, the
 * marks you made, and a strip of the book with those pages inked. Long
 * pauses and going back are said in words.
 */
export function HistoryDiary({ history }: { history: ReadingHistorySample }) {
  const readDays = history.days.length;
  const through = Math.round((history.currentPage / history.totalPages) * 100);
  let month = "";
  return (
    <div className="px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <header className="pt-1">
        <h2 className="font-serif text-[26px] leading-[1.12] text-balance">
          {hoursAndMinutes(history.activeMs)}, on {readDays} days
        </h2>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Since {format(history.startedAt, "EEEE d MMMM")}, and {through}%
          through the book.
        </p>
      </header>

      <ol className="mt-3">
        {history.days.map((day, index) => {
          const label = format(day.day, "MMMM");
          const showMonth = label !== month;
          month = label;
          const older = history.days[index + 1];
          const pause = older
            ? Math.round((day.day - older.day) / HISTORY_DAY) - 1
            : 0;
          const from = chapterAt(history, day.fromPage);
          const to = chapterAt(history, day.toPage);
          const today = Math.round((history.now - day.day) / HISTORY_DAY) < 1;
          return (
            <Fragment key={day.day}>
              {showMonth && (
                <li className="pt-6 pb-1">
                  <h3 className="font-serif text-[19px] leading-tight">
                    {label}
                  </h3>
                </li>
              )}
              <li className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 border-b border-border/50 py-3.5 last:border-b-0">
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
                      {from.index === to.index
                        ? to.title
                        : `${from.title} to ${to.title}`}
                    </span>
                    <span className="shrink-0 font-numeric text-[12.5px] text-muted-foreground tabular-nums">
                      {formatReadingDuration(day.activeMs)}
                    </span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
                    <span className="tabular-nums">
                      {day.wentBack ? "Back to p. " : "pp. "}
                      {day.fromPage}–{day.toPage}
                    </span>
                    <Marks day={day} />
                  </span>
                  <Span day={day} history={history} />
                </span>
              </li>
              {pause >= 3 && (
                <li className="py-2.5 text-center font-serif text-[14px] text-muted-foreground italic">
                  {pause} days away
                </li>
              )}
            </Fragment>
          );
        })}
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
            Added to your Library{" "}
            {plural(
              Math.round((history.startedAt - history.addedAt) / HISTORY_DAY),
              "day",
            )}{" "}
            before.
          </span>
        </li>
      </ol>
    </div>
  );
}
