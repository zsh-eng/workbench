import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DetentSheet, useDetentSheetActions } from "./detent-sheet";

interface Page<Hit> {
  text: string;
  start: number;
  end: number;
  before: string[];
  after: string[];
  previous?: Hit;
  next?: Hit;
  index: number;
  total: number;
}
interface Props<Hit> {
  title: string;
  subtitle: (hit: Hit) => string;
  initial: Hit;
  load: (hit: Hit) => Promise<Page<Hit> | undefined>;
  fallback: (hit: Hit) => ReactNode;
  openLabel: string;
  annotation?: string;
  onOpen?: (hit: Hit) => void;
  onDismiss: () => void;
}
export function PassageSheet<Hit>(props: Props<Hit>) {
  return (
    <DetentSheet
      isOpen
      title="Passage preview"
      titleHidden
      height="tall"
      onOpenChange={(open) => {
        if (!open) props.onDismiss();
      }}
    >
      <PassageBody {...props} />
    </DetentSheet>
  );
}
function Icon({ path }: { path: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
function PassageBody<Hit>({
  initial,
  title,
  subtitle,
  load,
  fallback,
  onOpen,
  openLabel,
  annotation,
}: Props<Hit>) {
  const sheet = useDetentSheetActions();
  const [request, setHit] = useState(() => initial);
  const [loaded, setLoaded] = useState<{ hit: Hit; page?: Page<Hit> }>();
  const scroller = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLElement>(null);
  // The parent keys each visit by document and query. Keep its loader for
  // the visit so background index updates never reset the scroll position.
  const loader = useRef(load);
  useLayoutEffect(() => {
    let current = true;
    void loader.current(request).then(
      (page) => {
        if (current) setLoaded({ hit: request, page });
      },
      () => {
        if (current) setLoaded({ hit: request });
      },
    );
    return () => {
      current = false;
    };
  }, [request]);
  // Keep the current paragraph, focus and jump target until its successor is ready.
  const hit = loaded?.hit ?? initial;
  const page = loaded?.page;
  useLayoutEffect(() => {
    const el = scroller.current,
      mark = active.current;
    if (!el || !mark || !page) return;
    const center = () => {
      el.scrollTop +=
        mark.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight * 0.37;
    };
    center();
    const frame = requestAnimationFrame(center);
    return () => cancelAnimationFrame(frame);
  }, [page]);
  const prev = page?.previous,
    next = page?.next;
  return (
    <div
      className="passage-peek"
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        const target = e.key === "ArrowRight" ? next : e.key === "ArrowLeft" ? prev : undefined;
        if (target) {
          e.preventDefault();
          setHit(() => target);
        }
      }}
    >
      <div className="peek-header">
        <div>
          <strong>{title}</strong>
          <span aria-live="polite">
            {subtitle(hit)}
            {page &&
              page.total > 0 &&
              " · " +
                (page.index + 1).toLocaleString() +
                " of " +
                page.total.toLocaleString() +
                (page.total === 1 ? " passage" : " passages")}
          </span>
        </div>
        <button type="button" aria-label="Close preview" onClick={() => sheet?.close()}>
          <Icon path="M6 6l12 12M18 6 6 18" />
        </button>
      </div>
      <div
        data-sheet-autofocus=""
        tabIndex={0}
        ref={scroller}
        data-detent-scroll=""
        className="peek-flow"
        aria-label="Surrounding text"
      >
        {page ? (
          <>
            {page.before.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
            <p>
              {page.text.slice(0, page.start)}
              <mark ref={active}>{page.text.slice(page.start, page.end)}</mark>
              {page.text.slice(page.end)}
            </p>
            {annotation && <p className="peek-annotation">{annotation}</p>}
            {page.after.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          </>
        ) : (
          <p>{fallback(hit)}</p>
        )}
      </div>
      <div className="peek-tools">
        {page && page.total > 1 && (
          <div>
            <button
              type="button"
              aria-label="Previous passage"
              disabled={!prev}
              onClick={() => {
                if (prev) {
                  scroller.current?.focus({ preventScroll: true });
                  setHit(() => prev);
                }
              }}
            >
              <Icon path="m15 5-7 7 7 7" />
            </button>
            <button
              type="button"
              aria-label="Next passage"
              disabled={!next}
              onClick={() => {
                if (next) {
                  scroller.current?.focus({ preventScroll: true });
                  setHit(() => next);
                }
              }}
            >
              <Icon path="m9 5 7 7-7 7" />
            </button>
          </div>
        )}
        {onOpen && (
          <button type="button" className="peek-jump" onClick={() => onOpen(hit)}>
            {openLabel}
            <Icon path="M5 19 18 6M6 6h12v12" />
          </button>
        )}
      </div>
    </div>
  );
}
