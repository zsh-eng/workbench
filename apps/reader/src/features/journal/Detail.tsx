import { useEarlierIndex } from "../earlier/store";
import { ReviewHighlight } from "../earlier/Earlier";
import { readerPath, bookSlug } from "@/lib/book-url";
import { useViewParams } from "@/hooks/use-view-params";
import { useEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useImageLightbox } from "@workbench/elements/lightbox";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";
import { Cover, Icons, Rating, shortDate } from "./Parts";
import { ReadingEvidence } from "./ReadingEvidence";
import { duration, readingLabel, sources, sourceKey, type Book, type Mark } from "./snapshot";

function exact(ms: number) {
  const seconds = Math.round(ms / 1000);
  return (
    [Math.floor(seconds / 3600) + "h", (Math.floor(seconds / 60) % 60) + "m", (seconds % 60) + "s"]
      .filter((t) => !t.startsWith("0"))
      .join(" ") || "<1s"
  );
}
function RecordedTime({ book }: { book: Book }) {
  const total = Object.values(book.time).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return (
    <details className="jr-time">
      <summary>
        Recorded time <strong>{duration(total / 60000)}</strong>
        <ChevronDown size={16} />
      </summary>
      {(["Kindle", "Libby", "Reader"] as const).map(
        (s) =>
          book.time[s] > 0 && (
            <div className="jr-event" key={s}>
              <Icons list={[s]} />
              <div>
                {s}
                <small>
                  {s === "Reader"
                    ? "Active reading"
                    : s === "Libby"
                      ? "Ebook loans"
                      : book.kindle?.timers?.length
                        ? "Longest device total"
                        : "Recorded days"}
                </small>
              </div>
              <span>{exact(book.time[s])}</span>
            </div>
          ),
      )}
    </details>
  );
}

function Passages({ book, day, close }: { book: Book; day: string | null; close: () => void }) {
  const { params, update } = useViewParams();
  const [limit, setLimit] = useState(25);
  const { editions } = useEarlierIndex();
  const links = new Map<string, { bookId: string; highlightId?: string } | null>();
  function link(id: string, bookId: string, highlightId?: string) {
    if (links.get(id)?.bookId === book.readerId && book.readerId) return;
    links.set(id, links.has(id) && bookId !== book.readerId ? null : { bookId, highlightId });
  }
  for (const edition of editions.values()) {
    if (edition.separate) continue;
    for (const p of edition.passages)
      for (const mark of p.marks) link(mark.id, edition.bookId, p.highlight.id);
    for (const { mark } of edition.review) link(mark.id, edition.bookId);
  }
  const matching = book.marks.filter((m) => day === null || m.date === day);
  const tabs = [
    "All",
    ...new Set(matching.map((m) => m.source)),
    ...(matching.some((m) => m.note) ? ["Notes"] : []),
  ];
  const filter = tabs.find((tab) => sourceKey(tab) === params.get("show")) ?? "All";
  const marks = matching.filter(
    (m) => filter === "All" || (filter === "Notes" ? m.note : m.source === filter),
  );
  return (
    <>
      <button className="jr-back" onClick={close} autoFocus>
        <ChevronLeft size={16} />
        Book
      </button>
      <h2>{book.title}</h2>
      <h3>
        {day !== null ? shortDate(day, true) : "Highlights & notes"} <small>{marks.length}</small>
      </h3>
      <div className="jr-tabs">
        {tabs.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => {
              update({ show: f === "All" ? null : sourceKey(f) });
              setLimit(25);
            }}
          >
            {f}
          </button>
        ))}
      </div>
      {marks.slice(0, limit).map((m, i) => {
        const target = m.importedId ? links.get(m.importedId) : undefined;
        return (
          <div
            className="jr-passage"
            key={i}
            data-ink={m.source === "Reader" ? m.color : undefined}
          >
            {m.text && <blockquote>{m.text}</blockquote>}
            {m.note && <p>{m.note}</p>}
            {m.kind === "bookmark" && <span>Bookmark</span>}
            <small
              title={
                m.modifiedAt
                  ? "Last modified " + new Date(m.modifiedAt).toLocaleString()
                  : undefined
              }
            >
              <Icons list={[m.source]} />
              {[m.source, shortDate(m.date, true), m.chapter, m.reference ? "Reference only" : ""]
                .filter(Boolean)
                .join(" · ")}
              {target &&
                (target.highlightId ? (
                  <Link
                    className="ml-auto shrink-0"
                    aria-label={"Open at: " + m.text}
                    to={
                      readerPath(target.bookId, book.title) +
                      "?highlight=" +
                      encodeURIComponent(target.highlightId)
                    }
                    state={{ fromJournal: true }}
                  >
                    <BookOpen size={16} />
                  </Link>
                ) : (
                  <ReviewHighlight bookId={target.bookId} markId={m.importedId!} />
                ))}
            </small>
          </div>
        );
      })}
      {marks.length > limit && (
        <button className="jr-more" onClick={() => setLimit(limit + 25)}>
          Show more
        </button>
      )}
    </>
  );
}

