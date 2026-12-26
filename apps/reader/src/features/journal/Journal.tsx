import { ReadingEvidence } from "./ReadingEvidence";
import { JournalViews } from "./JournalViews";
import { Link, useSearchParams } from "react-router-dom";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Star,
} from "lucide-react";
import {
  sources,
  shelfName,
  timelineFor,
  type Book,
  type Snapshot,
  type Source,
  type Mark,
} from "./snapshot";
import "./journal.css";

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const monthName = (key: string) =>
  new Date(key + "-01T12:00").toLocaleString("en", { month: "long" });
const shortDate = (date: string, year = false) =>
  date
    ? new Date(date + "T12:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: year ? "numeric" : undefined,
      })
    : "Undated";
const newest = (a: Book, b: Book) =>
  b.last.localeCompare(a.last) || a.title.localeCompare(b.title);
const highlights = (b: Book, source?: Source) =>
  b.marks.filter(
    (m) => m.kind === "highlight" && (!source || m.source === source),
  ).length;
function Cover({ book: b }: { book: Book }) {
  return b.cover ? (
    <img className="jr-cover" src={b.cover} alt="" loading="lazy" />
  ) : (
    <div className="jr-cover jr-cloth" aria-hidden>
      <BookOpen size={15} />
      <span>{b.title}</span>
    </div>
  );
}
function Icons({
  icons,
  list,
}: {
  icons: Snapshot["icons"];
  list: readonly Source[];
}) {
  return (
    <span className="jr-icons">
      {list.map((name) => (
        <img key={name} src={icons[name]} alt={name} title={name} />
      ))}
    </span>
  );
}
function Passage({ mark: m }: { mark: Mark }) {
  return (
    <div className="jr-passage" data-ink={m.color}>
      {m.text && <blockquote>{m.text}</blockquote>}
      {m.note && <p>{m.note}</p>}
      {m.kind === "bookmark" && <span>Bookmark</span>}
      <small>
        {[
          m.source,
          shortDate(m.date, true),
          m.chapter,
          m.reference ? "Reference only" : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
    </div>
  );
}
function Detail({
  book: b,
  icons,
  close,
}: {
  book: Book;
  icons: Snapshot["icons"];
  close: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState("All");
  const [limit, setLimit] = useState(10);
  const marks = b.marks.filter(
    (m) =>
      filter === "All" || (filter === "Notes" ? m.note : m.source === filter),
  );
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
    if (window.matchMedia("(max-width: 819px)").matches)
      ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <aside
      tabIndex={-1}
      ref={ref}
      aria-label="Book details"
      className="jr-detail"
    >
      <button className="jr-back" onClick={close}>
        <ArrowLeft size={18} /> Journal
      </button>
      <div className="jr-lead">
        <Cover book={b} />
        <div>
          <small>
            {b.status}
            {b.finish && b.status === "Finished"
              ? " · " + shortDate(b.finish, true)
              : ""}
          </small>
          <h2>{b.title}</h2>
          <p>{b.author}</p>
          {b.stars !== null && (
            <span className="jr-stars" aria-label={b.stars + " out of 5 stars"}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i}>
                  <Star size={14} fill="currentColor" />
                  <span
                    style={{
                      width: Math.max(0, Math.min(1, b.stars! - i)) * 100 + "%",
                    }}
                  >
                    <Star size={14} fill="currentColor" />
                  </span>
                </span>
              ))}
              {b.stars}
            </span>
          )}
        </div>
      </div>
      {b.shelf && (
        <div className="jr-membership">
          <Icons icons={icons} list={["Goodreads"]} /> {shelfName(b.shelf)}
        </div>
      )}
      {b.readerId && (
        <Link
          onClick={() => enterReadingFullscreen()}
          className="jr-read"
          to={"/reader/" + encodeURIComponent(b.readerId)}
        >
          <BookOpen size={15} /> Open in Reader
        </Link>
      )}
      {b.review && (
        <div className="jr-review">
          <h3>
            <Icons icons={icons} list={["Goodreads"]} /> Your review
          </h3>
          <p>{b.review}</p>
        </div>
      )}
      <div className="jr-journey">
        <h3>Reading history</h3>
        {b.recalledFinish && (
          <p className="jr-hint">
            You remember finishing this book.{!b.finish && " Date unknown."}
          </p>
        )}
        <ReadingEvidence book={b} />
        {[...b.events]
          .sort(
            (a, c) =>
              Number(!a.date) - Number(!c.date) ||
              a.date.localeCompare(c.date) ||
              Number(c.detail.startsWith("Borrowed")) -
                Number(a.detail.startsWith("Borrowed")),
          )
          .map((e, i) => (
            <div key={i} className="jr-event">
              <Icons icons={icons} list={[e.source]} />
              <div>
                {e.detail}
                {e.extra && <small>{e.extra}</small>}
              </div>
              <small>{e.date && shortDate(e.date, true)}</small>
            </div>
          ))}
        {b.status === "Loan only" && (
          <p className="jr-hint">
            No reading activity recorded. This loan stays off your timeline.
          </p>
        )}
        {b.events.some(
          (e) =>
            e.detail === "Borrowed ebook" || e.detail === "Borrowed audiobook",
        ) &&
          !b.events.some(
            (e) =>
              e.source === "Libby" &&
              (e.detail.startsWith("Started") ||
                e.detail.startsWith("Consulted")),
          ) &&
          b.status !== "Loan only" && (
            <p className="jr-hint">Libby has no reading time for this title.</p>
          )}
      </div>
      {b.marks.length > 0 && (
        <section>
          <h3>
            Passages & notes <small>{b.marks.length}</small>
          </h3>
          <div className="jr-tabs">
            {[
              "All",
              ...new Set(b.marks.map((m) => m.source)),
              ...(b.marks.some((m) => m.note) ? ["Notes"] : []),
            ].map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setLimit(10);
                }}
              >
                {f}
              </button>
            ))}
          </div>
          {marks.slice(0, limit).map((m, i) => (
            <Passage key={i} mark={m} />
          ))}
          {marks.length > limit && (
            <button className="jr-more" onClick={() => setLimit(limit + 25)}>
              Show more
            </button>
          )}
        </section>
      )}
    </aside>
  );
}
function Year({
  books,
  years,
  year,
  month,
  change,
  select,
}: {
  books: Book[];
  years: string[];
  year: string;
  month: string;
  change: (s: string) => void;
  select: (s: string) => void;
}) {
  const all = new Set(
    books.flatMap((b) => b.active.filter((d) => d.startsWith(year))),
  );
  const counts = months.map(
    (_, i) =>
      [...all].filter((day) => Number(day.slice(5, 7)) === i + 1).length,
  );
  const peak = Math.max(...counts, 1);
  const pos = years.indexOf(year);
  const key = month || year;
  // A reread can have a finish in two years. Count the work once per period.
  const finished = books.filter((b) =>
    b.events.some((e) => e.date.startsWith(key) && e.finish),
  ).length;
  const total = books.reduce(
    (n, b) =>
      n +
      b.marks.filter(
        (m) => m.kind === "highlight" && !m.reference && m.date.startsWith(key),
      ).length,
    0,
  );
  return (
    <section className="jr-year">
      <div>
        <label>
          {year}
          <ChevronDown size={15} />
          <select
            aria-label="Year"
            value={year}
            onChange={(e) => change(e.target.value)}
          >
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <div>
          <button
            aria-label="Previous year"
            onClick={() => change(years[pos + 1])}
            disabled={pos === years.length - 1}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            aria-label="Next year"
            onClick={() => change(years[pos - 1])}
            disabled={pos <= 0}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div
        className="jr-chart"
        role="group"
        aria-label="Days with recorded activity"
      >
        {months.map((name, i) => {
          const id = year + "-" + String(i + 1).padStart(2, "0");
          const label = name + " · " + counts[i] + " active days";
          return (
            <button
              key={id}
              disabled={!counts[i]}
              title={label}
              aria-label={label}
              aria-pressed={month === id}
              onClick={() => select(id === month ? "" : id)}
            >
              <span
                style={{
                  height: counts[i] ? Math.max(5, (counts[i] / peak) * 54) : 3,
                }}
              />
              {name}
            </button>
          );
        })}
      </div>
      <p aria-live="polite">
        {[...all].filter((d) => d.startsWith(key)).length} recorded days{" "}
        <i>·</i> {finished} finished <i>·</i> {total} highlights
      </p>
    </section>
  );
}

