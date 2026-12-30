import { ProgressiveRows } from "@/components/ProgressiveRows";
import { useIsPresent } from "motion/react";
import { useViewParams } from "@/hooks/use-view-params";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Calendar } from "./Calendar";
import { Reviews } from "./Reviews";
import { Icons, Rating, monthName } from "./Parts";
import { Spread } from "./Spread";
import { monthsFor, type Month } from "./months";
import type { Book, Source } from "./snapshot";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });

// Resolve the destination's real height before scrolling. Otherwise the
// browser can anchor on the following row while it lays out the excerpt.
function alignMonth(node: HTMLDivElement, index: number) {
  const row = node.children[index]?.querySelector<HTMLButtonElement>(".jr-row");
  if (!row) return;
  node.querySelector("[data-landing]")?.removeAttribute("data-landing");
  row.dataset.landing = "";
  node.scrollTop = row.offsetTop;
}

// The month follows the first visible section. Freeze the jackets while
// flinging, so intermediate months never queue a succession of animations.
function useMonth(months: Month[], phone: boolean) {
  const list = useRef<HTMLDivElement>(null);
  const { params, update } = useViewParams();
  const month = params.get("month");
  const present = useIsPresent();
  const [visible, setVisible] = useState<string>();
  const key = phone ? (visible ?? month) : month;
  const index = Math.max(
    0,
    months.findIndex((month) => month.key === key),
  );
  // Only restore an explicit desktop choice when crossing the breakpoint.
  // Loading covers and importing history must never move a phone's scroll position.
  const saveMonth = useEffectEvent((at: number) => {
    if (present && !params.has("book") && !params.has("panel"))
      update({ month: at ? months[at]?.key : null });
  });
  const restore = useEffectEvent((node: HTMLDivElement) => {
    if (index > 0) alignMonth(node, index);
  });
  useLayoutEffect(() => {
    const node = list.current;
    if (!phone || !node) return;
    restore(node);
  }, [phone]);
  useLayoutEffect(() => {
    const node = list.current;
    if (!phone || !node) return;
    // The collection stays live as older months mount below the viewport.
    const sections = node.children;
    let top = node.scrollTop,
      tick = performance.now(),
      timer = 0,
      settled = 0;
    function measure(scrolled = false) {
      if (!node?.clientHeight) return;
      delete node.dataset.fast;
      const at = node.scrollTop + 8;
      let low = 0,
        high = sections.length;
      while (low + 1 < high) {
        const mid = (low + high) >>> 1;
        if (sections[mid].querySelector<HTMLButtonElement>(".jr-row")!.offsetTop <= at) low = mid;
        else high = mid;
      }
      setVisible(months[low]?.key);
      if (scrolled) settled = window.setTimeout(() => saveMonth(low), 140);
    }
    function scroll() {
      if (!node) return;
      const now = performance.now();
      const delta = Math.abs(node.scrollTop - top);
      if (delta > Math.max(30, Math.min(now - tick, 48) * 1.45)) node.dataset.fast = "true";
      tick = now;
      top = node.scrollTop;
      window.clearTimeout(timer);
      window.clearTimeout(settled);
      if (node.dataset.fast) timer = window.setTimeout(() => measure(true), 95);
      else measure(true);
    }
    const resize = new ResizeObserver(() => measure());
    resize.observe(node);
    node.addEventListener("scroll", scroll);
    measure();
    return () => {
      window.clearTimeout(settled);
      resize.disconnect();
      node.removeEventListener("scroll", scroll);
      window.clearTimeout(timer);
    };
  }, [months, phone]);
  function jump(i: number) {
    const node = list.current;
    if (phone && node) alignMonth(node, i);
    if (phone) setVisible(months[i].key);
    update(
      {
        month: i ? months[i].key : null,
        book: null,
        passages: null,
        show: null,
        panel: null,
        calendar: null,
        review: null,
      },
      { state: null },
    );
  }
  return { list, index, jump };
}

