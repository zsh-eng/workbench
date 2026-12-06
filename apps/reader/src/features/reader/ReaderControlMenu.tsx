import { READING_STATUS_LABELS } from "@/components/BookStatusSheet";
import { BookCover, COVER_SHADOW } from "@/features/library/LibraryBooks";
import { useFileUrl } from "@/hooks/use-file-url";
import { useBookHighlightsQuery } from "@/hooks/use-highlights-query";
import { useBookNotesQuery } from "@/hooks/use-notes-query";
import type { Book, ReadingStatus } from "@/lib/db";
import { formatReadingDuration } from "@/lib/reading-session-stats";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import type { FontFamily } from "@/types/reader.types";
import { format } from "date-fns";
import { ChevronDown, ChevronRight, ClipboardCopy, Search } from "lucide-react";
import { useId, type ReactNode } from "react";

interface ReaderControlMenuProps {
  book: Book;
  status: ReadingStatus | null;
  /** The chapter the page is in, as Contents names it. */
  chapterTitle: string | undefined;
  /** The leading page and the book's pages, once every chapter is counted. */
  pages: { current: number; total: number } | null;
  /** Each chapter's first page, for the book's strip. */
  chapterStartPages: (number | null)[];
  fontFamily: FontFamily;
  fontSize: number;
  onOpenContents: () => void;
  onOpenBookActions: () => void;
  onOpenSettings: () => void;
  onOpenNotes?: () => void;
  onOpenSearch?: () => void;
  onCopyDebugDump?: () => void;
  /** The book's reading so far, for a History card; none for a book not read. */
  history?: ReaderToolsHistory;
  onOpenHistory?: () => void;
  /**
   * A sample book that is in no library, as the Design page shows one: its
   * cover and its marks, in place of the ones the library would hold.
   */
  sample?: { coverUrl: string | undefined; highlights: number; notes: number };
}

export interface ReaderToolsHistory {
  startedAt: number;
  activeMs: number;
  /** Each day read: its midnight and its time. */
  days: { day: number; activeMs: number }[];
  now: number;
}

/** A card's surface: the grey of a settings group, a little rounder. */
const CARD =
  "relative rounded-[18px] bg-foreground/[0.04] text-left outline-none transition-[background-color,scale] duration-150 ease-out hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.985] active:bg-foreground/[0.075] disabled:pointer-events-none disabled:opacity-55";

/**
 * "CHAPTER III. A Caucus-Race" names its place and its title apart:
 * "Chapter III" and "A Caucus-Race". Other titles stay whole.
 */
export function splitChapterTitle(title: string): {
  place: string | null;
  name: string;
} {
  const match = title.match(
    /^((?:chapter|part|book|letter)\s+(?:\d+|[ivxlcdm]+))\s*[.:—–-]?\s+(\S.*)$/i,
  );
  if (!match) return { place: null, name: title };
  const [word, number] = match[1].split(/\s+/);
  const place = `${word[0].toUpperCase()}${word.slice(1).toLowerCase()} ${number.toUpperCase()}`;
  return { place, name: match[2] };
}

/** The gap between the strip's chapters: its `gap-[2px]`. */
const GAP_PX = 2;

/**
 * The whole book as a strip, a segment for each chapter as long as it is,
 * read in ink up to the page. The highlighter has passed under what you
 * have read, as it underlines a tab: where it stops is your place. The ink
 * stays on top of it, so the place shows without its colour.
 */
function BookStrip({
  starts,
  current,
  total,
}: {
  starts: (number | null)[];
  current: number;
  total: number;
}) {
  const known = starts.filter((start): start is number => start !== null);
  const segments = known
    .map((start, index) => ({
      start,
      pages: (known[index + 1] ?? total + 1) - start,
    }))
    .filter((segment) => segment.pages > 0);
  const reads = segments.map((segment) =>
    Math.min(1, Math.max(0, (current - segment.start + 1) / segment.pages)),
  );
  // Each chapter has the same box in the band's row as in the ink's, so the
  // band ends where the ink does. A piece runs on over the gap only where
  // the next chapter is read too; the first reaches a little before the
  // book, and the pieces' outer corners are cut as a highlight's are.
  const piece = (index: number) => {
    const read = reads[index];
    if (!read) return null;
    const first = index === 0;
    const last = !reads[index + 1];
    const lead = first ? 2 : 0;
    const end = last ? `${read * 100}%` : `100% + ${GAP_PX}px`;
    return (
      <span
        className={cn(
          "absolute inset-y-0 bg-[var(--highlighter-band)]",
          first
            ? "-left-[2px] rounded-tl-[4px_6px] rounded-bl-[1px_2px]"
            : "left-0",
          last && "rounded-tr-[1px_2px] rounded-br-[4px_6px]",
        )}
        style={{ width: `calc(${end} + ${lead}px)` }}
      />
    );
  };
  const row = (child: (index: number) => ReactNode) =>
    segments.map((segment, index) => (
      <span
        key={segment.start}
        className="relative min-w-[2px]"
        style={{ flexGrow: segment.pages, flexBasis: 0 }}
      >
        {child(index)}
      </span>
    ));
  return (
    <div className="relative mt-3.5 h-[5px]">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 -inset-y-[2px] flex gap-[2px]"
      >
        {row(piece)}
      </div>
      <div className="relative flex h-full gap-[2px]">
        {row((index) => (
          <span className="absolute inset-0 overflow-hidden rounded-[1px] bg-foreground/[0.1]">
            <span
              className="absolute inset-y-0 left-0 bg-foreground/60"
              style={{ width: `${reads[index] * 100}%` }}
            />
          </span>
        ))}
      </div>
    </div>
  );
}

