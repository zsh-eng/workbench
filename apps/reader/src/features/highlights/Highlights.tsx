import { useEarlierIndex } from "../earlier/store";
import { sameRange, type Passage } from "../earlier/match";
import { Sources, Evidence, ReviewHighlight } from "../earlier/Earlier";
import type { ImportedSource } from "@/features/journal/snapshot";
import { useViewParams } from "@/hooks/use-view-params";
import { readerPath, bookSlug } from "@/lib/book-url";
import { copyText as writeClipboard } from "@/lib/clipboard";
import { HIGHLIGHT_COLORS } from "@/lib/highlight-constants";
import { Miniature } from "@/components/Miniature";
import { MarkedTwice } from "./MarkedTwice";
import { SourcePicker } from "@/features/journal/SourcePicker";
import { cachedHistory, importedHistory } from "@/data/journal";
import { matchEditions } from "@/features/earlier/editions";
import { playLocation, sourceKey } from "@/features/journal/snapshot";

import { APP_CONTENT_TOP, APP_PAGE_FRAME } from "@/components/app-header-styles";
import { InkStrokes } from "@/components/InkStrokes";
import { PlaceHeader, usePlaceSearch } from "@/components/PlaceHeader";
import { Button } from "@/components/ui/button";
import {
  BookPreview,
  PassageCover,
  type PassageBook,
  HighlightViews,
  passageInk,
  type View,
} from "./BookIndex";
import { PrinterMark } from "@/components/PrinterMark";
import { HighlightSections } from "@/features/highlights/HighlightSections";
import { useCoverRequest } from "@/features/library/LibraryBooks";
import { useBooksWithStatuses } from "@/hooks/use-books-with-statuses";
import { useLibraryCoverUrls } from "@/hooks/use-library-cover-urls";
import { useReadingSessionsQuery } from "@/hooks/use-reading-sessions-query";
import { ProgressiveRows } from "@/components/ProgressiveRows";
import { useQuery } from "@tanstack/react-query";
import { annotationsQuery } from "@/hooks/place-queries";
import type { Book } from "@/lib/db";
import type { AnnotationColor, HighlightColor } from "@/lib/highlight-constants";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { bookReadingVisits, formatReadingDuration } from "@/lib/reading-session-stats";
import { getChapterTitleFromSpine } from "@/lib/toc-utils";
import { cn } from "@/lib/utils";
import { useStoreQuery } from "@/lib/observe-stores";
import { DetentSheet } from "@/components/ui/detent-sheet";
import { SharePassage } from "./SharePassage";
import type { PassageImage } from "./passage-image";
import { BookOpen, ChevronLeft, ChevronRight, Share } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";

/**
 * Highlights: everything you kept, in the Library's frame and type. Notes and
 * highlights live together as in the Reader's Notebook: a note shows its
 * passage, and a highlight with a note shows once. By book, each book's
 * passages are in reading order beside the book; Recent lists them by date
 * across books. Search narrows the page in place.
 */

type Kind = "all" | "highlights" | "notes";

interface Entry {
  reviewBookId?: string;
  earlier?: Passage;
  imported?: ImportedSource;
  aliases?: string[];
  id: string;
  book: PassageBook;
  kind: "highlight" | "note";
  passage: string | null;
  color: AnnotationColor | null;
  note: string | null;
  chapter: string;
  spineIndex: number;
  offset: number;
  createdAt: number | null;
  /** The highlight the Reader opens at, when there is one. */
  target: { edition?: Book; spineItemId: string; highlightId: string } | null;
}

const KINDS: { value: Kind; label: string }[] = [
  { value: "all", label: "All" },
  { value: "highlights", label: "Highlights" },
  { value: "notes", label: "Notes" },
];

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

