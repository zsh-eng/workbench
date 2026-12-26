import { ChevronDown } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Calendar } from "./Calendar";
import { Reviews } from "./Reviews";
import { Icons, Rating, monthName } from "./Parts";
import { Spread } from "./Spread";
import { monthsFor, type Month } from "./months";
import type { Book, Source } from "./snapshot";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });

// The month follows the first visible section. Freeze the jackets while
// flinging, so intermediate months never queue a succession of animations.
function useMonth(months: Month[]) {
  const list = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const starts = Array.from(node.children, (child) =>
      child.querySelector<HTMLButtonElement>(".jr-row")!,
    );
    let top = node.scrollTop,
      tick = performance.now(),
      timer = 0;
    function update() {
      if (!node) return;
      delete node.dataset.fast;
      const at = node.scrollTop + 8;
      let low = 0,
        high = starts.length;
      while (low + 1 < high) {
        const mid = (low + high) >>> 1;
        if (starts[mid].offsetTop <= at) low = mid;
        else high = mid;
      }
      setIndex(low);
    }
    function scroll() {
      if (!node) return;
      const now = performance.now();
      const delta = Math.abs(node.scrollTop - top);
      if (delta > Math.max(30, Math.min(now - tick, 48) * 1.45)) node.dataset.fast = "true";
      tick = now;
      top = node.scrollTop;
      window.clearTimeout(timer);
      if (node.dataset.fast) timer = window.setTimeout(update, 95);
      else update();
    }
    const resize = new ResizeObserver(update);
    resize.observe(node);
    node.addEventListener("scroll", scroll);
    update();
    return () => {
      resize.disconnect();
      node.removeEventListener("scroll", scroll);
      window.clearTimeout(timer);
    };
  }, [months]);
  function jump(i: number) {
    const node = list.current;
    const section = node?.children[i] as HTMLElement | undefined;
    if (node && section) {
      node.scrollTop =
        section.querySelector<HTMLButtonElement>(".jr-row")?.offsetTop ?? section.offsetTop;
      setIndex(i);
    }
  }
  return { list, index, jump };
}

type Props = {
  books: Book[];
  open: (b: Book) => void;
  manage: () => void;
  source?: Source;
  searching: boolean;
  suggest: (id?: string) => void;
};
export function Timeline({ books, open, manage, source, searching, suggest }: Props) {
  const months = useMemo(() => monthsFor(books), [books]);
  const reviews = useMemo(
    () =>
      books
        .filter((b) => b.review.trim())
        .sort((a, b) => b.goodreadsDate.localeCompare(a.goodreadsDate)),
    [books],
  );
  const { list, index, jump } = useMonth(months);
  const current = months[index] ?? months[0];
  const [pane, show] = useState<"calendar" | "reviews">();
  const calendarOpen = pane === "calendar" && !!current;
  const reviewsOpen = pane === "reviews" && reviews.length > 0;
  const first = current?.entries[0].book.id;
  useLayoutEffect(() => {
    if (!calendarOpen && !reviewsOpen) suggest(first);
  }, [first, suggest, calendarOpen, reviewsOpen]);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function close() {
    show(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <div className="jr-timeline" inert={calendarOpen || reviewsOpen}>
        <div className="jr-monthbar">
          {current && (
            <button
              onClick={(e) => {
                trigger.current = e.currentTarget;
                show("calendar");
              }}
              aria-label={"Calendar, " + monthName(current.key)}
            >
              {monthName(current.key)} <ChevronDown size={15} />
            </button>
          )}
          {!!reviews.length && (
            <button
              className="jr-reviews-link"
              onClick={(e) => {
                trigger.current = e.currentTarget;
                show("reviews");
              }}
            >
              Reviews
            </button>
          )}
        </div>
        {current ? (
          <>
            <Spread entries={current.entries} open={open} />
            <div className="jr-stream" ref={list}>
              {months.map(({ key, entries }, i) => (
                <section key={key} aria-label={monthName(key)}>
                  {i > 0 && <h3>{monthName(key)}</h3>}
                  {entries.map(({ book, when, excerpt, label, icons }) => (
                    <button className="jr-row" key={book.id} onClick={() => open(book)}>
                      <time dateTime={when}>
                        {Number(when.slice(-2))}
                        <small>{weekday.format(new Date(when + "T12:00"))}</small>
                      </time>
                      <span className="jr-info">
                        <span className="jr-row-title">
                          {book.title}
                          <Rating book={book} />
                        </span>
                        {excerpt && <span className="jr-excerpt">{excerpt}</span>}
                        <span className="jr-caption">
                          <Icons list={icons} />
                          {label}
                        </span>
                      </span>
                    </button>
                  ))}
                </section>
              ))}
            </div>
          </>
        ) : (
          <div className="jr-empty">
            {searching || (source && source !== "Kindle") ? (
              "No matches in this view."
            ) : source === "Kindle" ? (
              <>
                <h2>No Kindle dates yet</h2>
                <p>Open Books to see your transfers and highlights.</p>
              </>
            ) : (
              <>
                <h2>Your reading timeline</h2>
                <p>Reading sessions, finished books and passages will appear here.</p>
                <button className="jr-more" onClick={manage}>
                  Import history
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {calendarOpen && (
        <Calendar
          months={months}
          suggest={suggest}
          start={current.key}
          open={open}
          close={close}
          jump={(i) => {
            jump(i);
            close();
          }}
        />
      )}
      {reviewsOpen && <Reviews suggest={suggest} books={reviews} open={open} close={close} />}
    </>
  );
}