function MonthRows({ month, i, open }: { month: Month; i: number; open: Props["open"] }) {
  return (
    <section aria-label={monthName(month.key)}>
      {i > 0 && <h3>{monthName(month.key)}</h3>}
      {month.entries.map(({ book, when, excerpt, label, icons }) => (
        <button data-press="ink" className="jr-row" key={book.id} onClick={() => open(book)}>
          <time dateTime={when}>
            {when.length === 7 ? (
              <span aria-label="Day unknown">—</span>
            ) : (
              <>
                {Number(when.slice(-2))}
                <small>{weekday.format(new Date(when + "T12:00"))}</small>
              </>
            )}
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
  );
}

type Props = {
  books: Book[];
  open: (b: Book) => void;
  manage: () => void;
  source?: Source;
  searching: boolean;
  phone: boolean;
  suggest: (id?: string) => void;
};
export function Timeline({ books, open, manage, source, searching, suggest, phone }: Props) {
  const months = useMemo(() => monthsFor(books), [books]);
  const reviews = useMemo(
    () =>
      books
        .filter((b) => b.review.trim())
        .sort((a, b) => b.goodreadsDate.localeCompare(a.goodreadsDate)),
    [books],
  );
  const { list, index, jump } = useMonth(months, phone);
  // A sparse history might contain just one entry per month. Fill the
  // viewport before scheduling the next batch, even on a tall phone.
  let initialMonths = 0;
  for (let rows = 0; initialMonths < months.length && rows < 10; initialMonths++) {
    rows += months[initialMonths].entries.length;
  }
  const current = months[index] ?? months[0];
  const { params, update } = useViewParams();
  const pane = params.get("panel");
  const show = (panel?: string) =>
    update({ panel, book: null, passages: null, show: null, calendar: null, review: null });
  const calendarOpen = pane === "calendar" && !!current;
  const reviewsOpen = pane === "reviews" && reviews.length > 0;
  const first = current?.entries[0].book.id;
  useLayoutEffect(() => {
    if (!phone && !calendarOpen && !reviewsOpen) suggest(first);
  }, [first, suggest, calendarOpen, reviewsOpen, phone]);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function changeMonth(i: number) {
    if (!months[i]) return;
    if (!phone) {
      window.scrollTo(0, 0);
    }
    jump(i);
  }
  const navigateMonth = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.isComposing
    )
      return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (
      document.querySelector('[role="dialog"],[role="menu"],.jr-detail .jr-pane') ||
      (event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable],[role="slider"],[role="listbox"]',
        ))
    )
      return;
    event.preventDefault();
    changeMonth(index + (event.key === "ArrowLeft" ? 1 : -1));
  });
  useEffect(() => {
    if (phone || calendarOpen || reviewsOpen || !current) return;
    const handle = (e: KeyboardEvent) => navigateMonth(e);
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [phone, calendarOpen, reviewsOpen, current]);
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
                if (!phone) window.scrollTo(0, 0);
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
                if (!phone) window.scrollTo(0, 0);
                show("reviews");
              }}
            >
              Reviews
            </button>
          )}
          {!phone && current && (
            <div role="group" aria-label="Browse months" className="jr-month-steps">
              <button
                aria-label="Previous active month"
                aria-keyshortcuts="ArrowLeft"
                title="Previous active month (←)"
                disabled={index === months.length - 1}
                onClick={() => changeMonth(index + 1)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                aria-label="Next active month"
                aria-keyshortcuts="ArrowRight"
                title="Next active month (→)"
                disabled={!index}
                onClick={() => changeMonth(index - 1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}
        </div>
        {current ? (
          <>
            <Spread entries={current.entries} open={open} />
            <div className="jr-stream" ref={list}>
              <ProgressiveRows
                initial={initialMonths}
                batch={7}
                immediate={!phone || calendarOpen || params.has("month")}
              >
                {(phone ? months : [current]).map((month, i) => (
                  <MonthRows key={month.key} month={month} i={i} open={open} />
                ))}
              </ProgressiveRows>
            </div>
          </>
        ) : (
          <div className="jr-empty">
            {searching || (source && source !== "Kindle") || books.some((b) => b.active.length) ? (
              "No matches in this view."
            ) : source === "Kindle" ? (
              <>
                <h2>No Kindle dates yet</h2>
                <p>Find undated highlights in Books.</p>
              </>
            ) : (
              <>
                <h2>Your reading timeline</h2>
                <p>Start reading to see your activity here.</p>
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
            changeMonth(i);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
        />
      )}
      {reviewsOpen && <Reviews suggest={suggest} books={reviews} open={open} close={close} />}
    </>
  );
}
