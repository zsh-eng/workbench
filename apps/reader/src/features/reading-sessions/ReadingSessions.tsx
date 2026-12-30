import { readerPath } from "@/lib/book-url";
import { useViewParams } from "@/hooks/use-view-params";
import { Miniature } from "@/components/Miniature";
import { Icons } from "../journal/Parts";
import { journalStatsInput, type JournalStatsProps } from "./history";
import type { ReadingSessionsOverview } from "@/lib/reading-session-stats";
import { APP_PAGE_FRAME } from "@/components/app-header-styles";
import { PrinterMark } from "@/components/PrinterMark";
import { Button } from "@/components/ui/button";
import { BookCover, Hairline } from "@/features/library/LibraryBooks";
import type { Book } from "@/lib/db";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import {
  bookReadingVisits,
  buildReadingSessionsOverview,
  DEFAULT_READING_SESSION_RANGE,
  formatReadingDuration,
  type RecentReadingSession,
  type ReadingSessionRange,
  type ReadingTimeBucket,
} from "@/lib/reading-session-stats";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  adjacentPeriods,
  periodFromParam,
  periodParam,
  type ReadingSessionScale,
} from "./session-ranges";
import { useSessionsSource } from "./sample-sessions";
import { placeLongestDayNote, type NoteLayout } from "./longest-day-note";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";

/**
 * The Sessions page, in the Library's frame and type: the period as text,
 * the totals set large, a quiet chart, then the books and the latest
 * visits. No cards; hairlines and type carry the structure.
 */

const SCALES: { value: ReadingSessionScale; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All" },
];

const INITIAL_RANGES: Record<ReadingSessionScale, ReadingSessionRange> = {
  week: { kind: "rolling", days: 7 },
  month: DEFAULT_READING_SESSION_RANGE,
  year: { kind: "rolling", days: 365 },
  all: { kind: "all" },
};

function rangeLabel(range: ReadingSessionRange): string {
  if (range.kind === "rolling") return `Last ${range.days} days`;
  if (range.kind === "calendar-month")
    return format(new Date(range.year, range.month, 1), "MMMM yyyy");
  if (range.kind === "calendar-year") return String(range.year);
  return "All time";
}