export function Journal({
  data,
  text,
  manage,
}: {
  data: Snapshot;
  text: string;
  manage: () => void;
}) {
  const { icons } = data;
  const [params] = useSearchParams();
  const tab = params.get("view") === "books" ? "Books" : "Timeline";

  const [source, setSource] = useState("All sources");
  const [shelf, setShelf] = useState("All books");
  const [selectedMonth, setMonth] = useState("");
  const [chosen, setSelection] = useState<string>();
  const selection = chosen
    ? data.books.find((b) => b.id === chosen)
    : undefined;
  const memberships = useMemo(
    () =>
      [
        ...new Set(data.books.flatMap((b) => (b.shelf ? [b.shelf] : []))),
      ].sort(),
    [data.books],
  );
  const [limit, setLimit] = useState(40);
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const q = text.trim().toLowerCase();
  const query = (s: string) => s.toLowerCase().includes(q);
  const sorted = useMemo(() => [...data.books].sort(newest), [data]);
  const selectedSource = sources.find((s) => s === source);
  const matches = sorted.filter(
    (b) =>
      source === "All sources" ||
      (source === "shared"
        ? b.sources.length >= 3
        : b.sources.some((s) => s === source)),
  );
  const books =
    tab === "Timeline" && selectedSource
      ? matches.map((b) => timelineFor(b, selectedSource))
      : matches;
  const years = [
    ...new Set(books.flatMap((b) => b.active.map((d) => d.slice(0, 4)))),
  ]
    .sort()
    .reverse();
  const [chosenYear, setYear] = useState<string>();
  const year = chosenYear && years.includes(chosenYear) ? chosenYear : years[0];
  const month =
    selectedMonth &&
    selectedMonth.startsWith(year) &&
    books.some((b) => b.active.some((d) => d.startsWith(selectedMonth)))
      ? selectedMonth
      : "";
  const reset = () => {
    setSelection(undefined);
    setLimit(40);
    list.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    reset();
  }, [text, tab]);
  useEffect(() => {
    if (
      shelf !== "All books" &&
      (shelf.startsWith("gr:")
        ? !memberships.includes(shelf.slice(3))
        : !data.books.some((b) => b.status === shelf))
    )
      setShelf("All books");
    if (source !== "All sources" && !books.length) setSource("All sources");
  }, [data, shelf, memberships, books.length, source]);
  const close = () => {
    setSelection(undefined);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  };
  const match = (b: Book) => query(b.title) || query(b.author);
  const rows: { book: Book; when: string }[] = [];
  for (const b of books) {
    if (tab === "Books") {
      if (
        (shelf === "All books" ||
          shelf === b.status ||
          (b.shelf && shelf === "gr:" + b.shelf)) &&
        (match(b) || query(b.review))
      )
        rows.push({ book: b, when: b.last });
    } else if (match(b)) {
      // Show the most recent activity for a work once in each selected period.
      const when = [...b.active]
        .reverse()
        .find((d) => d.startsWith(q ? "" : month || year));
      if (when) rows.push({ book: b, when });
    }
  }
  rows.sort((a, b) => b.when.localeCompare(a.when));
  const shown = rows.slice(0, limit);
  const preview =
    selection ?? data.books.find((b) => b.id === shown[0]?.book.id);
  const statuses = [...new Set(sorted.map((b) => b.status))];
  return (
    <div
      className="jr"
      data-open={!!selection}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (selection) close();
        }
      }}
    >
      <div className="jr-layout">
        <div className="jr-master">
          <div className="jr-controls">
            <JournalViews current={tab} />
            <label className="jr-source" title="Journal sources">
              <Icons
                icons={icons}
                list={sources.filter(
                  (s) =>
                    (source === "shared" ||
                      source.startsWith("All") ||
                      source === s) &&
                    (s === "Reader" ||
                      data.books.some((b) => b.sources.includes(s))),
                )}
              />
              <ChevronDown size={13} />
              <select
                aria-label="Sources"
                value={source}
                onChange={(e) => {
                  if (e.target.value === "manage") {
                    manage();
                    return;
                  }
                  setSource(e.target.value);
                  setMonth("");
                  setShelf("All books");
                  setYear(undefined);
                  reset();
                }}
              >
                <option>All sources</option>
                {sources
                  .filter((s) => data.books.some((b) => b.sources.includes(s)))
                  .map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                {data.books.some((b) => b.sources.length >= 3) && (
                  <option value="shared">Three or more sources</option>
                )}
                <option value="manage">Manage history…</option>
              </select>
            </label>
          </div>
          <div className="jr-list" ref={list}>
            {tab === "Timeline" && !q && year && (
              <Year
                books={books}
                years={years}
                year={year}
                month={month}
                change={(y) => {
                  setYear(y);
                  setMonth("");
                  reset();
                }}
                select={(m) => {
                  setMonth(m);
                  reset();
                }}
              />
            )}
            {tab === "Books" && (
              <label className="jr-filter">
                {shelf.startsWith("gr:") ? shelfName(shelf.slice(3)) : shelf}{" "}
                <ChevronDown size={15} />
                <select
                  aria-label="Reading status"
                  value={shelf}
                  onChange={(e) => {
                    setShelf(e.target.value);
                    reset();
                  }}
                >
                  <option>All books</option>
                  <optgroup label="Reading status">
                    {statuses.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </optgroup>
                  {!!memberships.length && (
                    <optgroup label="Goodreads shelves">
                      {memberships.map((s) => (
                        <option key={s} value={"gr:" + s}>
                          {shelfName(s)} (
                          {sorted.filter((b) => b.shelf === s).length})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
            )}
            {tab !== "Timeline" && (
              <small className="jr-count">
                {rows.length.toLocaleString()}{" "}
                {rows.length === 1 ? "book" : "books"}
              </small>
            )}
            {shown.map(({ book: b, when }, idx) => {
              const date = when.slice(0, 7);
              const prev = shown[idx - 1]?.when.slice(0, 7);
              const n =
                tab === "Timeline"
                  ? b.marks.filter(
                      (m) =>
                        m.kind === "highlight" &&
                        !!m.date &&
                        !m.reference &&
                        m.date.startsWith(q ? "" : month || year),
                    ).length
                  : highlights(b, selectedSource);
              return (
                <div key={b.id + "-" + idx}>
                  {date !== prev && date && tab !== "Books" && (
                    <h3 className="jr-month">
                      {monthName(date)}
                      {q ? " " + date.slice(0, 4) : ""}
                    </h3>
                  )}
                  <button
                    className="jr-item"
                    aria-pressed={preview?.id === b.id}
                    onClick={(e) => {
                      opener.current = e.currentTarget;
                      setSelection(b.id);
                    }}
                  >
                    <Cover book={b} />
                    <div>
                      <strong>{b.title}</strong>
                      <small>{b.author}</small>
                      <div className="jr-meta">
                        <Icons icons={icons} list={b.sources} />
                        <span>
                          {tab === "Timeline" &&
                          b.recalledFinish &&
                          !b.finish &&
                          b.status === "Finished"
                            ? "Finish undated"
                            : b.status === "On shelf" && b.shelf
                              ? shelfName(b.shelf)
                              : b.status}
                        </span>
                        {b.stars !== null && (
                          <span>
                            <Star size={12} fill="currentColor" />
                            {b.stars}
                          </span>
                        )}
                        {selectedSource === "Kindle" &&
                          tab === "Books" &&
                          !n &&
                          !b.days.Kindle.length &&
                          !b.kindle?.timers?.length &&
                          !b.kindle?.lookups && <span>Sent only</span>}
                        {n > 0 && (
                          <span>
                            {n} {n === 1 ? "highlight" : "highlights"}
                          </span>
                        )}
                      </div>
                      {tab === "Timeline" &&
                        b.review &&
                        b.events.some(
                          (e) =>
                            e.finish &&
                            e.date.startsWith(q ? date : month || year),
                        ) && <p>{b.review}</p>}
                    </div>
                    {tab === "Timeline" && <time>{shortDate(when)}</time>}
                  </button>
                </div>
              );
            })}
            {!shown.length &&
            !q &&
            tab === "Timeline" &&
            source === "Kindle" &&
            !years.length ? (
              <div className="jr-empty">
                <h2>No Kindle dates yet</h2>
                <p>Open Books to see your transfers and highlights.</p>
              </div>
            ) : !shown.length &&
              !q &&
              tab === "Timeline" &&
              source === "All sources" ? (
              <div className="jr-empty">
                <h2>Your reading timeline</h2>
                <p>
                  Reading sessions, finished books and passages will appear
                  here.
                </p>
                <button className="jr-more" onClick={manage}>
                  Import history
                </button>
              </div>
            ) : (
              !shown.length && (
                <p className="jr-empty">No matches in this view.</p>
              )
            )}
            {limit < rows.length && (
              <button className="jr-more" onClick={() => setLimit(limit + 40)}>
                Show more
              </button>
            )}
          </div>
        </div>
        {preview && (
          <Detail
            key={String(!!selection) + preview.id}
            book={preview}
            icons={icons}
            close={close}
          />
        )}
      </div>
    </div>
  );
}
