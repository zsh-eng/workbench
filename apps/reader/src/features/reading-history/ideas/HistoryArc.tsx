import { Hairline } from "@/features/library/LibraryBooks";
import { formatReadingDuration } from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import {
  HISTORY_DAY,
  timeByChapter,
  type ReadingHistorySample,
} from "./history-sample";

const CHART_HEIGHT = 168;

/** The minutes left at the pace of the visits so far. */
function timeLeft(history: ReadingHistorySample) {
  const pages = history.visits.reduce(
    (sum, visit) => sum + Math.max(0, visit.toPage - visit.fromPage),
    0,
  );
  const perPage = history.activeMs / Math.max(1, pages);
  return (history.totalPages - history.currentPage) * perPage;
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse gap-1.5">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="font-serif text-[28px] leading-none tracking-[-0.01em] tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/**
 * How far through the book you were on each day: a line that climbs while
 * you read and rests while you don't. Chapters are bands behind it, marks
 * dots on it, and going back dips it.
 */
function ProgressLine({ history }: { history: ReadingHistorySample }) {
  const start = history.startedAt - HISTORY_DAY / 2;
  const span = history.now - start;
  const x = (time: number) => `${((time - start) / span) * 100}%`;
  const y = (page: number) =>
    CHART_HEIGHT - (page / history.totalPages) * CHART_HEIGHT;
  // Corners of the line: flat until a visit, then up (or down) to its end.
  const points: { time: number; page: number }[] = [];
  let page = history.visits[0].fromPage;
  points.push({ time: start, page });
  for (const visit of history.visits) {
    points.push({ time: visit.startedAt, page });
    if (visit.fromPage !== page)
      points.push({ time: visit.startedAt, page: visit.fromPage });
    page = visit.toPage;
    points.push({ time: visit.startedAt + visit.activeMs, page });
  }
  points.push({ time: history.now, page });
  const firstOfMonth = new Date(history.now);
  firstOfMonth.setDate(1);
  firstOfMonth.setHours(0, 0, 0, 0);

  return (
    <figure className="mt-7">
      <div className="relative" style={{ height: CHART_HEIGHT }}>
        <svg
          aria-label={`From page ${history.visits[0].fromPage} to page ${history.currentPage} of ${history.totalPages}`}
          role="img"
          className="absolute inset-0 h-full w-[calc(100%-1.5rem)] overflow-visible"
        >
          {history.chapters.map((chapter) => (
            <rect
              key={chapter.index}
              x={0}
              width="100%"
              y={y(chapter.endPage + 1)}
              height={y(chapter.startPage) - y(chapter.endPage + 1)}
              className={
                chapter.index % 2
                  ? "fill-foreground/[0.035]"
                  : "fill-transparent"
              }
            />
          ))}
          <line
            x1={x(firstOfMonth.getTime())}
            x2={x(firstOfMonth.getTime())}
            y1={0}
            y2={CHART_HEIGHT}
            className="stroke-foreground/15"
            strokeDasharray="2 3"
          />
          {points.slice(1).map((point, index) => {
            const previous = points[index];
            return (
              <line
                key={index}
                x1={x(previous.time)}
                y1={y(previous.page)}
                x2={x(point.time)}
                y2={y(point.page)}
                className={
                  point.page === previous.page
                    ? "stroke-foreground/45"
                    : "stroke-foreground"
                }
                strokeWidth={point.page === previous.page ? 1.25 : 2}
                strokeLinecap="round"
              />
            );
          })}
          {history.marks.map((mark) => (
            <circle
              key={mark.id}
              cx={x(mark.at)}
              cy={y(mark.page)}
              r={3.25}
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
          <circle
            cx="100%"
            cy={y(history.currentPage)}
            r={4}
            className="fill-[#b23a2b]"
          />
        </svg>
        {/* Chapter numbers down the right edge. */}
        {history.chapters
          .filter((chapter) => chapter.index % 2 === 0)
          .map((chapter) => (
            <span
              key={chapter.index}
              className="absolute right-0 w-4 text-right text-[10px] leading-none text-muted-foreground tabular-nums"
              style={{
                top: (y(chapter.startPage) + y(chapter.endPage + 1)) / 2 - 5,
              }}
            >
              {chapter.index + 1}
            </span>
          ))}
      </div>
      <figcaption className="relative mt-2 flex h-4 justify-between pr-6 text-[11px] text-muted-foreground">
        <span>{format(history.startedAt, "d MMM")}</span>
        <span
          className="absolute -translate-x-1/2"
          style={{ left: x(firstOfMonth.getTime()) }}
        >
          {format(firstOfMonth, "d MMM")}
        </span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}

/**
 * The weeks since you began as a calendar, a week a row: each day you read
 * filled, darker for longer.
 */
function Days({ history }: { history: ReadingHistorySample }) {
  const byDay = new Map(history.days.map((day) => [day.day, day.activeMs]));
  const most = Math.max(...byDay.values());
  const first = new Date(history.startedAt);
  first.setHours(0, 0, 0, 0);
  const monday = new Date(first);
  monday.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const cells: { day: number; ms: number; inRange: boolean }[] = [];
  for (
    const date = new Date(monday);
    date.getTime() <= history.now || cells.length % 7;
    date.setDate(date.getDate() + 1)
  ) {
    const key = date.getTime();
    cells.push({
      day: key,
      ms: byDay.get(key) ?? 0,
      inRange: key >= first.getTime() && key <= history.now,
    });
  }
  return (
    <section className="mt-9" aria-label="Days you read">
      <h3 className="font-serif text-[19px] leading-tight">Days</h3>
      <div className="mt-3 grid grid-cols-7 gap-1.5 text-center text-[11px] text-muted-foreground">
        {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
          <span key={index}>{day}</span>
        ))}
      </div>
      <ol className="mt-1.5 grid grid-cols-7 gap-1.5">
        {cells.map((cell) => {
          const date = new Date(cell.day);
          const share = cell.ms / most;
          return (
            <li
              key={cell.day}
              title={
                cell.ms
                  ? `${format(cell.day, "EEEE d MMMM")}: ${formatReadingDuration(cell.ms)}`
                  : undefined
              }
              className={cn(
                "flex aspect-square items-start rounded-[9px] p-1.5 text-[11px] leading-none tabular-nums",
                !cell.inRange && "invisible",
                cell.ms === 0 && "bg-foreground/[0.04] text-muted-foreground",
                share > 0.45 ? "text-background" : "text-foreground",
              )}
              style={
                cell.ms
                  ? {
                      background: `color-mix(in srgb, var(--foreground) ${Math.round(18 + share * 70)}%, var(--background))`,
                    }
                  : undefined
              }
            >
              {date.getDate() === 1
                ? format(cell.day, "d MMM")
                : date.getDate()}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Arc: the history as a few numbers and pictures, as Sessions shows all
 * your reading. How long and how often; a line of how far through the book
 * you were each day; the days you read; and the chapters your time went to.
 */
export function HistoryArc({ history }: { history: ReadingHistorySample }) {
  const chapters = timeByChapter(history).filter((entry) => entry.activeMs);
  const most = Math.max(...chapters.map((entry) => entry.activeMs));
  return (
    <div className="px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 pt-2">
        <Total
          label="Reading time"
          value={formatReadingDuration(history.activeMs)}
        />
        <Total label="Days read" value={String(history.days.length)} />
        <Total
          label="Through the book"
          value={`${Math.round((history.currentPage / history.totalPages) * 100)}%`}
        />
        <Total
          label="Left, at your pace"
          value={formatReadingDuration(timeLeft(history))}
        />
      </dl>

      <ProgressLine history={history} />
      <Days history={history} />

      <section className="mt-9" aria-labelledby="history-chapters">
        <h3
          id="history-chapters"
          className="font-serif text-[19px] leading-tight"
        >
          Where the time went
        </h3>
        <ol className="mt-2">
          {chapters.map(({ chapter, activeMs }) => (
            <li key={chapter.index} className="py-2.5">
              <span className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 truncate text-[14px]">
                  <span className="mr-2 text-muted-foreground tabular-nums">
                    {chapter.index + 1}
                  </span>
                  {chapter.title}
                </span>
                <span className="shrink-0 font-numeric text-[12px] text-muted-foreground tabular-nums">
                  {formatReadingDuration(activeMs)}
                </span>
              </span>
              <Hairline value={activeMs / most} className="mt-2" />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