function useEntries(books: Book[] | undefined): Entry[] | undefined {
  const { editions } = useEarlierIndex();
  const history = useStoreQuery(["journalImports"], importedHistory, "", cachedHistory());
  const { data: annotations } = useQuery(annotationsQuery);
  return useMemo(() => {
    if (!annotations || !books || history === undefined) return undefined;
    const booksById = new Map(books.map((book) => [book.id, book]));
    const highlightsById = new Map(
      annotations.highlights.map((highlight) => [highlight.id, highlight]),
    );
    const place = (book: Book, spineItemId: string) => {
      const spineIndex = book.spine.findIndex(({ idref }) => idref === spineItemId);
      return {
        spineIndex,
        chapter: spineIndex >= 0 ? getChapterTitleFromSpine(book, spineIndex) : "Unknown chapter",
      };
    };
    const linked = new Set<string>();
    const entries: Entry[] = [];
    for (const note of annotations.notes) {
      if (note.kind !== "note") continue;
      const book = booksById.get(note.bookId);
      if (!book) continue;
      const highlight = note.highlightId ? highlightsById.get(note.highlightId) : undefined;
      if (note.highlightId) linked.add(note.highlightId);
      entries.push({
        id: note.id,
        book,
        kind: "note",
        passage: note.quote?.text ?? highlight?.selectedText ?? null,
        color: note.quote?.color ?? highlight?.color ?? null,
        note: note.content,
        ...place(book, note.anchor.spineItemId),
        offset: note.anchor.startOffset,
        createdAt: note.createdAt,
        target: highlight
          ? { spineItemId: highlight.spineItemId, highlightId: highlight.id }
          : null,
      });
    }
    for (const highlight of annotations.highlights) {
      if (linked.has(highlight.id)) continue;
      const book = booksById.get(highlight.bookId);
      if (!book) continue;
      entries.push({
        id: highlight.id,
        book,
        kind: "highlight",
        passage: highlight.selectedText,
        color: highlight.color,
        note: null,
        ...place(book, highlight.spineItemId),
        offset: highlight.startOffset,
        createdAt: highlight.createdAt,
        target: {
          spineItemId: highlight.spineItemId,
          highlightId: highlight.id,
        },
      });
    }
    if (history) {
      const matched = matchEditions(books, history.books, editions);
      for (const work of history.books) {
        const book = matched.get(work) ?? {
          id: "imported:" + work.id,
          title: work.title,
          author: work.author,
          importedCover: work.cover,
        };
        work.readest?.marks.forEach((m, i) => {
          if (m.kind === "bookmark") return;
          entries.push({
            book,
            imported: "Readest",
            id: "readest:" + work.id + ":" + i,
            kind: m.note ? "note" : "highlight",
            passage: m.text,
            note: m.note || null,
            chapter: ["Readest", m.chapter, playLocation(m)].filter(Boolean).join(" · "),
            color: null,
            createdAt: new Date(m.date + "T12:00").getTime(),
            spineIndex: Number.MAX_SAFE_INTEGER,
            offset: m.page ?? i,
            target: null,
          });
        });
        work.playBooks?.marks.forEach((m, i) => {
          if (m.kind === "bookmark") return;
          entries.push({
            book,
            imported: "Play Books",
            aliases: work.playBooks?.titles,
            id: "play-books:" + work.id + ":" + i,
            kind: m.note ? "note" : "highlight",
            passage: m.text,
            note: m.note || null,
            chapter: ["Play Books", playLocation(m)].filter(Boolean).join(" · "),
            color: null,
            createdAt: new Date(m.date + "T12:00").getTime(),
            spineIndex: Number.MAX_SAFE_INTEGER,
            offset: m.page ?? i,
            target: null,
          });
        });
        work.kindle?.marks.forEach((m, i) => {
          entries.push({
            book,
            imported: "Kindle",
            id: "kindle:" + work.id + ":" + i,
            kind: m.note ? "note" : "highlight",
            passage: m.text,
            note: m.note || null,
            chapter: m.location ? "Kindle · Loc. " + m.location.toLocaleString() : "Kindle",
            color: null,
            createdAt: m.date ? new Date(m.date + "T12:00").getTime() : null,
            spineIndex: Number.MAX_SAFE_INTEGER,
            offset: i,
            target: null,
          });
        });
        work.libby.forEach((edition, idx) => {
          edition.marks.forEach((m, i) => {
            if (m.kind === "bookmark") return;
            entries.push({
              book,
              imported: "Libby",
              id: "libby:" + work.id + ":" + idx + ":" + i,
              kind: m.note ? "note" : "highlight",
              passage: m.text || null,
              note: m.note || null,
              chapter: m.chapter
                ? "Libby · " + (/^\d+$/.test(m.chapter) ? "Chapter " : "") + m.chapter
                : "Libby",
              color: m.color === "#FFB" ? "yellow" : m.color === "#FFE0EC" ? "magenta" : null,
              createdAt: m.placedAt ?? new Date(m.date + "T12:00").getTime(),
              spineIndex: Number.MAX_SAFE_INTEGER,
              offset: m.position ?? i,
              target: null,
            });
          });
        });
      }
    }
    const pending = new Map<string, string | null>();
    const indexed = new Map<string, Map<string, Passage>>();
    const alternate = new Map<string, Passage | null>();
    for (const [bookId, edition] of editions) {
      if (edition.separate || edition.file !== booksById.get(bookId)?.sourceFileId) continue;
      for (const { mark } of edition.review)
        pending.set(mark.id, pending.has(mark.id) ? null : bookId);
      const map = new Map<string, Passage>();
      for (const passage of edition.passages) {
        for (const mark of passage.marks) {
          map.set(mark.id, passage);
          alternate.set(mark.id, alternate.has(mark.id) ? null : passage);
        }
        for (const h of annotations.highlights)
          if (h.color !== "invisible" && sameRange(h, passage.highlight)) map.set(h.id, passage);
      }
      indexed.set(bookId, map);
    }
    for (const e of entries) {
      const p =
        indexed.get(e.book.id)?.get(e.imported ? e.id : (e.target?.highlightId ?? e.id)) ??
        (e.imported ? alternate.get(e.id) : null);
      if (!p) {
        if (e.imported) e.reviewBookId = pending.get(e.id) ?? undefined;
        continue;
      }
      e.earlier = p;
      if (e.imported) {
        const h = p.highlight;
        const edition = booksById.get(h.bookId)!;
        e.target = { edition, spineItemId: h.spineItemId, highlightId: h.id };
        e.spineIndex = place(edition, h.spineItemId).spineIndex;
        e.offset = h.startOffset;
      }
    }
    return entries;
  }, [annotations, books, history, editions]);
}

