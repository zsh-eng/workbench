import { PassageSheet } from "@workbench/elements/passage-sheet";
import "@workbench/elements/passage-sheet.css";
import { useEffectEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useIsPresent } from "motion/react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  SearchIndex,
  shouldWaitForMore,
  type SearchGroup,
  type SearchHit,
  type SearchResults,
} from "@workbench/search";
import type { Book } from "@/data/books";
import { getChapterTitleFromSpine } from "@/lib/toc-utils";
import { readerPath } from "@/lib/book-url";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePlaceSearch } from "@/components/PlaceHeader";
import { enterReadingFullscreen } from "../reader/reading-fullscreen";
import { BookCover, useCoverRequest } from "./LibraryBooks";
import { useLibraryAnnotations, type AnnotationMatch } from "./library-annotations";
import { isLibraryShortcut, useCatalog } from "./book-index";
import {
  ArrowUpRight,
  ChevronRight,
  ChevronLeft,
  BookOpenText,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import "./library-find.css";

interface Row {
  book: Book;
  body?: SearchGroup;
  annotations?: SearchGroup;
}
const none: SearchResults = { groups: [], matchedDocuments: 0, total: 0 };
const noBooks: Book[] = [];

export function useBookSearch(books: Book[] = noBooks, archive: boolean) {
  const { catalog, revision, indexing, count, error } = useCatalog();
  const { key, state } = useLocation();
  const [saved] = useState(
    () =>
      catalog.lastSearch.get(key) ??
      (state?.insideBooks ? catalog.lastSearch.get("incoming") : undefined),
  );
  useEffect(() => {
    catalog.lastSearch.delete(key);
    if (saved === catalog.lastSearch.get("incoming")) catalog.lastSearch.delete("incoming");
  }, [key, catalog, saved]);
  const place = usePlaceSearch(saved?.text);
  const [inside, setInside] = useState(saved?.inside ?? false);
  const [exact, setExact] = useState(saved?.exact ?? false);
  const [selected, select] = useState(saved?.selected);
  const [term, setTerm] = useState(saved?.text.trim() ?? "");
  const [draft, setDraft] = useState(place.terms);
  const navigate = useNavigate();
  const { openSearch } = place;
  // Entering a scope explicitly submits even a single character.
  function switchScope(inside: boolean) {
    setInside(inside);
    setTerm(place.terms);
    select(undefined);
    window.scrollTo(0, 0);
  }
  const searchInside = useEffectEvent(() => {
    switchScope(true);
    openSearch();
  });
  useEffect(() => {
    if (saved && !saved.selected) openSearch();
  }, [saved, openSearch]);
  // During the crossfade the outgoing Library must yield the shortcut to the book.
  const present = useIsPresent();
  useLayoutEffect(() => {
    if (!present) return;
    function shortcut(e: KeyboardEvent) {
      if (!isLibraryShortcut(e)) return;
      e.preventDefault();
      searchInside();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [present]);
  if (draft !== place.terms) {
    setDraft(place.terms);
    if (!shouldWaitForMore(place.terms)) {
      setTerm(place.terms);
      select(undefined);
    }
  }
  if (place.search === null) {
    if (exact) setExact(false);
    if (inside) setInside(false);
  }
  const queryKey = JSON.stringify([term, exact, inside]);
  const [expansion, setExpansion] = useState({
    queryKey,
    limits: saved?.expanded ?? new Map<string, number>(),
  });
  if (expansion.queryKey !== queryKey) setExpansion({ queryKey, limits: new Map() });
  const expanded = expansion.limits;
  function expand(id: string, limit: number) {
    const limits = new Map(expanded);
    if (limit > 2) limits.set(id, limit);
    else limits.delete(id);
    setExpansion({ queryKey, limits });
  }
  const annotationIndex = useLibraryAnnotations(books, inside);
  const [peek, setPeek] = useState<{
    row: Row;
    hit: SearchHit;
    key: string;
    profile: typeof catalog;
    annotation?: AnnotationMatch;
  }>();
  const [response, show] = useState<{
    catalog: typeof catalog;
    queryKey: string;
    result: SearchResults;
    failed?: boolean;
  }>();
  const submitted = useRef<string | undefined>(undefined);
  const active = !!term;
  const titles = useMemo(
    () =>
      new SearchIndex(
        books.map((b) => ({ id: b.id, title: b.title + " " + b.author, passages: [] })),
      ),
    [books],
  );
  const byId = useMemo(
    () => new Map(books.filter((b) => inside || !archive || b.archived).map((b) => [b.id, b])),
    [books, archive, inside],
  );
  useEffect(() => {
    if (!inside || !term) return;
    let current = true;
    const job = catalog.lookup(term, exact, expanded);
    void Promise.resolve(job).then(
      (result) => {
        if (current) show({ catalog, queryKey, result: result ?? none });
      },
      () => {
        if (current) show({ catalog, queryKey, result: none, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [catalog, revision, term, exact, queryKey, inside, expanded]);
  const pending =
    inside && active && (response?.catalog !== catalog || response.queryKey !== queryKey);
  const result = response?.catalog === catalog ? response.result : none;
  const rows = useMemo(() => {
    if (!term) return [];
    const rows: Row[] = [];
    if (!inside) {
      const matches = titles.search(term, {
        mode: "substring",
        caseSensitive: exact,
        limit: books.length,
        perDocument: 0,
      });
      for (const { id } of matches.groups) {
        const book = byId.get(id);
        if (book) rows.push({ book });
      }
      return rows;
    }
    const notes = annotationIndex?.index.search(term, {
      order: "passage",
      mode: result.partial ? "substring" : "words",
      caseSensitive: exact,
      perDocument: 2,
      expanded,
      distinctPassages: true,
      limit: books.length,
    });
    const annotations = new Map(notes?.groups.map((group) => [group.id, group]));
    for (const body of result.groups) {
      const book = byId.get(body.id);
      if (!book || book.sourceFileId !== body.revision) continue;
      rows.push({ book, body, annotations: annotations.get(body.id) });
      annotations.delete(body.id);
    }
    for (const [id, group] of annotations) {
      const book = byId.get(id);
      if (book) rows.push({ book, annotations: group });
    }
    const score = (row: Row) => Math.max(row.body?.score ?? 0, row.annotations?.score ?? 0);
    return rows.sort((a, b) => score(b) - score(a));
  }, [term, exact, result, titles, books, byId, inside, annotationIndex, expanded]);
  const at = Math.max(
    0,
    rows.findIndex((r) => r.book.id === selected),
  );
  const current = rows[at];
  if (
    peek &&
    (peek.key !== queryKey ||
      peek.profile !== catalog ||
      byId.get(peek.row.book.id)?.sourceFileId !== peek.row.book.sourceFileId)
  )
    setPeek(undefined);
  function open(row: Row, hit?: SearchHit) {
    if (pending || !term || peek) return;
    if (!hit) {
      jump(row);
      return;
    }
    select(row.book.id);
    if (matchMedia("(pointer:coarse)").matches) place.inputRef.current?.blur();
    setPeek({
      profile: catalog,
      row,
      hit,
      key: queryKey,
      annotation: annotationIndex?.entries.get(hit.passageId),
    });
  }
  function jump(row: Row, hit?: SearchHit, annotation = peek?.annotation) {
    const book = row.book;
    setPeek(undefined);
    const query =
      !annotation && hit?.snippet.slice(hit.start - hit.snippetStart, hit.end - hit.snippetStart);
    const readerFind =
      hit && query
        ? {
            query,
            sourceFileId: book.sourceFileId,
            caseSensitive: exact,
            chapterIndex: Number(hit.passageId.split(".")[0]),
            start: hit.start,
            end: hit.end,
          }
        : undefined;
    catalog.lastSearch.clear();
    catalog.lastSearch.set(key, {
      text: term,
      exact,
      inside,
      expanded,
      selected: book.id,
      scroll: window.scrollY,
      previewScroll: document.querySelector(".library-find aside")?.scrollTop,
    });
    enterReadingFullscreen();
    beginReaderTrace({ bookId: book.id, bookTitle: book.title, source: "library-search" });
    const suffix = annotation?.highlightId
      ? "?highlight=" + encodeURIComponent(annotation.highlightId)
      : "";
    void navigate(readerPath(book.id, book.title) + suffix, {
      state: { readerFind, fromLibrarySearch: true },
    });
  }
  function submit() {
    if (term !== place.terms) {
      if (matchMedia("(pointer:coarse)").matches) place.inputRef.current?.blur();
      select(undefined);
      setTerm(place.terms);
      return;
    }
    if (matchMedia("(pointer:coarse)").matches) {
      place.inputRef.current?.blur();
      return;
    }
    if (pending) submitted.current = queryKey;
    else if (current) open(current, orderedHits(current, annotationIndex?.entries)[0]);
  }
  const openCurrent = useEffectEvent(() => {
    if (current) open(current, orderedHits(current, annotationIndex?.entries)[0]);
  });
  useEffect(() => {
    if (place.terms !== term) submitted.current = undefined;
    if (!pending && submitted.current === queryKey) {
      submitted.current = undefined;
      openCurrent();
    }
    if (submitted.current !== queryKey) submitted.current = undefined;
  }, [pending, queryKey, place.terms, term]);
  // The shell can restore scroll before a body-only result has arrived.
  // Return to the selected row once, without raising a phone keyboard.
  const restoring = useRef(saved?.selected);
  const returningTo = current?.book.id;
  useLayoutEffect(() => {
    if (!restoring.current) return;
    if (selected !== restoring.current || place.terms !== term) {
      restoring.current = undefined;
      return;
    }
    if (pending || returningTo !== restoring.current) return;
    const row = document.querySelector("[data-book-result][aria-current=true]");
    if (!row) return;
    restoring.current = undefined;
    if (matchMedia("(pointer:fine)").matches)
      place.inputRef.current?.focus({ preventScroll: true });
    const preview = document.querySelector(".library-find aside");
    if (preview) preview.scrollTop = saved?.previewScroll ?? 0;
    if (saved?.scroll !== undefined) window.scrollTo(0, saved.scroll);
    else row.closest(".book-match")?.scrollIntoView({ block: "nearest" });
  }, [pending, returningTo, selected, place.inputRef, place.terms, term, saved]);
  const keyboard = useRef(false);
  useLayoutEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    document
      .querySelector("[data-book-result][aria-current=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  function step(by: number) {
    if (!rows.length || pending) return;
    const i = (at + by + rows.length) % rows.length;
    if (i === at) return;
    keyboard.current = true;
    select(rows[i]!.book.id);
  }
  return {
    place,
    inside,
    switchScope,
    expanded,
    expand,
    annotations: annotationIndex?.entries,
    peek,
    dismiss: () => setPeek(undefined),
    jump,
    preview: catalog.preview,
    term,
    active,
    rows,
    at,
    byId,
    current,
    open,
    select,
    pending,
    submit,
    step,
    exact,
    setExact,
    indexing,
    count,
    error: inside && (error || response?.failed),
    partial: result.partial,
  };
}

function Passage({ hit }: { hit: SearchHit }) {
  const parts = [];
  let cursor = 0;
  for (const span of hit.ranges) {
    const a = span.start - hit.snippetStart,
      b = span.end - hit.snippetStart;
    parts.push(hit.snippet.slice(cursor, a), <mark key={a}>{hit.snippet.slice(a, b)}</mark>);
    cursor = b;
  }
  return (
    <>
      {hit.snippetStart > 0 ? "… " : ""}
      {parts}
      {hit.snippet.slice(cursor)}
      {/[.!?…][”’"]?\s*$/u.test(hit.snippet) ? "" : "…"}
    </>
  );
}

type Search = ReturnType<typeof useBookSearch>;
type Covers = { coverUrls: ReadonlyMap<string, string>; requestCover: (book: Book) => void };
function Jacket({ book, covers }: { book: Book; covers: Covers }) {
  const url = covers.coverUrls.get(book.id);
  const ref = useCoverRequest(book, url, covers.requestCover);
  return (
    <span ref={ref} className="result-cover">
      <BookCover book={book} coverUrl={url} compact className="size-full rounded-[2px]" />
    </span>
  );
}
function section(book: Book, hit: SearchHit) {
  const i = Number(hit.passageId.split(".")[0]);
  // Some EPUBs use the ISBN as a prefix on every spine filename.
  return (
    getChapterTitleFromSpine(book, i)?.replace(/^97[89]\d{10}\s+/u, "") || "Chapter " + (i + 1)
  );
}
export function LibraryScope({ search: s }: { search: Search }) {
  const text = s.place.terms;
  return (
    <button
      type="button"
      className="library-scope"
      aria-keyshortcuts={s.inside ? undefined : "Meta+Shift+F Control+Shift+F"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        s.switchScope(!s.inside);
        if (!text || matchMedia("(pointer:fine)").matches)
          s.place.inputRef.current?.focus({ preventScroll: true });
        else s.place.inputRef.current?.blur();
      }}
    >
      {s.inside ? (
        <>
          <ChevronLeft size={17} />
          Search titles and authors
        </>
      ) : (
        <>
          <BookOpenText size={18} strokeWidth={1.7} />
          <span className="truncate">Search inside all books{text && <> for “{text}”</>}</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⇧⌘F" : "Ctrl Shift F"}</kbd>
          <ChevronRight size={16} className="ml-auto md:hidden" />
        </>
      )}
    </button>
  );
}

function orderedHits({ body, annotations }: Row, entries: Search["annotations"]) {
  // Merge only the prefixes needed for this page. Expanding can append
  // without placing an annotation ahead of an earlier unseen chapter.
  function position(hit: SearchHit) {
    const mark = entries?.get(hit.passageId);
    return mark
      ? ([mark.chapter ?? Infinity, mark.offset ?? Infinity] as const)
      : ([Number(hit.passageId.split(".")[0]), hit.start] as const);
  }
  return [...(body?.hits ?? []), ...(annotations?.hits ?? [])].sort((a, b) => {
    const [c, x] = position(a),
      [d, y] = position(b);
    return c - d || x - y;
  });
}
function Excerpts({
  search: s,
  row,
  preview = false,
}: {
  search: Search;
  row: Row;
  preview?: boolean;
}) {
  const { book, body, annotations } = row;
  const bodyCount = body?.passageCount ?? 0;
  const noteCount = annotations?.passageCount ?? 0;

  const limit = s.expanded.get(book.id) ?? 2;
  const visible = orderedHits(row, s.annotations).slice(0, limit);
  const remaining = bodyCount + noteCount - visible.length;
  return (
    <div className={preview ? "expanded-quotes" : "inline-quotes"}>
      {visible.map((hit, i) => {
        const annotation = s.annotations?.get(hit.passageId);
        const className = preview ? "preview-quote" : "match-excerpt";
        const label = annotation?.kind ?? section(book, hit);
        const previous = visible[i - 1];
        const repeated =
          !annotation &&
          previous &&
          !s.annotations?.has(previous.passageId) &&
          section(book, previous) === label;
        return (
          <button
            type="button"
            key={hit.passageId}
            className={className}
            data-source={annotation?.kind ?? "text"}
            disabled={s.pending}
            onFocus={() => s.select(book.id)}
            onClick={() => s.open(row, hit)}
          >
            {!repeated && <small>{label.replace(/^CHAPTER (\d+)\.$/, "Chapter $1")}</small>}
            <span>
              <Passage hit={hit} />
            </span>
          </button>
        );
      })}
      {(remaining > 0 || limit > 2) && (
        <div className="match-actions">
          {remaining > 0 && (
            <button
              type="button"
              disabled={s.pending}
              onClick={() => {
                s.select(book.id);
                s.expand(book.id, limit + 12);
              }}
            >
              <ChevronDown size={15} />{" "}
              {remaining > 12 ? "Show more" : "Show " + remaining + " more"}
            </button>
          )}
          {limit > 2 && (
            <button
              type="button"
              onClick={(e) => {
                const group = e.currentTarget.closest(preview ? "aside" : ".book-match");
                s.expand(book.id, 2);
                if (preview) group?.scrollTo(0, 0);
                else group?.scrollIntoView({ block: "start" });
              }}
            >
              <ChevronUp size={15} /> Show less
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function LibraryResults({ search: s, covers }: { search: Search; covers: Covers }) {
  const { current, rows, peek } = s;
  const mobile = useIsMobile();
  const hover = useRef<number | undefined>(undefined);
  function stop() {
    clearTimeout(hover.current);
  }
  useEffect(() => () => clearTimeout(hover.current), [rows]);
  // A common word can match the whole library. Mount only the first
  // screenful and a buffer. Arrow keys can still jump to any book.
  const more = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState({ rows, limit: 12 });
  if (page.rows !== rows) setPage({ rows, limit: 12 });
  const limit = Math.max(page.limit, s.at + 1);
  useEffect(() => {
    const edge = more.current;
    if (!edge || limit >= rows.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setPage({ rows, limit: limit + 12 });
      },
      { rootMargin: "600px" },
    );
    observer.observe(edge);
    return () => observer.disconnect();
  }, [rows, limit]);
  const status = !s.inside
    ? null
    : s.error
      ? "Some books couldn’t be searched"
      : s.indexing
        ? "Indexing books…"
        : s.count < s.byId.size
          ? s.count + (s.count === 1 ? " book downloaded" : " books downloaded")
          : null;
  return (
    <section
      className="library-find"
      data-inside={s.inside || undefined}
      aria-label="Library matches"
      aria-busy={s.pending}
      data-indexed={s.count}
      data-indexing={s.indexing}
    >
      {peek && (
        <PassageSheet<SearchHit>
          initial={peek.hit}
          title={peek.row.book.title}
          subtitle={(hit) =>
            peek.annotation?.kind ??
            section(peek.row.book, hit).replace(/^CHAPTER (\d+)\.$/, "Chapter $1")
          }
          load={async (hit) => {
            if (peek.annotation && !peek.annotation.quote) return;
            return s.preview({
              documentId: peek.row.book.id,
              revision: peek.row.book.sourceFileId,
              query: s.term,
              caseSensitive: s.exact,
              partial: s.partial,
              passageId: hit.passageId,
              anchor: peek.annotation?.quote
                ? {
                    text: peek.annotation.quote,
                    scope: peek.annotation.chapter + ".",
                    offset: peek.annotation.offset,
                  }
                : undefined,
            });
          }}
          fallback={(hit) => (
            <>
              {peek.annotation?.quote &&
                peek.annotation.kind === "Note" &&
                !peek.annotation.text.startsWith(peek.annotation.quote) && (
                  <span className="block mb-4">{peek.annotation.quote}</span>
                )}
              <Passage
                hit={
                  peek.annotation ? { ...hit, snippet: peek.annotation.text, snippetStart: 0 } : hit
                }
              />
            </>
          )}
          annotation={peek.annotation?.note}
          openLabel="Open in Reader"
          onOpen={
            peek.annotation && !peek.annotation.highlightId
              ? undefined
              : (hit) => s.jump(peek.row, hit)
          }
          onDismiss={s.dismiss}
        />
      )}
      <div>
        {(rows.length > 0 || status) && (
          <div className="find-summary" role="status">
            <span>
              <span>
                {rows.length} of {s.byId.size}
              </span>{" "}
              {s.byId.size === 1 ? "book" : "books"}
            </span>
            {status ? (
              <span>{status}</span>
            ) : s.inside && s.partial && rows.some((r) => r.body) ? (
              <span>Partial matches</span>
            ) : null}
          </div>
        )}
        <div className="book-results">
          {rows.slice(0, limit).map((row) => {
            const { book, body, annotations } = row;
            const count = (body?.passageCount ?? 0) + (annotations?.passageCount ?? 0);
            return (
              <div
                key={book.id}
                className="book-match"
                data-chosen={current === row || undefined}
                onPointerMove={(e) => {
                  if (e.pointerType !== "mouse" || (!e.movementX && !e.movementY)) return;
                  stop();
                  hover.current = window.setTimeout(() => s.select(book.id), 135);
                }}
                onPointerLeave={stop}
              >
                <button
                  type="button"
                  className="match-title"
                  data-book-result=""
                  aria-current={current === row}
                  disabled={s.pending}
                  onFocus={() => s.select(book.id)}
                  onClick={() => {
                    if (s.inside && !mobile) s.select(book.id);
                    else s.open(row, orderedHits(row, s.annotations)[0]);
                  }}
                >
                  <Jacket book={book} covers={covers} />
                  <span className="min-w-0 flex-1">
                    <span role="heading" aria-level={2}>
                      {book.title}
                    </span>
                    <small>
                      {s.inside
                        ? count.toLocaleString() + (count === 1 ? " result" : " results")
                        : book.author}
                      {book.archived ? " · Archive" : ""}
                    </small>
                  </span>
                </button>
                {s.inside && mobile && <Excerpts search={s} row={row} />}
              </div>
            );
          })}
          {limit < rows.length && <div ref={more} aria-hidden="true" />}
          {!s.pending && (!s.inside || !s.indexing) && !rows.length && (
            <div
              role="status"
              className="py-12 text-center text-sm text-muted-foreground break-words"
            >
              {s.inside ? "No passages match" : "No books match"} “{s.term}”.
            </div>
          )}
        </div>
      </div>
      {s.inside && !mobile && current && (
        <aside key={current.book.id}>
          <button className="preview-book" disabled={s.pending} onClick={() => s.open(current)}>
            <Jacket book={current.book} covers={covers} />
            <span>
              {current.book.title}
              <small>{current.book.author}</small>
            </span>
            <ArrowUpRight size={18} />
          </button>
          <Excerpts search={s} row={current} preview />
        </aside>
      )}
    </section>
  );
}
