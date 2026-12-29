import { useEffectEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { usePlaceSearch } from "@/components/PlaceHeader";
import { enterReadingFullscreen } from "../reader/reading-fullscreen";
import { BookCover, useCoverRequest } from "./LibraryBooks";
import { useCatalog } from "./book-index";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import "./library-find.css";

interface Row {
  book: Book;
  body?: SearchGroup;
  titleMatch: boolean;
}
const none: SearchResults = { groups: [], matchedDocuments: 0, total: 0 };
const noBooks: Book[] = [];

export function useBookSearch(books: Book[] = noBooks, archive: boolean) {
  const { catalog, revision, indexing, count, error } = useCatalog();
  const { key } = useLocation();
  const [saved] = useState(() => catalog.lastSearch.get(key));
  useEffect(() => {
    catalog.lastSearch.delete(key);
  }, [key, catalog]);
  const place = usePlaceSearch(saved?.text);
  const [exact, setExact] = useState(saved?.exact ?? false);
  const [selected, select] = useState(saved?.selected);
  const [term, setTerm] = useState(saved?.text ?? "");
  const [draft, setDraft] = useState(place.terms);
  const navigate = useNavigate();
  if (draft !== place.terms) {
    setDraft(place.terms);
    if (!shouldWaitForMore(place.terms)) {
      setTerm(place.terms);
      select(undefined);
    }
  }
  if (place.search === null && exact) setExact(false);
  const queryKey = JSON.stringify([term, exact]);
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
    () => new Map(books.filter((b) => !archive || b.archived).map((b) => [b.id, b])),
    [books, archive],
  );
  useEffect(() => {
    if (!term) return;
    let current = true;
    const job = catalog.lookup(term, exact);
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
  }, [catalog, revision, term, exact, queryKey]);
  const pending = active && (response?.catalog !== catalog || response.queryKey !== queryKey);
  const result = response?.catalog === catalog ? response.result : none;
  const rows = useMemo(() => {
    if (!term) return [];
    const groups = new Map(result.groups.map((g) => [g.id, g]));
    const matches = titles.search(term, {
      mode: "substring",
      caseSensitive: exact,
      limit: books.length,
      perDocument: 0,
    });
    const found = new Map<string, Row>();
    function add(id: string, titleMatch: boolean) {
      const book = byId.get(id);
      if (!book || found.has(id)) return;
      const group = groups.get(id);
      const body = group?.revision === book.sourceFileId ? group : undefined;
      if (body || titleMatch) found.set(id, { book, body, titleMatch });
    }
    for (const g of matches.groups) add(g.id, true);
    for (const g of result.groups) add(g.id, false);
    return [...found.values()];
  }, [term, exact, result, titles, books, byId]);
  const at = Math.max(
    0,
    rows.findIndex((r) => r.book.id === selected),
  );
  const current = rows[at];
  function open(row: Row, hit?: SearchHit) {
    if (pending || !term) return;
    const book = row.book;
    const query = hit?.snippet.slice(hit.start - hit.snippetStart, hit.end - hit.snippetStart);
    const readerFind =
      hit && query
        ? {
            query,
            caseSensitive: exact,
            chapterIndex: Number(hit.passageId.split(".")[0]),
            start: hit.start,
            end: hit.end,
          }
        : undefined;
    catalog.lastSearch.clear();
    catalog.lastSearch.set(key, { text: term, exact, selected: book.id });
    enterReadingFullscreen();
    beginReaderTrace({ bookId: book.id, bookTitle: book.title, source: "library-search" });
    void navigate(readerPath(book.id, book.title), {
      state: { readerFind, fromLibrarySearch: true },
    });
  }
  function submit() {
    if (term !== place.terms) {
      select(undefined);
      setTerm(place.terms);
      return;
    }
    if (pending) submitted.current = queryKey;
    else if (current) open(current, current.titleMatch ? undefined : current.body?.hits[0]);
  }
  const openCurrent = useEffectEvent(() => {
    if (current) open(current, current.titleMatch ? undefined : current.body?.hits[0]);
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
    row.closest(".book-match")?.scrollIntoView({ block: "nearest" });
  }, [pending, returningTo, selected, place.inputRef, place.terms, term]);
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
    error: error || response?.failed,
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
  return getChapterTitleFromSpine(book, i) || "Chapter " + (i + 1);
}
export function LibraryResults({ search: s, covers }: { search: Search; covers: Covers }) {
  const { current, rows } = s;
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
  const status = s.error
    ? "Some books couldn’t be searched"
    : s.indexing
      ? "Indexing books…"
      : s.count < s.byId.size
        ? s.count + " books on this device"
        : null;
  return (
    <section
      className="library-find"
      aria-label="Library matches"
      aria-busy={s.pending}
      data-indexed={s.count}
      data-indexing={s.indexing}
    >
      <div>
        <div className="find-summary" role="status">
          <span>
            <span>
              {rows.length} of {s.byId.size}
            </span>{" "}
            {s.byId.size === 1 ? "book" : "books"}
          </span>
          {status ? (
            <span>{status}</span>
          ) : s.partial && rows.some((r) => r.body) ? (
            <span>Partial matches</span>
          ) : null}
        </div>
        <div className="book-results">
          {rows.slice(0, limit).map((row) => {
            const { book, body, titleMatch } = row;
            const hit = body?.hits[0];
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
                  onClick={() => s.open(row, titleMatch ? undefined : hit)}
                >
                  <Jacket book={book} covers={covers} />
                  <span className="min-w-0 flex-1">
                    <span role="heading" aria-level={2}>
                      {book.title}
                    </span>
                    <small>
                      {book.author}
                      {book.archived ? " · Archive" : ""}
                    </small>
                  </span>
                  {body && body.total > 1 && (
                    <span className="tabular-nums" aria-label={body.total + " matches"}>
                      {body.total.toLocaleString()}
                    </span>
                  )}
                </button>
                {hit && (
                  <button
                    type="button"
                    className="match-excerpt"
                    disabled={s.pending}
                    onFocus={() => s.select(book.id)}
                    onClick={() => s.open(row, hit)}
                  >
                    <span className="line-clamp-3">
                      <Passage hit={hit} />
                    </span>
                    <small>
                      {section(book, hit)} <ChevronRight size={13} />
                    </small>
                  </button>
                )}
              </div>
            );
          })}
          {limit < rows.length && <div ref={more} aria-hidden="true" />}
          {!s.pending && !s.indexing && !rows.length && (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No books match “{s.term}”.
            </div>
          )}
        </div>
      </div>
      {current && (
        <aside key={current.book.id}>
          <button className="preview-book" disabled={s.pending} onClick={() => s.open(current)}>
            <Jacket book={current.book} covers={covers} />
            <span>
              {current.book.title}
              <small>{current.book.author}</small>
            </span>
            <ArrowUpRight size={18} />
          </button>
          {current.body?.hits.map((hit) => (
            <button
              key={hit.passageId + ":" + hit.start}
              disabled={s.pending}
              className="preview-quote"
              onClick={() => s.open(current, hit)}
            >
              <small>{section(current.book, hit)}</small>
              <Passage hit={hit} />
            </button>
          ))}
        </aside>
      )}
    </section>
  );
}
