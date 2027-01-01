import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CachedImage, Cover } from "../Cover";
import "./shelf-art.css";

// Until the publisher identifies its icon, borrow pixels only from a
// loaded shelf image for this exact origin. No guesses or extra requests.
export function ShelfFavicon({
  url,
  src,
  pending,
}: {
  url: string;
  src?: string;
  pending: boolean;
}) {
  const placeholder = useRef<HTMLCanvasElement>(null);
  const origin = new URL(url).origin;
  useLayoutEffect(() => {
    const canvas = placeholder.current;
    if (!canvas) return;
    const images = canvas.closest(".shelf-main")?.querySelectorAll<HTMLImageElement>(
      "img.shelf-favicon[data-origin]",
    );
    for (const image of images ?? []) {
      if (image.dataset.origin !== origin || !image.complete || !image.naturalWidth) continue;
      canvas.getContext("2d")?.drawImage(image, 0, 0, 42, 42);
      canvas.dataset.reused = "";
      break;
    }
  }, [origin, src]);
  if (!src)
    return <canvas ref={placeholder} width={42} height={42} className="shelf-favicon" aria-hidden />;
  return (
    <CachedImage
      kind="icon"
      key={src}
      className="shelf-favicon"
      data-origin={pending ? undefined : origin}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      src={src}
      onError={(event) => {
        event.currentTarget.hidden = true;
      }}
    />
  );
}

export function ShelfArt({
  src,
  large = false,
  pending = false,
}: {
  src?: string;
  large?: boolean;
  pending?: boolean;
}) {
  const [reveal] = useState(pending);
  const [failed, fail] = useState<string>();
  const show = src && src !== failed;
  if (!show && !large && !pending) return null;
  return (
    <span
      className={large ? "resume-art" : "shelf-thumb"}
      data-reveal={reveal || undefined}
      data-pending={pending && !show ? "" : undefined}
      aria-hidden
    >
      {show && (
        <Cover
          key={src}
          src={src}
          eager={large}
          persist={large}
          onFail={() => fail(src)}
        />
      )}
    </span>
  );
}

// A native scroll strip owns horizontal gestures while more than one
// illustrated story is in progress. A single story keeps its swipe actions.
export function ContinueStrip({
  carousel,
  items,
  children,
}: {
  carousel: boolean;
  items: { id: string }[];
  children: ReactNode;
}) {
  const scrolling = carousel && items.length > 1;
  const ids = items.map((a) => a.id).join(",");
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  function measure() {
    const el = track.current!;
    const start = el.scrollLeft < 1;
    const end = el.scrollWidth - el.clientWidth - el.scrollLeft < 1;
    setEdges((old) =>
      old.start === start && old.end === end ? old : { start, end },
    );
  }
  useLayoutEffect(() => {
    if (!scrolling) return;
    measure();
    const resize = new ResizeObserver(measure);
    const root = track.current!;
    resize.observe(root);
    // Only the opening title fades as it returns from the left.
    // Incoming cards carry their text throughout the swipe.
    const visible = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          entry.target.toggleAttribute(
            "data-peek",
            entry.intersectionRatio < 0.48,
          );
      },
      { root, threshold: 0.48 },
    );
    if (root.firstElementChild) visible.observe(root.firstElementChild);
    return () => {
      resize.disconnect();
      visible.disconnect();
    };
  }, [scrolling, ids]);

  function move(direction: number) {
    const el = track.current!;
    const gap = parseFloat(getComputedStyle(el).columnGap);
    const step = el.firstElementChild!.getBoundingClientRect().width + gap;
    el.scrollBy({
      left: direction * step,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  return (
    <section
      aria-label="Continue reading"
      data-carousel={carousel || undefined}
    >
      <div className="shelf-heading">
        <h2>Continue reading</h2>
        {scrolling && !(edges.start && edges.end) && (
          <div className="resume-controls">
            <button
              disabled={edges.start}
              onClick={() => move(-1)}
              aria-label="Previous article"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              disabled={edges.end}
              onClick={() => move(1)}
              aria-label="Next article"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      {scrolling ? (
        <div className="resume-strip" ref={track} onScroll={measure}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}
