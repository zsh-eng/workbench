import { useViewParams } from "@/hooks/use-view-params";
import { bookSlug } from "@/lib/book-url";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Cover, Icons, Rating, shortDate } from "./Parts";
import type { Book } from "./snapshot";

type Props = {
  books: Book[];
  suggest: (id?: string) => void;
  open: (book: Book) => void;
  close: () => void;
};
export function Reviews({ books, open, close, suggest }: Props) {
  const { params, update } = useViewParams();
  const present = useIsPresent();
  const [current, setCurrent] = useState(() =>
    Math.max(
      0,
      books.findIndex((b) => bookSlug(b.id, b.title) === params.get("review")),
    ),
  );
  const main = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const index = Math.min(current, books.length - 1);
  const book = books[index];
  const restore = useEffectEvent(() => {
    const pane = main.current;
    if (pane && index) {
      pane.scrollLeft = pane.clientWidth * index;
      follow("main");
    }
  });
  useLayoutEffect(() => restore(), []);
  const settle = useEffectEvent(() => {
    if (!present) return;
    suggest(book.id);
    if (!params.has("book")) update({ review: index ? bookSlug(book.id, book.title) : null });
  });
  useEffect(() => {
    const timer = window.setTimeout(() => settle(), 120);
    return () => window.clearTimeout(timer);
  }, [book.id, suggest]);
  // Only the surface being touched drives the other. Let the browser own
  // inertia and snap selection, including flings across many reviews.
  const container = useRef<HTMLElement>(null);
  function activate(origin: "main" | "strip") {
    if (container.current) container.current.dataset.driver = origin;
  }
  function move(i: number) {
    const pane = main.current;
    if (!pane || !books[i]) return;
    activate("main");
    pane.scrollTo({ left: i * pane.clientWidth, behavior: reduced ? "instant" : "smooth" });
  }
  function follow(origin: "main" | "strip") {
    const pane = main.current,
      rail = strip.current;
    if (
      !pane ||
      !rail ||
      origin !== (container.current?.dataset.driver ?? "main") ||
      !pane.clientWidth
    )
      return;
    const stride = rail.children[0].clientWidth;
    if (!stride) return;
    const at = origin === "main" ? pane.scrollLeft / pane.clientWidth : rail.scrollLeft / stride;
    const target = origin === "main" ? rail : pane;
    target.scrollLeft = at * (origin === "main" ? stride : pane.clientWidth);
    setCurrent(Math.min(books.length - 1, Math.max(0, Math.round(at))));
  }
  function track(origin: "main" | "strip") {
    return {
      onWheel: () => activate(origin),
      onPointerDown: () => activate(origin),
      onScroll: () => follow(origin),
    };
  }
  return (
    <section
      ref={container}
      aria-label="Your reviews"
      className="jr-pane jr-reviews"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          move(index + (e.key === "ArrowRight" ? 1 : -1));
        }
      }}
    >
      <div className="jr-pane-head">
        <button autoFocus onClick={close}>
          <ChevronLeft size={16} />
          Journal
        </button>
        <small>Your reviews</small>
      </div>
      <div className="jr-slides" ref={main} {...track("main")}>
        {books.map((b, i) => (
          <article inert={index !== i} key={b.id}>
            <button onClick={() => open(b)}>
              <Cover book={b} />
              <h2>{b.title}</h2>
              <small>{b.author}</small>
              <Rating book={b} review />
              <span className="jr-review-quote">{b.review}</span>
              <span className="jr-view">
                View book <ChevronRight size={15} />
              </span>
            </button>
          </article>
        ))}
      </div>
      <div className="jr-strip" ref={strip} {...track("strip")} aria-label="Review covers">
        {books.map((b, i) => (
          <button
            aria-label={"Review of " + b.title}
            key={b.id}
            tabIndex={i === index ? 0 : -1}
            aria-pressed={index === i}
            onClick={() => move(i)}
          >
            <Cover book={b} />
          </button>
        ))}
      </div>
      <div className="jr-pane-head">
        <button disabled={!index} aria-label="Previous review" onClick={() => move(index - 1)}>
          <ChevronLeft size={19} />
        </button>
        <small>
          <Icons list={["Goodreads"]} />
          {shortDate(book.goodreadsDate, true)}
        </small>
        <button
          disabled={index === books.length - 1}
          aria-label="Next review"
          onClick={() => move(index + 1)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
    </section>
  );
}
