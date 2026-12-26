import { useIsMobile } from "@/hooks/use-mobile";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { JournalViews } from "./JournalViews";
import { Cover, Icons, Rating } from "./Parts";
import { Detail } from "./Detail";
import { Timeline } from "./Timeline";
import { sources, shelfName, timelineFor, type Book } from "./snapshot";
import "./journal.css";

function Shelf({
  books,
  open,
  suggest,
}: {
  books: Book[];
  open: (book: Book) => void;
  suggest: (id?: string) => void;
}) {
  const [shelf, setShelf] = useState("");
  const [limit, setLimit] = useState(40);
  const shelves = new Map<string, number>();
  for (const b of books) if (b.shelf) shelves.set(b.shelf, (shelves.get(b.shelf) ?? 0) + 1);
  const statuses = [...new Set(books.map((b) => b.status))];
  const rows = books.filter((b) => !shelf || b.status === shelf || "gr:" + b.shelf === shelf);
  const first = rows[0]?.id;
  useEffect(() => suggest(first), [first, suggest]);
  return (
    <div className="jr-list">
      <label className="jr-filter">
        {shelf.startsWith("gr:") ? shelfName(shelf.slice(3)) : shelf || "All books"}{" "}
        <ChevronDown size={15} />
        <select
          aria-label="Reading status"
          value={shelf}
          onChange={(e) => {
            setShelf(e.target.value);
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
                {b.status === "On shelf" && b.shelf ? shelfName(b.shelf) : b.status}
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
  manage,
}: {
  books: Book[];
  text: string;
  manage: () => void;
}) {
  const [params] = useSearchParams();
  const tab = params.get("view") === "books" ? "Books" : "Timeline";
  const [filter, setFilter] = useState("");
  const phone = useIsMobile();
  const [suggestion, suggest] = useState<string>();
  const [chosen, choose] = useState<string>();
  const master = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const available = sources.filter(
    (s) => s === "Reader" || books.some((b) => b.sources.includes(s)),
  );
  const shared = books.some((b) => b.sources.length >= 3);
  const source = available.find((s) => s === filter);
  const group = shared && filter === "shared";
  const query = text.trim().toLowerCase();
  const matches = useMemo(
    () =>
      books
        .filter(
          (b) =>
            (!source || b.sources.includes(source)) &&
            (!group || b.sources.length >= 3) &&
            (!query || [b.title, b.author, b.review].some((s) => s.toLowerCase().includes(query))),
        )
        .sort((a, b) => b.last.localeCompare(a.last) || a.title.localeCompare(b.title)),
    [books, query, source, group],
  );
  const timeline = useMemo(
    () => (source && tab === "Timeline" ? matches.map((b) => timelineFor(b, source)) : matches),
    [matches, source, tab],
  );
  const selection = matches.find((b) => b.id === chosen);
  const preview = selection ?? (!phone ? matches.find((b) => b.id === suggestion) : undefined);
  function open(book: Book) {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    choose(book.id);
  }
  function close() {
    choose(undefined);
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : master.current)?.focus({
        preventScroll: true,
      }),
    );
  }
  return (
    <div className="jr" data-open={!!selection}>
      <div className="jr-layout">
        <div className="jr-master" ref={master} tabIndex={-1}>
          <div className="jr-controls">
            <JournalViews current={tab} />
            <label className="jr-source" title="Journal sources">
              <Icons list={source ? [source] : available} />
              <ChevronDown size={13} />
              <select
                aria-label="Sources"
                value={source ?? (group ? "shared" : "All sources")}
                onChange={(e) => {
                  if (e.target.value === "manage") return manage();
                  setFilter(e.target.value);
                  choose(undefined);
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
          {tab === "Books" ? (
            <Shelf key={filter + query} books={matches} open={open} suggest={suggest} />
          ) : (
            <Timeline
              key={filter + query}
              books={timeline}
              suggest={suggest}
              open={open}
              manage={manage}
              source={source}
              searching={!!query || group}
            />
          )}
        </div>
        {preview && (
          <Detail
            key={preview.id + String(!!selection)}
            book={preview}
            close={close}
            selected={!!selection}
          />
        )}
      </div>
    </div>
  );
}