function markLabel(marks: Mark[]) {
  return (["highlight", "note", "bookmark"] as const)
    .map((kind) => {
      const n = marks.filter((m) => m.kind === kind).length;
      return n ? n + " " + kind + (n === 1 ? "" : "s") : "";
    })
    .filter(Boolean)
    .join(" · ");
}
function Activity({ book, show }: { book: Book; show: (day: string) => void }) {
  const dates = [...new Set([...book.events, ...book.marks].map((e) => e.date))].sort().reverse();
  if (!dates.length && !book.recalledFinish && !book.reconstructedYear) return null;
  return (
    <section className="jr-journey">
      <h3>Activity</h3>
      {book.reconstructedYear && (
        <p className="jr-hint">Finished · {book.reconstructedYear} (estimated)</p>
      )}
      {book.recalledFinish && !book.finish && <p className="jr-hint">Finished · Date unknown</p>}
      {book.status === "Loan only" && <p className="jr-hint">No reading activity recorded.</p>}
      {dates.map((day) => (
        <div key={day} className="jr-day">
          <time>
            {shortDate(day)}
            {day.length > 4 && <small>{day.slice(0, 4)}</small>}
          </time>
          <div>
            {sources.map((source) => {
              const events = book.events.filter((e) => e.source === source && e.date === day);
              const marks = book.marks.filter((m) => m.source === source && m.date === day);
              return (
                <div key={source}>
                  {events.map((e, i) => (
                    <div className="jr-action" key={i}>
                      <Icons list={[source]} />
                      <div>
                        {source} · {e.detail}
                        {e.extra && <small>{e.extra}</small>}
                      </div>
                    </div>
                  ))}
                  {marks.length > 0 && (
                    <button className="jr-action" onClick={() => show(day)}>
                      <Icons list={[source]} />
                      {markLabel(marks)}
                      {marks.every((m) => m.reference) ? " · Reference" : ""}
                      <ChevronRight size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

export function Detail({
  book,
  close,
  selected,
  paged,
}: {
  book: Book;
  close: () => void;
  selected: boolean;
  paged: boolean;
}) {
  const lightbox = useImageLightbox();
  const { params, update } = useViewParams();
  const value = params.get("passages");
  const filter = value === "undated" ? "" : value;
  const day =
    filter === "all"
      ? null
      : filter !== null && book.marks.some((m) => m.date === filter)
        ? filter
        : undefined;
  const aside = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const highlights = book.marks.filter((m) => m.kind === "highlight");
  useEffect(() => {
    if (selected && window.matchMedia("(max-width:767px)").matches)
      aside.current?.focus({ preventScroll: true });
  }, [selected]);
  const returnTop = useRef(0);
  function show(date: string | null) {
    if (paged) {
      returnTop.current = window.scrollY;
      window.scrollTo(0, 0);
    }
    if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
    update({
      book: bookSlug(book.id, book.title),
      passages: date === null ? "all" : date || "undated",
    });
  }
  function back() {
    update({ passages: null, show: null });
    requestAnimationFrame(() => {
      if (paged) window.scrollTo(0, returnTop.current);
      trigger.current?.focus({ preventScroll: true });
    });
  }
  return (
    <aside
      ref={aside}
      className="jr-detail"
      tabIndex={-1}
      aria-label="Book details"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || lightbox.viewer) return;
        e.preventDefault();
        if (day !== undefined) back();
        else close();
      }}
    >
      <div className="jr-list" inert={day !== undefined}>
        <button className="jr-back" onClick={close}>
          <ChevronLeft size={17} />
          Journal
        </button>
        <div className="jr-lead" {...lightbox.events}>
          <Cover book={book} enlarge />
          <div>
            <h2>{book.title}</h2>
            <p>{book.author}</p>
            {book.context && <small>{book.context}</small>}
            <Rating book={book} label />
          </div>
        </div>
        {lightbox.viewer}
        <div className="jr-meta">
          <span className="jr-status">
            <Icons list={book.sources} />
            <span>
              {readingLabel(book)}
              {book.finish && book.status === "Finished" && book.reads <= 1
                ? " · " + shortDate(book.finish, true)
                : ""}
            </span>
          </span>
          {book.readerId && (
            <Link
              onClick={() => enterReadingFullscreen()}
              className="jr-read"
              to={readerPath(book.readerId, book.title)}
            >
              <BookOpen size={15} />
              Open in Reader
            </Link>
          )}
        </div>
        <RecordedTime book={book} />
        {book.review && (
          <section className="jr-review">
            <h3>
              <Icons list={["Goodreads"]} />
              Your review
            </h3>
            <p>{book.review}</p>
          </section>
        )}
        {!!book.marks.length && (
          <button className="jr-all" onClick={() => show(null)}>
            <span>
              <strong>
                <Icons list={[...new Set(book.marks.map((m) => m.source))]} />
                {highlights.length
                  ? "All highlights · " + highlights.length
                  : "Notes & bookmarks · " + book.marks.length}
              </strong>
              <span className="jr-excerpt">{highlights[0]?.text || book.marks[0]?.note}</span>
            </span>
            <ChevronRight size={18} />
          </button>
        )}
        <Activity book={book} show={show} />
        <ReadingEvidence book={book} />
      </div>
      {day !== undefined && (
        <div className="jr-pane jr-list">
          <Passages book={book} day={day} close={back} />
        </div>
      )}
    </aside>
  );
}