function dayLabel(timestamp: number, now: number): string {
  const startOfDay = (value: number) => {
    const date = new Date(value);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return format(timestamp, "EEEE");
  return format(
    timestamp,
    new Date(timestamp).getFullYear() === new Date(now).getFullYear() ? "d MMMM" : "d MMMM yyyy",
  );
}

function TimeSources({ overview }: { overview: ReadingSessionsOverview }) {
  if (!overview.imported.length && !overview.goodreadsCount && !overview.sessionCount) return null;
  const estimate = overview.imported.some((t) => t.period.length < 10);
  return (
    <details className="text-[13px] text-muted-foreground">
      <summary className="w-fit cursor-pointer">
        {estimate ? "Time estimates" : "Sources"}
        {overview.goodreadsCount > 0 && " · " + overview.goodreadsCount + " finished on Goodreads"}
      </summary>
      <div className="mt-3 max-w-md space-y-2">
        {(["Reader", "Libby", "Kindle"] as const).map((source) => {
          const ms =
            source === "Reader"
              ? overview.sessionCount * overview.averageSessionMs
              : overview.imported.reduce((sum, t) => (t.source === source ? sum + t.ms : sum), 0);
          return (
            ms > 0 && (
              <div key={source} className="flex items-center gap-2">
                <Icons list={[source]} />
                {source}
                <span className="ml-auto tabular-nums">{formatReadingDuration(ms)}</span>
              </div>
            )
          );
        })}
        {overview.goodreadsCount > 0 && (
          <p>Each title counts once per period. Undated reads appear only in All time.</p>
        )}
        {estimate && (
          <p>
            We count a Libby or Kindle book total in a month or year only when all its reading dates
            fall there. Other totals appear in All time.
          </p>
        )}
      </div>
    </details>
  );
}

export function ReadingSessions(props: JournalStatsProps) {
  const navigate = useNavigate();
  const { records, works, source, filtered } = props;
  const input = useMemo(
    () => journalStatsInput({ records, works, source, filtered }),
    [records, works, source, filtered],
  );
  const query = useSessionsSource(input.native);
  const history = query.sample ? undefined : input.history;
  const [openedAt] = useState(Date.now);
  const now = useMemo(
    () => new Date(Math.max(openedAt, records.readAt)),
    [openedAt, records.readAt],
  );
  const { params, update } = useViewParams();
  const range = useMemo(() => periodFromParam(params.get("period"), now), [params, now]);
  const scale: ReadingSessionScale =
    range.kind === "all"
      ? "all"
      : range.kind === "calendar-month"
        ? "month"
        : range.kind === "calendar-year"
          ? "year"
          : range.days === 365
            ? "year"
            : range.days === 7
              ? "week"
              : "month";
  const books = query.data?.books;
  const overview = useMemo(
    () =>
      buildReadingSessionsOverview({
        sessions: query.data?.sessions ?? [],
        finishes: query.data?.finishes ?? [],
        history,
        books: query.data?.books ?? [],
        range,
        now: now.getTime(),
      }),
    [now, range, query.data, history],
  );
  const annotations = useMemo(() => {
    if (source !== "Play Books" && source !== "Readest") return null;
    const marks = works.flatMap((b) =>
      b.marks.filter(
        (m) => m.source === source && m.date >= overview.firstDay && m.date <= overview.lastDay,
      ),
    );
    return {
      highlights: marks.filter((m) => m.kind === "highlight").length,
      notes: marks.filter((m) => m.note).length,
      bookmarks: marks.filter((m) => m.kind === "bookmark").length,
    };
  }, [works, source, overview.firstDay, overview.lastDay]);
  const recorded =
    overview.firstRecordedAt !== null ||
    !!history?.times.length ||
    !!history?.undatedFinishes.size ||
    !!history?.recalledFinishes.size;
  const selection = params.get("day");
  const selectDay = (day?: string) => update({ day });
  const activeDay = overview.timeBuckets.find((b) => b.activeMs > 0 && b.key === selection);
  // Recent is capped at fourteen visits. Resolve tapped days from all visits.
  const dayVisits = useMemo(
    () =>
      activeDay
        ? bookReadingVisits(query.data?.sessions ?? [], now.getTime())
            .filter((visit) => format(visit.startedAt, "yyyy-MM-dd") === activeDay.key)
            .sort((a, b) => a.startedAt - b.startedAt)
        : [],
    [activeDay, now, query.data],
  );

  const { earlier, later } = adjacentPeriods(range, now, overview.firstRecordedAt);
  const step = (next?: ReadingSessionRange) => {
    if (next) update({ period: periodParam(next), day: null });
  };

  const booksById = useMemo(() => new Map((books ?? []).map((book) => [book.id, book])), [books]);
  const untimed = !overview.totalActiveMs && !!(overview.finishedBookCount || overview.activeDays);
  const historical = !overview.sessionCount && (untimed || overview.imported.length > 0);
  const originsById = useMemo(() => {
    const origins = new Map<string, Set<"Libby" | "Kindle">>();
    for (const t of overview.imported) {
      let list = origins.get(t.bookId);
      if (!list) origins.set(t.bookId, (list = new Set()));
      list.add(t.source);
    }
    return origins;
  }, [overview.imported]);

  const visits = useMemo(() => {
    const days: { label: string; visits: RecentReadingSession[] }[] = [];
    for (const session of overview.recentSessions) {
      const label = dayLabel(session.startedAt, now.getTime());
      const day = days.at(-1);
      if (day?.label === label) day.visits.push(session);
      else days.push({ label, visits: [session] });
    }
    return days;
  }, [now, overview.recentSessions]);
  const maxBookMs = overview.bookSummaries[0]?.activeMs ?? 0;
  const openBook = (book: Book) => {
    enterReadingFullscreen();
    beginReaderTrace({
      bookId: book.id,
      bookTitle: book.title,
      source: "library",
    });
    void navigate(readerPath(book.id, book.title));
  };

  if (source === "NLB") {
    const loans = works.flatMap((b) => b.nlb ?? []);
    return (
      <div className={cn(APP_PAGE_FRAME, "pb-24")}>
        <dl className="mt-8 grid grid-cols-3 gap-4">
          <Total label="Print loans" value={String(loans.length)} />
          <Total label="Titles" value={String(works.length)} />
          <Total label="Known returns" value={String(loans.filter((l) => l.returned).length)} />
        </dl>
        <p className="mt-6 text-sm text-muted-foreground">
          Loans don’t count as reading days or finishes.
        </p>
      </div>
    );
  }
  return (
    <div className={cn(APP_PAGE_FRAME, "pb-24")}>
      {query.error && !query.data && (
        <p className="py-24 text-center text-[14px] text-muted-foreground md:py-32">
          Reading history couldn't be loaded on this device.
        </p>
      )}

      {query.data && !recorded && (
        <div className="py-24 text-center md:py-32">
          <Miniature subject="sessions" className="mx-auto mb-4 size-28">
            <PrinterMark mark="time" selected className="mx-auto mb-5 w-14" />
          </Miniature>
          <p className="font-serif text-[26px] leading-tight md:text-[34px]">
            {filtered || source ? "No activity matches this filter" : "No reading yet in Reader"}
          </p>
          <Button className="mt-6" render={<Link to="/" />}>
            Open the Library
          </Button>
        </div>
      )}

      {query.data && recorded && (
        <>
          <div className="mt-5 flex items-center justify-between gap-2 max-[371px]:flex-col max-[371px]:items-start md:mt-8">
            <div role="group" aria-label="Period" className="flex items-center gap-3 md:gap-4">
              {SCALES.map((option) => {
                const active = option.value === scale;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (!active) step(INITIAL_RANGES[option.value]);
                    }}
                    className={cn(
                      "shrink-0 rounded-sm py-2 text-[13px] whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div className="flex h-8 w-[11.5rem] shrink-0 items-center justify-center gap-1 md:w-[13rem]">
              {(earlier || later) && (
                <button
                  type="button"
                  aria-label="Earlier"
                  disabled={!earlier}
                  onClick={() => step(earlier)}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronLeft className="size-4" strokeWidth={1.7} />
                </button>
              )}
              <span
                aria-live="polite"
                className="min-w-0 flex-1 text-center text-[13px] text-foreground tabular-nums"
              >
                {rangeLabel(range)}
              </span>
              {(earlier || later) && (
                <button
                  type="button"
                  aria-label="Later"
                  disabled={!later}
                  onClick={() => step(later)}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronRight className="size-4" strokeWidth={1.7} />
                </button>
              )}
            </div>
          </div>

          <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-7 md:mt-12 md:grid-cols-4">
            {annotations ? (
              <>
                <Total label="Days with marks" value={String(overview.activeDays)} />
                <Total label="Highlights" value={String(annotations.highlights)} />
                <Total label="Notes" value={String(annotations.notes)} />
                <Total label="Bookmarks" value={String(annotations.bookmarks)} />
              </>
            ) : (
              <>
                <Total
                  label="Reading time"
                  value={untimed ? "—" : formatReadingDuration(overview.totalActiveMs)}
                />
                <Total
                  label={
                    overview.imported.length || overview.hasImportedDays
                      ? "Days with activity"
                      : overview.activeDays === 1
                        ? "Day read"
                        : "Days read"
                  }
                  value={untimed && !overview.activeDays ? "—" : String(overview.activeDays)}
                />
                <Total
                  label={
                    historical
                      ? "Books with time"
                      : overview.imported.length
                        ? "Typical Reader visit"
                        : "Typical visit"
                  }
                  value={
                    historical
                      ? String(overview.bookSummaries.length)
                      : formatReadingDuration(overview.averageSessionMs)
                  }
                />
                <Total
                  label={overview.finishedBookCount === 1 ? "Book finished" : "Books finished"}
                  value={String(overview.finishedBookCount)}
                />
              </>
            )}
          </dl>

          <div className="mt-5 min-h-5 flex flex-wrap items-center gap-x-4 gap-y-1">
            {overview.rereadCount > 0 && (
              <span className="text-[13px] text-muted-foreground">
                {overview.rereadCount} {overview.rereadCount === 1 ? "reread" : "rereads"}
              </span>
            )}
            <TimeSources overview={overview} />
          </div>
          {/* A week's and a month's bars are days (getBucketDefinitions
                in lib/reading-session-stats.ts). */}
          {!annotations && !untimed && (
            <TimeChart
              key={periodParam(range)}
              selectedDay={activeDay?.key}
              onDay={(key) => selectDay(key === selection ? undefined : key)}
              buckets={overview.timeBuckets}
              days={scale === "week" || scale === "month"}
            />
          )}

          <div className="mt-3 min-h-4 text-xs text-muted-foreground">
            {overview.unchartedMs > 0 && (
              <p>
                {overview.timeBuckets[0]?.key.length === 4
                  ? "Year"
                  : overview.timeBuckets[0]?.key.length === 7
                    ? "Month"
                    : "Day"}{" "}
                unknown for {formatReadingDuration(overview.unchartedMs)} of this total.
              </p>
            )}
          </div>
          {activeDay && (
            <section
              aria-label="Visits on selected day"
              className="mt-6 max-w-lg border-y border-border py-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-xl">
                  {format(new Date(activeDay.key + "T12:00"), "EEEE, d MMMM")}
                </h2>
                <button
                  type="button"
                  className="min-h-10 px-1 text-sm text-muted-foreground"
                  onClick={() => selectDay(undefined)}
                >
                  Close
                </button>
              </div>
              <ol>
                {overview.imported
                  .filter((t) => t.period === activeDay.key)
                  .map((t) => (
                    <li className="flex gap-3 py-2 text-sm" key={t.bookId}>
                      <span>Kindle</span>
                      <span className="flex-1">{input.byId.get(t.bookId)?.title}</span>
                      {formatReadingDuration(t.ms)}
                    </li>
                  ))}
                {dayVisits.map((v) => (
                  <li key={v.id} className="flex items-baseline gap-3 py-2 text-sm">
                    <time className="shrink-0 text-xs text-muted-foreground">
                      {format(v.startedAt, "p")}
                    </time>
                    <span className="min-w-0 flex-1">
                      {booksById.get(v.bookId)?.title ?? "Unavailable book"}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatReadingDuration(v.activeMs)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-12 md:mt-9 md:grid-cols-[minmax(0,1fr)_min(37%,22rem)] lg:gap-x-16">
            {overview.totalActiveMs === 0 ? (
              <p className="text-[14px] text-muted-foreground">
                {annotations
                  ? source + " marks have no recorded reading time."
                  : "No reading time recorded in this period."}
              </p>
            ) : (
              <section aria-labelledby="sessions-books">
                <h2 id="sessions-books" className="font-serif text-[19px] leading-tight">
                  Time by book
                </h2>
                <ol className="mt-4">
                  {overview.bookSummaries.map((summary) => {
                    const book = booksById.get(summary.bookId);
                    const work = query.sample ? undefined : input.byId.get(summary.bookId);
                    return (
                      <BookTime
                        key={summary.bookId}
                        book={book}
                        title={book?.title ?? work?.title ?? summary.title}
                        author={book?.author ?? work?.author ?? summary.author}
                        origins={[...(originsById.get(summary.bookId) ?? [])]}
                        activeMs={summary.activeMs}
                        share={maxBookMs ? summary.activeMs / maxBookMs : 0}
                        visits={summary.sessionCount}
                        coverUrl={
                          query.sampleCoverUrls?.get(summary.bookId) ?? work?.cover ?? undefined
                        }
                        onOpen={book ? () => openBook(book) : undefined}
                      />
                    );
                  })}
                </ol>
              </section>
            )}
            {historical && overview.finishedIds.length > 0 && (
              <section aria-labelledby="sessions-finished">
                <h2 id="sessions-finished" className="font-serif text-[19px] leading-tight">
                  Finished
                </h2>
                <ol className="mt-4">
                  {overview.finishedIds.map((id) => {
                    const work = input.byId.get(id);
                    return (
                      <li
                        key={id}
                        className="flex items-baseline gap-3 border-b border-border/50 py-2.5 text-sm"
                      >
                        <span className="min-w-0 flex-1">
                          {work?.title ?? booksById.get(id)?.title ?? "Unavailable book"}
                        </span>
                        {overview.rereadsByBook.has(id) && (
                          <span className="text-xs text-muted-foreground">
                            {overview.rereadsByBook.get(id) === 1
                              ? "Reread"
                              : overview.rereadsByBook.get(id) + " rereads"}
                          </span>
                        )}
                        {work?.stars ? (
                          <span
                            className="text-xs text-muted-foreground"
                            aria-label={work.stars + " out of 5 stars"}
                          >
                            {work.stars} ★
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
            {!!visits.length && (
              <section aria-labelledby="sessions-recent">
                <h2 id="sessions-recent" className="font-serif text-[19px] leading-tight">
                  Recent
                </h2>
                {visits.map((day) => (
                  <div key={day.label} className="mt-4">
                    <h3 className="text-[12px] text-muted-foreground">{day.label}</h3>
                    <ol className="mt-1">
                      {day.visits.map((visit) => (
                        <li
                          key={visit.id}
                          className="flex items-baseline justify-between gap-4 border-b border-border/50 py-2.5 last:border-b-0"
                        >
                          <span className="min-w-0 truncate text-[14px]">{visit.bookTitle}</span>
                          <span className="shrink-0 font-numeric text-[12px] text-muted-foreground tabular-nums">
                            {format(visit.startedAt, "p")} · {formatReadingDuration(visit.activeMs)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse gap-2">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="font-serif text-[clamp(23px,7.4vw,30px)] leading-none tracking-[-0.01em] tabular-nums md:text-[clamp(27px,3.35vw,40px)]">
        {value}
      </dd>
    </div>
  );
}

/**
 * Bars in the text colour, quiet until you point at one. A bar's label sits
 * over the chart, centred on the bar, but never past the chart's edges: by
 * the screen's edge on a phone it slides inward. A tapped bar darkens with
 * it, so the label still points at its bar. When the bars are days, the
 * longest is marked in the highlighter's band ink, cut as a highlight is,
 * and a hand names it (longest-day-note.ts says where). The chart's top
 * padding is the note's room above the bars.
 */
export function TimeChart({
  selectedDay,
  onDay,
  buckets,
  days,
}: {
  selectedDay?: string;
  onDay?: (key: string) => void;
  buckets: ReadingTimeBucket[];
  days: boolean;
}) {
  // Day selection also opens the visit list and lives in the URL. Larger
  // buckets only pin their label, local to the current period.
  const [pinned, setPinned] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const selectDay = days ? onDay : undefined;
  const selected = selectDay ? selectedDay : pinned;
  const drag = useRef<{ id: number; x: number; y: number; key?: string } | null>(null);
  function choose(key: string) {
    setDismissedDay(undefined);
    if (selectDay) selectDay(key);
    else setPinned(selected === key ? undefined : key);
  }
  const [dismissedDay, setDismissedDay] = useState<string>();
  const shown = preview ?? (selected === dismissedDay ? undefined : selected);
  useEffect(() => {
    if (!shown) return;
    // The label can remain pinned after focus moves away. Dismissing it
    // leaves the day's visits and their address intact.
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setPreview(undefined);
      setPinned(undefined);
      setDismissedDay(selectedDay);
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [shown, selectedDay]);
  const most = Math.max(0, ...buckets.map((bucket) => bucket.activeMs));
  const max = Math.max(most, 1);
  const labelEvery = buckets.length > 14 ? Math.ceil(buckets.length / 6) : 1;
  const longest = days && most > 0 ? buckets.findIndex((bucket) => bucket.activeMs === most) : -1;
  const barsRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLSpanElement>(null);
  const [layout, setLayout] = useState<NoteLayout | null>(null);
  // The note's place depends on the bars' and the words' sizes in pixels,
  // so it is measured before paint, and again when either changes size.
  useLayoutEffect(() => {
    const bars = barsRef.current;
    const ruler = rulerRef.current;
    if (longest < 0 || !bars || !ruler) return;
    const measure = () => setLayout(measureNoteLayout(bars, ruler, longest));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bars);
    observer.observe(ruler);
    return () => observer.disconnect();
  }, [buckets, longest]);
  const note = longest >= 0 && layout ? placeLongestDayNote(layout) : null;
  return (
    <div className="relative pt-10 md:pt-14" aria-label="Reading time by period">
      <div ref={barsRef} className="relative">
        <ol
          className="@container relative grid h-36 touch-pan-y touch-pinch-zoom items-end gap-[3px] border-b border-border md:h-44 md:gap-1"
          onKeyDown={(event) => {
            const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
            if (!keys.includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
            const buttons = [...event.currentTarget.querySelectorAll("button")];
            const index = buttons.findIndex((button) => button === event.target);
            if (index < 0) return;
            event.preventDefault();
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : index + (event.key === "ArrowRight" ? 1 : -1);
            buttons[next]?.focus({ preventScroll: true });
          }}
          onPointerDown={(event) => {
            if (event.isPrimary && event.button === 0)
              drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || event.pointerId !== start.id || !event.buttons) return;
            if (!start.key) {
              const dx = Math.abs(event.clientX - start.x);
              const dy = Math.abs(event.clientY - start.y);
              if (Math.max(dx, dy) < 6) return;
              if (dy > dx) {
                drag.current = null;
                return;
              }
              // Capture only horizontal scrubs. The ensuing click targets the
              // chart, so no button can also activate the original day.
              event.currentTarget.setPointerCapture(start.id);
            }
            const rect = event.currentTarget.getBoundingClientRect();
            const position = ((event.clientX - rect.left) / rect.width) * buckets.length - 0.5;
            let distance = Infinity;
            for (const [i, bucket] of buckets.entries()) {
              if (bucket.activeMs > 0 && Math.abs(i - position) < distance) {
                distance = Math.abs(i - position);
                start.key = bucket.key;
              }
            }
            setPreview(start.key);
          }}
          onPointerUp={(event) => {
            const start = drag.current;
            if (!start || event.pointerId !== start.id) return;
            drag.current = null;
            if (start.key) {
              setPreview(undefined);
              choose(start.key);
            }
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.id === event.pointerId && event.target === event.currentTarget) {
              drag.current = null;
              setPreview(undefined);
            }
          }}
          onPointerCancel={() => {
            drag.current = null;
            setPreview(undefined);
          }}
          style={{
            gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
          }}
        >
          {buckets.map((bucket, index) => (
            <li key={bucket.key} className="group flex h-full items-end">
              {bucket.activeMs > 0 && (
                <span className="relative flex h-full w-full items-end">
                  <button
                    type="button"
                    aria-label={selectDay ? "Visits on " + bucket.label : bucket.label}
                    aria-description={formatReadingDuration(bucket.activeMs)}
                    aria-pressed={bucket.key === selected}
                    onClick={() => choose(bucket.key)}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") setPreview(bucket.key);
                    }}
                    onPointerLeave={() => {
                      if (!drag.current?.key) setPreview(undefined);
                    }}
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible")) setPreview(bucket.key);
                    }}
                    onBlur={() => setPreview(undefined)}
                    className="absolute inset-y-0 -inset-x-[1.5px] cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-ring md:-inset-x-0.5"
                  />
                  <span
                    role="img"
                    aria-label={`${bucket.label}: ${formatReadingDuration(bucket.activeMs)}${index === longest ? ", your longest day" : ""}`}
                    className={cn(
                      "pointer-events-none block w-full outline-none transition-colors duration-150",
                      selected === bucket.key && "ring-1 ring-foreground",
                      preview === bucket.key && index !== longest && "!bg-foreground/70",
                      index === longest
                        ? "rounded-[4px_1px_0_0/6px_2px_0_0] bg-[var(--highlighter-band)] group-focus-within:bg-[color-mix(in_oklab,var(--highlighter-band)_70%,var(--foreground))] group-hover:bg-[color-mix(in_oklab,var(--highlighter-band)_70%,var(--foreground))]"
                        : "rounded-t-[2px] bg-foreground/[0.16] group-focus-within:bg-foreground/70 group-hover:bg-foreground/70",
                    )}
                    style={{
                      height: `${Math.max(2, (bucket.activeMs / max) * 100)}%`,
                    }}
                  />
                </span>
              )}
              {bucket.activeMs > 0 && bucket.key === shown && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-[calc(100%+6px)] left-0 z-10 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-[11px] text-background"
                  // The chart's width is 100cqw and the label's own is 100%.
                  style={{
                    translate: `clamp(0px, ${(index + 0.5) / buckets.length} * 100cqw - 50%, 100cqw - 100%)`,
                  }}
                >
                  {bucket.label} · {formatReadingDuration(bucket.activeMs)}
                </span>
              )}
            </li>
          ))}
        </ol>
        {longest >= 0 && (
          <div
            aria-hidden="true"
            data-longest-day-note=""
            className="pointer-events-none absolute inset-0"
          >
            {/* The words' sizes, for the note's place. */}
            <span
              ref={rulerRef}
              className="invisible absolute top-0 left-0 font-serif text-[15px] leading-tight whitespace-nowrap italic"
            >
              <span>Your longest day</span>
              <br />
              <span>longest day</span>
            </span>
            {/* A raised hand or caption shares the duration label's space. */}
            {note && (!shown || (!note.turned && note.words.top >= 0)) && (
              <>
                <PrinterMark mark="pointer" className="absolute" style={note.hand} />
                <span
                  className={cn(
                    "absolute font-serif text-[15px] leading-tight whitespace-nowrap italic",
                    note.words.right !== undefined && "text-right",
                  )}
                  style={{
                    top: note.words.top,
                    left: note.words.left,
                    right: note.words.right,
                  }}
                >
                  {note.words.lines === 1 ? (
                    "Your longest day"
                  ) : (
                    <>
                      Your
                      <br />
                      longest day
                    </>
                  )}
                </span>
              </>
            )}
          </div>
        )}
      </div>
      <ol
        aria-hidden="true"
        className="mt-2 grid gap-[3px] md:gap-1"
        style={{
          gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
        }}
      >
        {buckets.map((bucket, index) => (
          <li
            key={bucket.key}
            className="overflow-visible text-[11px] whitespace-nowrap text-muted-foreground"
          >
            {index % labelEvery === 0 ? bucket.shortLabel : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

function BookTime({
  book,
  title,
  author,
  activeMs,
  share,
  visits,
  origins,
  coverUrl,
  onOpen,
}: {
  book: Book | undefined;
  title: string;
  author: string;
  activeMs: number;
  share: number;
  visits: number;
  origins: ("Libby" | "Kindle")[];
  coverUrl: string | undefined;
  onOpen?: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        disabled={!onOpen}
        onClick={onOpen}
        aria-label={`Open ${title}`}
        className="group -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-4 rounded-xl px-3 py-2.5 text-left outline-none transition-colors duration-150 hover:bg-foreground/[0.025] focus-visible:ring-2 focus-visible:ring-ring"
      >
        {book ? (
          <BookCover
            book={book}
            coverUrl={coverUrl}
            compact
            className="aspect-[2/3] w-9 shrink-0 rounded-[2px] shadow-[0_1px_2px_rgb(0_0_0/0.1)]"
          />
        ) : coverUrl ? (
          <img
            className="aspect-[2/3] w-9 shrink-0 rounded-[2px] object-cover"
            loading="lazy"
            src={coverUrl}
            alt=""
          />
        ) : (
          <span className="aspect-[2/3] w-9 shrink-0 rounded-[2px] bg-secondary" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 truncate text-[14px]">{title}</span>
            <span className="shrink-0 font-numeric text-[12px] text-muted-foreground tabular-nums">
              {formatReadingDuration(activeMs)}
            </span>
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-4 text-[12px] text-muted-foreground">
            <span className="min-w-0 truncate">{author}</span>
            <span className="shrink-0 tabular-nums">
              {origins.length
                ? [visits ? "Reader" : null, ...origins].filter(Boolean).join(" · ")
                : visits + (visits === 1 ? " visit" : " visits")}
            </span>
          </span>
          <Hairline value={share} className="mt-2" />
        </span>
      </button>
    </li>
  );
}

/**
 * The chart in pixels, from the bars' top left: each column, its bar's top,
 * the room above the bars, and the words' sizes. A phone's hand is 40 px
 * wide; a wider chart's is 46 px.
 */
function measureNoteLayout(bars: HTMLElement, ruler: HTMLElement, longest: number): NoteLayout {
  const origin = bars.getBoundingClientRect();
  const list = bars.firstElementChild!;
  const columns = Array.from(list.children, (item) => {
    const column = item.getBoundingClientRect();
    const bar = item.querySelector('[role="img"]')?.getBoundingClientRect();
    return {
      left: column.left - origin.left,
      right: column.right - origin.left,
      top: bar ? bar.top - origin.top : null,
    };
  });
  const [oneLine, twoLines] = Array.from(
    ruler.querySelectorAll("span"),
    (line) => line.getBoundingClientRect().width,
  );
  return {
    width: origin.width,
    band: bars.offsetTop,
    columns,
    longest,
    hand: origin.width >= 600 ? 46 : 40,
    words: {
      line: parseFloat(getComputedStyle(ruler).lineHeight),
      oneLine: oneLine ?? 0,
      twoLines: twoLines ?? 0,
    },
  };
}