/** Where the page is: its chapter, its number, and the book's strip. */
function PlaceCard({
  chapterTitle,
  pages,
  starts,
  onClick,
}: {
  chapterTitle: string | undefined;
  pages: { current: number; total: number } | null;
  starts: (number | null)[];
  onClick: () => void;
}) {
  const descriptionId = useId();
  const { place, name } = splitChapterTitle(chapterTitle ?? "");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Contents"
      aria-describedby={descriptionId}
      className={cn(CARD, "block w-full px-4 pt-3.5 pb-4")}
    >
      <span id={descriptionId} className="block">
        <span className="flex items-baseline justify-between gap-3 text-[12.5px] text-muted-foreground">
          <span className="truncate">{place ?? "Contents"}</span>
          {pages && (
            <span className="shrink-0 font-numeric tabular-nums">
              {pages.current} of {pages.total}
            </span>
          )}
        </span>
        <span className="mt-1 flex items-center gap-2">
          <span className="line-clamp-2 min-w-0 flex-1 font-serif text-[20px] leading-[1.2] text-balance text-foreground">
            {name || "Contents"}
          </span>
          <ChevronRight
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
      </span>
      {pages && (
        <BookStrip
          starts={starts}
          current={pages.current}
          total={pages.total}
        />
      )}
    </button>
  );
}

/**
 * When you have read the book: a mark for each day since you began, taller
 * for longer, as the Contents card shows where you are in it.
 */
function HistoryCard({
  history,
  onClick,
}: {
  history: ReaderToolsHistory;
  onClick: () => void;
}) {
  const descriptionId = useId();
  const byDay = new Map(history.days.map((day) => [day.day, day.activeMs]));
  const most = Math.max(...byDay.values(), 1);
  const days: number[] = [];
  for (
    const date = new Date(history.startedAt);
    date.setHours(0, 0, 0, 0) <= history.now;
    date.setDate(date.getDate() + 1)
  )
    days.push(date.getTime());
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="History"
      aria-describedby={descriptionId}
      className={cn(CARD, "block w-full px-4 pt-3.5 pb-4")}
    >
      <span id={descriptionId} className="block">
        <span className="flex items-baseline justify-between gap-3 text-[12.5px] text-muted-foreground">
          <span>History</span>
          <span className="shrink-0 font-numeric tabular-nums">
            {formatReadingDuration(history.activeMs)}
          </span>
        </span>
        <span className="mt-1 flex items-center gap-2">
          <span className="min-w-0 flex-1 font-serif text-[20px] leading-[1.2] text-balance text-foreground">
            {history.days.length} reading days since{" "}
            {format(history.startedAt, "d MMMM")}
          </span>
          <ChevronRight
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
      </span>
      <span
        className="mt-3 flex h-[18px] items-end gap-[2px]"
        aria-hidden="true"
      >
        {days.map((day) => {
          const ms = byDay.get(day) ?? 0;
          return (
            <span
              key={day}
              className={cn(
                "min-w-[2px] flex-1 rounded-[1px]",
                ms ? "bg-foreground/60" : "h-[2px] bg-foreground/[0.1]",
              )}
              style={
                ms
                  ? { height: `${Math.max(22, (ms / most) * 100)}%` }
                  : undefined
              }
            />
          );
        })}
      </span>
    </button>
  );
}

/** A smaller card: a specimen of what it opens, its name, and a line. */
function ToolCard({
  name,
  detail,
  specimen,
  onClick,
}: {
  name: string;
  detail: ReactNode;
  specimen: ReactNode;
  onClick: (() => void) | undefined;
}) {
  const detailId = useId();
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      aria-label={name}
      aria-describedby={detailId}
      className={cn(CARD, "flex min-w-0 flex-col px-4 pt-3.5 pb-3.5")}
    >
      <span className="flex h-8 items-center" aria-hidden="true">
        {specimen}
      </span>
      <span className="mt-2 text-[14px] leading-5 font-medium text-foreground">
        {name}
      </span>
      <span
        id={detailId}
        className="truncate text-[12.5px] leading-[18px] text-muted-foreground"
      >
        {detail}
      </span>
    </button>
  );
}

/** Words as bars, with a highlighter's band behind some of them. */
const WORDS = "block h-[3px] rounded-full bg-foreground/[0.2]";

