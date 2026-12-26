import { bookSlug } from "@/lib/book-url";
import { useViewParams } from "@/hooks/use-view-params";
import { ReadingSessions } from "../reading-sessions/ReadingSessions";
import type { journalRecords } from "@/data/journal";
import { useIsMobile } from "@/hooks/use-mobile";
import { ChevronDown } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { JournalViews } from "./JournalViews";
import { Cover, Icons, Rating } from "./Parts";
import { Detail } from "./Detail";
import { Timeline } from "./Timeline";
import {
  readingLabel,
  sources,
  sourceKey,
  shelfName,
  timelineFor,
  type Book,
  type Source,
} from "./snapshot";
import "./journal.css";

function SourceIcons({ list }: { list: readonly Source[] }) {
  return (
    <>
      <Icons list={list.slice(0, 3)} />
      {list.length > 3 && <small>+{list.length - 3}</small>}
    </>
  );
}

function Shelf({
  books,
  open,
  suggest,
}: {
  books: Book[];
  open: (book: Book) => void;
  suggest: (id?: string) => void;
}) {
  const { params, update } = useViewParams();
  const shelf = params.get("shelf") ?? "";
  const [limit, setLimit] = useState(40);
  const shelves = new Map<string, number>();
  for (const b of books) if (b.shelf) shelves.set(b.shelf, (shelves.get(b.shelf) ?? 0) + 1);
  const statuses = [...new Set(books.map((b) => b.status))];
  const rows = books.filter((b) => !shelf || b.status === shelf || "gr:" + b.shelf === shelf);
  const first = rows[0]?.id;
  useLayoutEffect(() => suggest(first), [first, suggest]);
  return (
    <div className="jr-list">
      <label className="jr-filter">
        {shelf.startsWith("gr:") ? shelfName(shelf.slice(3)) : shelf || "All books"}{" "}
        <ChevronDown size={15} />
        <select
          aria-label="Reading status"
          value={shelf}
          onChange={(e) => {
            update({ shelf: e.target.value, book: null, passages: null, show: null });
            setLimit(40);
          }}
        >
          <option value="">All books</option>
          <optgroup label="Reading status">
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </optgroup>
          {!!shelves.size && (
            <optgroup label="Goodreads shelves">
              {[...shelves.keys()].sort().map((s) => (
                <option key={s} value={"gr:" + s}>
                  {shelfName(s)} ({shelves.get(s)})
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <small className="jr-count">
        {rows.length.toLocaleString()} {rows.length === 1 ? "book" : "books"}
      </small>
      {rows.slice(0, limit).map((b) => {
        const count = b.marks.filter((m) => m.kind === "highlight").length;
        return (
          <button className="jr-item" key={b.id} onClick={() => open(b)}>
            <Cover book={b} />
            <span className="jr-info">
              <strong>{b.title}</strong>
              <small>{b.author}</small>
              <span className="jr-meta">
                <Icons list={b.sources} />
                {b.status === "On shelf" && b.shelf ? shelfName(b.shelf) : readingLabel(b)}
                {count > 0 && (
                  <span>
                    {count} {count === 1 ? "highlight" : "highlights"}
                  </span>
                )}
              </span>
            </span>
            <Rating book={b} />
          </button>
        );
      })}
      {!rows.length && <p className="jr-empty">No matches in this view.</p>}
      {limit < rows.length && (
        <button className="jr-more" onClick={() => setLimit(limit + 40)}>
          Show more
        </button>
      )}
    </div>
  );
}

export function Journal({
  books,
  text,
  records,
  ready,
  manage,
}: {
  books: Book[];
  text: string;
  records: Awaited<ReturnType<typeof journalRecords>> | undefined;
  ready: boolean;
  manage: () => void;
}) {
  const { params, update } = useViewParams();
  const navigate = useNavigate();
  const location = useLocation();
  const statistics = location.pathname.replace(/\/$/, "") === "/reading-sessions";
  const tab = statistics ? "Statistics" : params.get("view") === "books" ? "Books" : "Timeline";
  const filter = params.get("source") ?? "";
  const phone = useIsMobile();
  const [suggestion, suggest] = useState<string>();
  const master = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const available = sources.filter(
    (s) => s === "Reader" || books.some((b) => b.sources.includes(s)),
  );
  const shared = books.some((b) => b.sources.length >= 3);
  const source = available.find((s) => sourceKey(s) === filter);
  const group = shared && filter === "shared";
  const query = text.trim().toLowerCase();
  const matches = useMemo(
    () =>
      books
        .filter(
          (b) =>
            (!source || b.sources.includes(source)) &&
            (!group || b.sources.length >= 3) &&
            (!query ||
              [b.title, b.author, b.review, ...(b.playTitles ?? [])].some((s) =>
                s.toLowerCase().includes(query),
              )),
        )
        .sort((a, b) => b.last.localeCompare(a.last) || a.title.localeCompare(b.title)),
    [books, query, source, group],
  );
  const timeline = useMemo(
    () => (source && tab === "Timeline" ? matches.map((b) => timelineFor(b, source)) : matches),
    [matches, source, tab],
  );
  const slug = params.get("book");
  const selection = useMemo(
    () => (slug ? matches.find((b) => bookSlug(b.id, b.title) === slug) : undefined),
    [slug, matches],
  );
  const hasSelection = !!selection;
  const preview = selection ?? (!phone ? matches.find((b) => b.id === suggestion) : undefined);
  const paged = !phone && tab === "Timeline";
  const layout = useRef<HTMLDivElement>(null);
  // A tall column scrolls until its last row reaches the viewport bottom.
  // A shorter column stays at the top while the other side continues.
  useLayoutEffect(() => {
    if (!paged || !layout.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries)
        (entry.target as HTMLElement).style.setProperty(
          "--column-height",
          entry.borderBoxSize[0].blockSize + "px",
        );
    });
    for (const column of layout.current.children) observer.observe(column);
    return () => observer.disconnect();
  }, [paged, preview?.id, hasSelection]);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, query, filter]);
  function open(book: Book) {
    if (paged) window.scrollTo(0, 0);
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    update(
      { book: bookSlug(book.id, book.title), passages: null, show: null },
      {
        replace: !!selection,
        state: { fromJournal: selection ? location.state?.fromJournal : true },
      },
    );
  }
  function close() {
    if (location.state?.fromJournal) void navigate(-1);
    else update({ book: null, passages: null, show: null });
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : master.current)?.focus({
        preventScroll: true,
      }),
    );
  }
  const controls = (
    <div className="jr-controls">
      <JournalViews current={tab} />
      <label className="jr-source" title="Journal sources">
        <SourceIcons list={source ? [source] : available} />
        <ChevronDown size={13} />
        <select
          aria-label="Sources"
          value={source ?? (group ? "shared" : "All sources")}
          onChange={(e) => {
            if (e.target.value === "manage") return manage();
            update({
              source: e.target.value === "All sources" ? null : sourceKey(e.target.value),
              book: null,
              passages: null,
              show: null,
              month: null,
              panel: null,
              calendar: null,
              review: null,
              shelf: null,
              day: null,
            });
          }}
        >
          <option value="All sources">All sources</option>
          {available.map((s) => (
            <option key={s}>{s}</option>
          ))}
          {shared && <option value="shared">Three or more sources</option>}
          <option value="manage">Manage history…</option>
        </select>
      </label>
    </div>
  );
  return (
    <>
      <div
        className={statistics ? "jr jr-statistics" : "jr"}
        data-open={!!selection}
        data-paged={paged}
      >
        <div className="jr-layout" ref={layout}>
          <div className="jr-master" ref={master} tabIndex={-1}>
            {controls}
            {!ready || statistics ? null : tab === "Books" ? (
              <Shelf key={filter + query} books={matches} open={open} suggest={suggest} />
            ) : (
              <Timeline
                key={filter + query}
                books={timeline}
                phone={phone}
                suggest={suggest}
                open={open}
                manage={manage}
                source={source}
                searching={!!query || group}
              />
            )}
          </div>
          {!statistics && preview && (
            <Detail
              key={preview.id}
              book={preview}
              close={close}
              selected={!!selection}
              paged={paged}
            />
          )}
        </div>
      </div>
      {statistics && ready && records && (
        <ReadingSessions
          records={records}
          works={matches}
          source={source}
          filtered={!!(query || group)}
        />
      )}
    </>
  );
}