// A passage is one row in the book. Keep individual encounters in
// Recent, comparison and source filters, including their original dates.
function groupPassages(entries: Entry[]) {
  const rows: Entry[] = [];
  const indices = new Map<Passage, number>();
  for (const entry of entries) {
    const key = entry.earlier?.highlight.bookId === entry.book.id ? entry.earlier : undefined;
    if (!key) {
      rows.push(entry);
      continue;
    }
    const index = indices.get(key);
    if (index === undefined) {
      indices.set(key, rows.length);
      rows.push(entry);
      continue;
    }
    const previous = rows[index]!;
    // Keep the visible note with its own source and date. The sheet and
    // search expose the other encounters. Native ink still owns the range.
    const newer = (entry.createdAt ?? -Infinity) > (previous.createdAt ?? -Infinity);
    const showEntry = !!entry.note !== !!previous.note ? !!entry.note : newer;
    const primary = showEntry ? entry : previous;
    const native = !previous.imported ? previous : !entry.imported ? entry : undefined;
    rows[index] = native
      ? {
          ...native,
          kind: primary.kind,
          note: primary.note,
          chapter: primary.chapter,
          createdAt: primary.createdAt,
        }
      : primary;
  }
  return rows;
}

interface BookGroup {
  latest: Entry;
  key: string;
  book: PassageBook;
  entries: Entry[];
}

interface DayGroup {
  key: string;
  /** The start of the day. */
  day: number | null;
  label: string;
  entries: Entry[];
}

function countKinds(entries: Entry[]): Record<Kind, number> {
  const notes = entries.filter((entry) => entry.kind === "note").length;
  return { all: entries.length, highlights: entries.length - notes, notes };
}

const dayId = (key: string) => key.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase();

/** An entry the list measures for its estimates: one line of each text. */
const PROBE = (
  <EntryRow
    passage="Probe"
    note="Probe"
    color={null}
    meta="Probe"
    terms=""
    copyText=""
    onOpen={() => undefined}
  />
);

/** Text that keeps the width of its widest form, so what follows stays put. */
function Steady({
  widest,
  className,
  children,
}: {
  widest: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn("inline-grid", className)}>
      <span aria-hidden="true" className="invisible col-start-1 row-start-1">
        {widest}
      </span>
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  );
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** The label of a day, from its start. */
function dayLabel(day: number): string {
  const date = new Date(day);
  const today = new Date();
  const days = Math.round((startOfDay(today.getTime()) - day) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], {
    day: "numeric",
    month: "long",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

const thisYear = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });
const otherYear = new Intl.DateTimeFormat([], { day: "numeric", month: "short", year: "numeric" });
function shortDate(timestamp: number): string {
  return (
    new Date(timestamp).getFullYear() === new Date().getFullYear() ? thisYear : otherYear
  ).format(timestamp);
}