/** A few lines of a page, marked in the highlighter's colours. */
function MarkedLines() {
  const lines: [width: number, color?: string][][] = [
    [[12], [30, "yellow"], [14]],
    [[40, "yellow"], [20]],
    [[22], [26, "blue"]],
  ];
  return (
    <span className="flex flex-col gap-[3px]">
      {lines.map((words, line) => (
        <span key={line} className="flex h-[9px] items-center gap-[3px]">
          {words.map(([width, color], word) =>
            color ? (
              <span
                key={word}
                className="flex h-full items-center rounded-[2px] px-[2px]"
                style={{ background: `var(--${color}-secondary)` }}
              >
                <span className={WORDS} style={{ width }} />
              </span>
            ) : (
              <span key={word} className={WORDS} style={{ width }} />
            ),
          )}
        </span>
      ))}
    </span>
  );
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * The phone's Reader tools. The book heads the sheet, as the Library's shelf
 * shows it, with its reading status. Below it, each tool shows what it
 * opens onto: where the page is in the book, the type as it is set, the
 * marks made in it. Search waits at the foot, under the thumb.
 */
export function ReaderControlMenu({
  book,
  status,
  chapterTitle,
  pages,
  chapterStartPages,
  fontFamily,
  fontSize,
  onOpenContents,
  onOpenBookActions,
  onOpenSettings,
  onOpenNotes,
  onOpenSearch,
  onCopyDebugDump,
  history,
  onOpenHistory,
  sample,
}: ReaderControlMenuProps) {
  const file = useFileUrl(book.cover?.fileId, { skip: Boolean(sample) });
  const coverUrl = sample ? sample.coverUrl : file.url;
  // A sample book brings its own counts: nothing of the reader's is read.
  const bookHighlights = useBookHighlightsQuery(
    sample ? undefined : book.id,
  ).data;
  const bookNotes = useBookNotesQuery(sample ? undefined : book.id).data;
  const highlights =
    sample?.highlights ??
    (bookHighlights ?? []).filter(
      (highlight) => highlight.color !== "invisible",
    ).length;
  const notes = sample?.notes ?? bookNotes?.length ?? 0;
  const font = getReadingFont(fontFamily);
  const statusLabel = READING_STATUS_LABELS[status ?? "want-to-read"];
  const marks =
    highlights + notes === 0
      ? "Nothing marked yet"
      : [
          highlights && plural(highlights, "highlight"),
          notes && plural(notes, "note"),
        ]
          .filter(Boolean)
          .join(", ");

  return (
    <div
      className="px-4 pt-2"
      style={{ paddingBottom: `calc(1rem + env(safe-area-inset-bottom))` }}
    >
      {/* The book's name on the left, in line with the cards' words below,
          and its cover on the right, where their numbers and chevrons end. */}
      <div className="flex items-stretch gap-4 px-4">
        <div className="flex min-w-0 flex-1 flex-col items-start justify-between gap-2">
          <div className="min-w-0 self-stretch">
            <p className="line-clamp-2 font-serif text-[19px] leading-[1.15] text-balance text-foreground">
              {book.title}
            </p>
            {book.author && (
              <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {book.author}
              </p>
            )}
          </div>
          {/* The status is where the book stands, so it takes the band
              of the place you are, as a top tab does. The word lines up
              with the title; the target reaches past it. */}
          <div className="-ml-2 flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenBookActions}
              aria-label={`Reading status: ${statusLabel}`}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-[14px] font-medium text-foreground outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-foreground/[0.07]"
            >
              <span className="highlighter-underline">{statusLabel}</span>
              <ChevronDown
                className="-mr-0.5 size-3.5 text-muted-foreground"
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>
            {onCopyDebugDump && (
              <button
                type="button"
                onClick={onCopyDebugDump}
                aria-label="Copy debug dump"
                className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <ClipboardCopy className="size-4" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
        {/* As tall as the title, author and status beside it at their
            fullest; a shorter title leaves the status on the cover's foot. */}
        <BookCover
          book={book}
          coverUrl={coverUrl}
          compact
          className={cn(
            "h-[102px] w-[68px] shrink-0 rounded-[3px]",
            COVER_SHADOW,
          )}
        />
      </div>

      <div className="mt-4 space-y-2">
        <PlaceCard
          chapterTitle={chapterTitle}
          pages={pages}
          starts={chapterStartPages}
          onClick={onOpenContents}
        />
        {history && onOpenHistory && (
          <HistoryCard history={history} onClick={onOpenHistory} />
        )}
        <div className="grid grid-cols-2 gap-2">
          <ToolCard
            name="Appearance"
            detail={`${font.label}, ${fontSize} px`}
            specimen={
              <span
                className="text-[30px] leading-none text-foreground"
                style={{ fontFamily: font.stack }}
              >
                Aa
              </span>
            }
            onClick={onOpenSettings}
          />
          <ToolCard
            name="Notebook"
            detail={marks}
            specimen={<MarkedLines />}
            onClick={onOpenNotes}
          />
        </div>
      </div>

      <button
        type="button"
        disabled={!onOpenSearch}
        onClick={onOpenSearch}
        className="mt-2 flex h-11 w-full items-center gap-2.5 rounded-full bg-foreground/[0.05] px-4 text-[15px] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-foreground/[0.09] disabled:opacity-55"
      >
        <Search className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
        Search book
      </button>
    </div>
  );
}