export function Highlights() {
  const { data } = useBooksWithStatuses({ reuseRecent: true });
  const all = useEntries(data?.books);
  const { params, update } = useViewParams();
  const location = useLocation();
  const origin =
    ["Reader", "Kindle", "Libby", "Play Books", "Readest", "Marked twice"].find(
      (s) => sourceKey(s) === params.get("source"),
    ) ?? "All";
  const slug = params.get("book");
  // Imported identifiers may contain private filenames. Resolve a title slug
  // against the books already in the list. Keep old Reader IDs working.
  const bookId = useMemo(() => {
    if (!slug) return null;
    const seen = new Set<string>();
    for (const { book } of all ?? []) {
      if (seen.has(book.id)) continue;
      seen.add(book.id);
      if (book.id === slug || bookSlug(book.id, book.title) === slug) return book.id;
    }
    return slug;
  }, [all, slug]);
  const navigate = useNavigate();
  const listPosition = useRef<{ id: string; top: number } | null>(null);
  const navigation = useNavigationType();
  const back = () => {
    if (location.state?.fromBooks) void navigate(-1);
    else update({ view: "books", book: null, kind: null, colors: null });
  };
  const showBook = (book: PassageBook) => {
    listPosition.current = { id: book.id, top: window.scrollY };
    update(
      { book: bookSlug(book.id, book.title), view: null, kind: null, colors: null },
      { replace: false, state: { fromBooks: true } },
    );
  };
  // A book and the index share one route. Preserve the row on Back,
  // including the browser's native back gesture.
  useLayoutEffect(() => {
    if (!listPosition.current) return;
    if (bookId) {
      window.scrollTo(0, 0);
      return;
    }
    const { id, top } = listPosition.current;
    window.scrollTo(0, top);
    document
      .querySelector<HTMLButtonElement>(`[data-book="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
    listPosition.current = null;
  }, [bookId]);

  return (
    <HighlightPage
      key={bookId}
      all={all}
      available={data?.books}
      origin={origin}
      bookId={bookId}
      back={back}
      restoring={navigation === "POP"}
      showBook={showBook}
    />
  );
}

function HighlightPage({
  all,
  available,
  origin,
  bookId,
  back,
  showBook,
  restoring,
}: {
  all: Entry[] | undefined;
  available: Book[] | undefined;
  origin: string;
  bookId: string | null;
  back: () => void;
  restoring: boolean;
  showBook: (book: PassageBook) => void;
}) {
  const navigate = useNavigate();

  const origins = useMemo(
    () =>
      (["Reader", "Kindle", "Libby", "Play Books", "Readest"] as const).filter((o) =>
        all?.some((e) => (e.imported ?? "Reader") === o),
      ),
    [all],
  );
  const hasImport = origins.some((o) => o !== "Reader");
  const comparing = origin === "Marked twice" && origins.length > 1 && !bookId;
  const entries = useMemo(
    () =>
      !hasImport || origin === "All" || comparing
        ? all
        : all?.filter((entry) => (entry.imported ?? "Reader") === origin),
    [all, origin, hasImport, comparing],
  );
  const [openedAt] = useState(Date.now);
  const placeSearch = usePlaceSearch();
  const { terms } = placeSearch;
  const { params, update } = useViewParams();
  const kind = KINDS.find((k) => k.value === params.get("kind"))?.value ?? "all";
  const colors = useMemo(
    () =>
      HIGHLIGHT_COLORS.map((c) => c.name).filter((color) =>
        params.get("colors")?.split(",").includes(color),
      ),
    [params],
  );
  function setColors(next: HighlightColor[]) {
    update({ colors: next.join(",") });
  }

  const book = bookId ? available?.find((item) => item.id === bookId) : undefined;

  const single = entries?.every((item) => item.book.id === entries[0]?.book.id);
  const view = params.get("view");
  const order: View = bookId
    ? "passages"
    : view === "recent"
      ? "recent"
      : view === "passages" || (single && !view)
        ? "passages"
        : "books";
  const source = useMemo(() => {
    const selected = bookId ? entries?.filter((item) => item.book.id === bookId) : entries;
    return selected && order !== "recent" && origin === "All" && !colors.length && !terms
      ? groupPassages(selected)
      : selected;
  }, [entries, bookId, order, origin, colors, terms]);
  const index = order === "books" && !terms;
  const { data: sessions, dataUpdatedAt } = useReadingSessionsQuery(!index);
  const readingTime = useMemo(() => {
    const totals = new Map<string, number>();
    if (index) return totals;
    for (const { bookId, activeMs } of bookReadingVisits(
      sessions?.sessions ?? [],
      Math.max(openedAt, dataUpdatedAt),
    )) {
      totals.set(bookId, (totals.get(bookId) ?? 0) + activeMs);
    }
    return totals;
  }, [sessions, openedAt, dataUpdatedAt, index]);

  // Search and colour narrow every kind, so each kind can show its count.
  const narrowed = useMemo(() => {
    const words = fold(terms).split(/\s+/).filter(Boolean);
    return (source ?? []).filter((entry) => {
      if (colors.length && (entry.imported || !colors.includes(entry.color as HighlightColor)))
        return false;
      if (!words.length) return true;
      const haystack = fold(
        `${entry.passage ?? ""} ${entry.note ?? ""} ${entry.book.title} ${entry.book.author} ${entry.aliases?.join(" ") ?? ""}`,
      );
      return words.every((word) => haystack.includes(word));
    });
  }, [source, colors, terms]);
  const counts = useMemo(() => countKinds(narrowed), [narrowed]);
  // Counts keep the width of the totals, so the filters do not move.
  const totals = useMemo(() => countKinds(source ?? []), [source]);
  const shown = useMemo(
    () =>
      narrowed.filter(
        (entry) => kind === "all" || (kind === "highlights") === (entry.kind === "highlight"),
      ),
    [narrowed, kind],
  );

  const byBook = useMemo(() => {
    const groups = new Map<string, BookGroup>();
    for (const entry of shown) {
      const group = groups.get(entry.book.id);
      if (group) {
        group.entries.push(entry);
        if ((entry.createdAt ?? -Infinity) > (group.latest.createdAt ?? -Infinity))
          group.latest = entry;
      } else
        groups.set(entry.book.id, {
          key: `book:${entry.book.id}`,
          book: entry.book,
          latest: entry,
          entries: [entry],
        });
    }
    const sorted = [...groups.values()].sort(
      (a, b) => (b.latest.createdAt ?? -Infinity) - (a.latest.createdAt ?? -Infinity),
    );
    if (!index && order !== "recent")
      for (const group of sorted)
        group.entries.sort((a, b) => a.spineIndex - b.spineIndex || a.offset - b.offset);
    return sorted;
  }, [shown, index, order]);
  // Only Recent shows days. Each day's label is formatted once, not once
  // for each entry: formatting dates is slow.
  const byDay = useMemo(() => {
    if (order !== "recent") return [];
    const days: DayGroup[] = [];
    for (const entry of [...shown].sort(
      (a, b) => (b.createdAt ?? -Infinity) - (a.createdAt ?? -Infinity),
    )) {
      const day = entry.createdAt === null ? null : startOfDay(entry.createdAt);
      const last = days.at(-1);
      if (last?.day === day) last.entries.push(entry);
      else
        days.push({
          key: `day:${day}`,
          day,
          label: day === null ? "Undated" : dayLabel(day),
          entries: [entry],
        });
    }
    return days;
  }, [shown, order]);

  const groupBooks = useMemo(
    () => byBook.flatMap(({ book }) => ("importedCover" in book ? [] : [book])),
    [byBook],
  );
  const { coverUrls, requestCover } = useLibraryCoverUrls(groupBooks, {
    loadRemainingInBackground: true,
  });

  const open = (entry: Entry) => {
    if (entry.imported && !entry.target) return;
    const targetBook = entry.target?.edition ?? entry.book;
    enterReadingFullscreen();
    beginReaderTrace({
      bookId: targetBook.id,
      bookTitle: targetBook.title,
      source: "highlight",
    });
    void navigate(
      readerPath(targetBook.id, targetBook.title) +
        (entry.target ? "?highlight=" + encodeURIComponent(entry.target.highlightId) : ""),
      entry.target ? { state: { fromHighlights: true } } : undefined,
    );
  };
  const openBook = (book: Book) => {
    enterReadingFullscreen();
    beginReaderTrace({
      bookId: book.id,
      bookTitle: book.title,
      source: "highlight",
    });
    void navigate(readerPath(book.id, book.title));
  };
  // Freeze the text and attribution together. Each opening starts on page
  // one, even if the previous sheet is still animating out for this mark.
  const [sharing, setSharing] = useState<{
    request: number;
    open: boolean;
    passage: PassageImage;
  }>();
  const shareAction = ({ passage, book }: Entry) => {
    if (!passage?.trim()) return;
    return () =>
      setSharing((previous) => ({
        request: (previous?.request ?? 0) + 1,
        open: true,
        passage: { text: passage, title: book.title, author: book.author },
      }));
  };
  const row = (entry: Entry, meta: string) => (
    <EntryRow
      passage={entry.passage}
      note={entry.note}
      color={entry.color}
      meta={meta}
      terms={terms}
      copyText={[
        entry.passage && `“${entry.passage}”`,
        entry.note,
        [entry.book.title, entry.book.author].filter(Boolean).join(", "),
      ]
        .filter(Boolean)
        .join("\n\n")}
      review={
        entry.reviewBookId && <ReviewHighlight bookId={entry.reviewBookId} markId={entry.id} />
      }
      onShare={shareAction(entry)}
      earlier={entry.earlier}
      onOpen={entry.imported && !entry.target ? undefined : () => open(entry)}
    />
  );

  const backRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);
  const backButton = bookId ? (
    <button
      type="button"
      ref={backRef}
      className="inline-flex h-10 items-center gap-1 rounded-lg pr-3 text-[16px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={back}
    >
      <ChevronLeft size={20} strokeWidth={1.7} /> Books
    </button>
  ) : undefined;
  const nothingYet = source !== undefined && source.length === 0;
  const nothingFound = !nothingYet && entries !== undefined && shown.length === 0;

  return (
    <div className="min-h-full bg-background">
      <h1 className="sr-only">Highlights</h1>
      {sharing && (
        <DetentSheet
          presentation="tray"
          title="Share passage"
          isOpen={sharing.open}
          onOpenChange={(open) => setSharing({ ...sharing, open })}
        >
          <SharePassage key={sharing.request} passage={sharing.passage} />
        </DetentSheet>
      )}
      <PlaceHeader
        current="highlights"
        search={placeSearch}
        label="Search highlights"
        placeholder={bookId ? "Search this book" : "Words, notes, or a book"}
        count={comparing ? undefined : String(shown.length) + " of " + (source?.length ?? 0)}
        navigation={backButton}
      />

      <div className={cn(APP_PAGE_FRAME, "pb-24")}>
        {!bookId && (hasImport || (!!entries?.length && !terms)) && (
          <div className={cn("place-column", APP_CONTENT_TOP)}>
            <div className="place-controls">
              {!terms && !comparing && !!entries?.length && (
                <HighlightViews
                  value={order}
                  onChange={(next) => {
                    if (next === order) return;
                    update({
                      view: next,
                      ...(next === "books" ? { kind: null, colors: null } : {}),
                    });
                  }}
                />
              )}
              {hasImport && (
                <SourcePicker sources={origins} selected={origins.find((o) => o === origin)}>
                  <select
                    aria-label="Passage source"
                    value={origin}
                    onChange={(e) => {
                      update({
                        source: e.target.value === "All" ? null : sourceKey(e.target.value),
                        kind: null,
                        colors: null,
                      });
                    }}
                  >
                    <option value="All">All sources</option>
                    {origins.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                    {origins.length > 1 && <option value="Marked twice">Compare highlights</option>}
                  </select>
                </SourcePicker>
              )}
            </div>
          </div>
        )}
        {comparing ? (
          <MarkedTwice entries={all ?? []} terms={terms} />
        ) : (
          <>
            {index && !nothingYet && (
              <ul
                aria-label="Books with highlights and notes"
                className="mt-3 max-w-[680px] md:mt-5"
              >
                <ProgressiveRows initial={10} batch={20} immediate={restoring}>
                  {byBook.map(({ book, latest, entries }) => (
                    <BookPreview
                      key={book.id}
                      book={book}
                      latest={latest}
                      count={entries.length}
                      date={
                        latest.createdAt === null
                          ? "Undated"
                          : !latest.imported &&
                              startOfDay(latest.createdAt) === startOfDay(openedAt)
                            ? new Date(latest.createdAt).toLocaleTimeString([], {
                                hour: "numeric",
                                minute: "2-digit",
                              })
                            : shortDate(latest.createdAt)
                      }
                      coverUrl={coverUrls.get(book.id)}
                      requestCover={requestCover}
                      onSelect={() => showBook(book)}
                    />
                  ))}
                </ProgressiveRows>
              </ul>
            )}
            {nothingYet && (
              <div className="py-24 text-center md:py-32">
                <Miniature subject="highlights" className="mx-auto mb-4 size-28">
                  <PrinterMark mark="quotes" selected className="mx-auto mb-5 w-14" />
                </Miniature>
                <p className="font-serif text-[26px] leading-tight md:text-[34px]">
                  {bookId
                    ? book
                      ? "Nothing kept in this book"
                      : "Book unavailable"
                    : "Nothing kept yet"}
                </p>
                <p className="mx-auto mt-3 max-w-sm text-[14px] text-muted-foreground">
                  {!bookId && "Select text in a book to highlight it or add a note."}
                </p>
              </div>
            )}

            {order !== "books" && entries !== undefined && !nothingYet && (
              <div className="mt-5 flex items-center justify-between gap-3 md:mt-8">
                {/* A phone scrolls the filters sideways; the padding keeps their
                rings and focus outlines inside the scrolling box. */}
                <div className="flex min-w-0 items-center gap-5 max-md:-ml-1.5 max-md:overflow-x-auto max-md:pl-1.5 max-md:[scrollbar-width:none]">
                  <div role="group" aria-label="Show" className="flex items-center gap-3 md:gap-4">
                    {KINDS.map((option) => {
                      const active = option.value === kind;
                      return (
                        <button
                          key={option.value}
                          data-press="fade"
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            update({ kind: option.value === "all" ? null : option.value })
                          }
                          className={cn(
                            "-mx-1.5 min-h-11 shrink-0 rounded-sm px-1.5 py-2 text-[13px] whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "font-medium text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <Steady widest={<span className="font-medium">{option.label}</span>}>
                            {option.label}
                          </Steady>
                          <Steady
                            widest={"0".repeat(String(totals[option.value]).length)}
                            className="ml-1.5 font-numeric text-[12px] font-normal text-muted-foreground/60 tabular-nums max-md:hidden"
                          >
                            {counts[option.value]}
                          </Steady>
                        </button>
                      );
                    })}
                  </div>
                  {source?.some((e) => !e.imported) && (
                    <>
                      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
                      <InkStrokes
                        label="Filter Reader colours"
                        targetClassName="max-md:min-h-11 max-md:min-w-9"
                        className="shrink-0 max-md:pr-5"
                        size="small"
                        dimOthers
                        isChosen={(ink) => colors.includes(ink)}
                        onChoose={(ink) =>
                          setColors(
                            colors.includes(ink)
                              ? colors.filter((color) => color !== ink)
                              : [...colors, ink],
                          )
                        }
                        nameOf={(ink) => `${ink[0].toUpperCase()}${ink.slice(1)} highlights`}
                      />
                    </>
                  )}
                </div>
              </div>
            )}

            {nothingFound && (
              <div className="py-20 text-center">
                <p className="text-[14px] text-muted-foreground">
                  {terms ? `Nothing matches “${terms}”.` : "Nothing matches these filters."}
                </p>
                <Button
                  variant="ghost"
                  className="mt-3"
                  onClick={() => {
                    update({ kind: null, colors: null });
                    if (terms) {
                      placeSearch.setSearch("");
                      placeSearch.openSearch();
                    }
                  }}
                >
                  Show everything
                </Button>
              </div>
            )}

            {!index && !nothingYet && (
              <div
                key={bookId ?? order}
                // Keep sticky covers and dates below the pinned Back or Search bar.
                className={
                  backButton || placeSearch.search !== null
                    ? "md:[&_[data-aside]]:top-20"
                    : undefined
                }
              >
                {order !== "recent" ? (
                  <HighlightSections
                    kind="book"
                    sections={byBook}
                    divided
                    heading={({ book }) => `book-${book.id}`}
                    aside={({ book, entries: bookEntries }) => (
                      <BookAside
                        book={book}
                        entries={bookEntries}
                        readingMs={readingTime.get(book.id) ?? 0}
                        coverUrl={coverUrls.get(book.id)}
                        onCoverRequest={requestCover}
                        onOpenBook={"importedCover" in book ? undefined : () => openBook(book)}
                      />
                    )}
                    entry={(entry) =>
                      row(
                        entry,
                        `${entry.chapter} · ${entry.createdAt === null ? "Undated" : shortDate(entry.createdAt)}`,
                      )
                    }
                    probe={PROBE}
                  />
                ) : (
                  <HighlightSections
                    kind="recent"
                    sections={byDay}
                    heading={({ key }) => dayId(key)}
                    aside={({ key, label }) => (
                      <h2
                        id={dayId(key)}
                        className="mb-1 text-[12px] text-muted-foreground md:mb-0 md:pt-3.5 md:font-serif md:text-[19px] md:leading-tight md:text-foreground"
                      >
                        {label}
                      </h2>
                    )}
                    entry={(entry) => row(entry, `${entry.book.title} · ${entry.chapter}`)}
                    probe={PROBE}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The book beside its passages. On a phone, it sits above them. */
function BookAside({
  book,
  entries,
  readingMs,
  coverUrl,
  onCoverRequest,
  onOpenBook,
}: {
  book: PassageBook;
  entries: Entry[];
  readingMs: number;
  coverUrl: string | undefined;
  onCoverRequest: (book: Book) => void;
  onOpenBook?: () => void;
}) {
  const coverRef = useCoverRequest(
    "importedCover" in book ? undefined : book,
    coverUrl,
    onCoverRequest,
  );
  const notes = entries.filter((entry) => entry.kind === "note").length;
  const highlights = entries.length - notes;
  const counts = [
    highlights && `${highlights} ${highlights === 1 ? "highlight" : "highlights"}`,
    notes && `${notes} ${notes === 1 ? "note" : "notes"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <aside ref={coverRef} className="mb-3 flex gap-3.5 md:mb-0 md:block">
      {onOpenBook ? (
        <button
          type="button"
          onClick={onOpenBook}
          aria-label={`Open ${book.title}`}
          className="block w-11 shrink-0 rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 md:w-[72px]"
        >
          <PassageCover
            book={book}
            coverUrl={coverUrl}
            className="aspect-[2/3] w-full rounded-[3px] shadow-[0_1px_2px_rgb(0_0_0/0.1),0_10px_22px_-14px_rgb(0_0_0/0.4)]"
          />
        </button>
      ) : (
        <PassageCover
          book={book}
          className="aspect-[2/3] w-11 shrink-0 self-start rounded-[3px] shadow-sm md:w-[72px]"
        />
      )}
      <div className="min-w-0 md:mt-4">
        <h2
          id={`book-${book.id}`}
          className="font-serif text-[17px] leading-tight text-balance md:text-[19px]"
        >
          {book.title}
        </h2>
        <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{book.author}</p>
        <p className="mt-2 font-numeric text-[12px] text-muted-foreground/80 tabular-nums">
          {counts}
          {readingMs > 0 && (
            <span className="max-md:hidden">
              <br />
              {formatReadingDuration(readingMs)} read
            </span>
          )}
        </p>
        {onOpenBook && (
          <button
            type="button"
            onClick={onOpenBook}
            className="mt-3 hidden items-center gap-0.5 rounded-sm text-[13px] text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
          >
            Open book
            <ChevronRight className="size-3.5" strokeWidth={1.8} />
          </button>
        )}
      </div>
    </aside>
  );
}

/**
 * One thing you kept. The passage is in the book's serif and your note in
 * the app's sans, with the highlight's colour as a rule beside them.
 */
function EntryRow({
  review,
  earlier,
  passage,
  note,
  color,
  meta,
  terms,
  copyText,
  onShare,
  onOpen,
}: {
  passage: string | null;
  note: string | null;
  color: AnnotationColor | null;
  meta: string;
  terms: string;
  copyText: string;
  onShare?: () => void;
  earlier?: Passage;
  review?: React.ReactNode;
  onOpen?: () => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 1400);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const rule = passageInk(color);
  const summary = passage ?? note ?? "";
  return (
    <article className="group relative -mx-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-foreground/[0.025]">
      <button
        type="button"
        aria-label="Copy"
        title="Copy"
        onClick={async () =>
          setFeedback((await writeClipboard(copyText)) ? "Copied" : "Couldn’t copy")
        }
        className="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="pointer-events-none relative flex gap-3.5">
        <span
          aria-hidden="true"
          className="mt-1 mb-6 w-[3px] shrink-0 self-stretch rounded-full"
          style={{ background: rule }}
        />
        {/* Reserve separate hit areas for Open, Share and History on a one-line quote. */}
        <div
          className={cn(
            "min-w-0 flex-1 pr-8",
            (earlier || (onOpen && onShare)) && "flex min-h-[62px] flex-col",
          )}
        >
          {passage && (
            <p
              data-passage=""
              className="font-serif text-[17px] leading-[1.5] break-words whitespace-pre-wrap text-foreground/90"
            >
              <Marked text={passage} terms={terms} />
            </p>
          )}
          {note && (
            <p
              data-note=""
              className={cn(
                "text-[14px] leading-relaxed break-words whitespace-pre-wrap",
                passage ? "mt-2 text-foreground/70" : "text-foreground/85",
              )}
            >
              <Marked text={note} terms={terms} />
            </p>
          )}
          <div className="mt-auto -mr-8 flex items-center gap-2 pt-1.5">
            <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
              <span role="status">{feedback}</span>
              {!feedback && meta}
            </p>
            {onShare && (
              <button
                type="button"
                aria-label="Share passage"
                title="Share passage"
                onClick={onShare}
                className={cn(
                  "pointer-events-auto relative -my-3 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground opacity-75 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
                  !earlier && !review && "-mr-2.5",
                )}
              >
                <Share size={16} strokeWidth={1.65} />
              </button>
            )}
            {review}
            {earlier && (
              <button
                type="button"
                aria-label="Highlight history"
                className="earlier-history pointer-events-auto relative inline-flex min-w-9 justify-end rounded focus-visible:ring-2 focus-visible:ring-ring before:absolute before:-inset-y-2.5 before:inset-x-0"
                onClick={() => setHistoryOpen(true)}
              >
                <Sources marks={earlier.marks} />
              </button>
            )}
          </div>
        </div>
      </div>
      {earlier && historyOpen && <Evidence passage={earlier} close={() => setHistoryOpen(false)} />}
      {onOpen && (
        <button
          type="button"
          title="Open in Reader"
          aria-label={`Open at: ${summary.slice(0, 80)}`}
          onClick={onOpen}
          className="absolute top-0.5 right-0 grid size-11 place-items-center rounded-xl text-muted-foreground opacity-65 outline-none transition-opacity hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <BookOpen size={16} strokeWidth={1.65} />
        </button>
      )}
    </article>
  );
}

/** The words of a search, marked where they appear in the text. */
function Marked({ text, terms }: { text: string; terms: string }) {
  const words = terms.split(/\s+/).filter(Boolean);
  if (!words.length) return text;
  const pattern = new RegExp(
    `(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "giu",
  );
  return text.split(pattern).map((part, index) =>
    index % 2 ? (
      <mark key={index} className="rounded-[2px] bg-foreground/[0.09] text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
