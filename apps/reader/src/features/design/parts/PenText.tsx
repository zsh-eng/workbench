import type { HighlightNib } from "@/features/reader/paper/paper-preference";
import type { HighlightColor } from "@/lib/highlight-constants";
import { cn } from "@/lib/utils";
import {
  createPen,
  prefersReducedMotion,
  type HighlightMark,
  type PenHand,
  type PenHighlight,
} from "@zsh-eng/text-highlighter/pen";
import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";

/** A replay of the pen drawing its strokes on: each new `nonce` plays once. */
export interface Replay {
  nonce: number;
  /** 1 is the pen's own pace; less is slower. */
  rate: number;
}

const MARKS = "mark.epub-highlight[data-color]";

/** The marks' highlights: one per id, across all its marks, as the Reader reads them. */
function highlightsOf(page: HTMLElement): PenHighlight[] {
  const highlights = new Map<string, PenHighlight & { rects: DOMRect[] }>();
  for (const [index, mark] of page
    .querySelectorAll<HTMLElement>(MARKS)
    .entries()) {
    const id = mark.dataset.highlightId ?? `mark-${index}`;
    const style = getComputedStyle(mark);
    const colour = style.getPropertyValue("--highlight-fill").trim();
    if (!colour) continue;
    const rects = [...mark.getClientRects()];
    const known = highlights.get(id);
    if (known) {
      known.rects.push(...rects);
      continue;
    }
    const band = style.getPropertyValue("--highlight-band").trim() || colour;
    highlights.set(id, { id, colour, band, rects });
  }
  return [...highlights.values()];
}

/**
 * Words marked as a book marks them: `<Marked>` words are the Reader's own
 * marks (App.css, `.epub-highlight`), so their inks, bands and lit words
 * are the paper's. With a nib other than Plain, the pen
 * (`@zsh-eng/text-highlighter/pen`) draws them as a highlighter's strokes,
 * in `hand`, under the words, and the marks' own fill turns clear, as
 * `MarkerStrokes` does in a book. Plain leaves the marks' fill.
 */
export function PenText({
  nib,
  mark,
  hand,
  replay,
  as: Tag = "div",
  className,
  style,
  children,
}: {
  /** A span, for words inside a button or a line. */
  as?: "div" | "span";
  nib: HighlightNib;
  mark: HighlightMark;
  hand?: Partial<PenHand>;
  replay?: Replay;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const pageRef = useRef<HTMLElement>(null);
  const layerRef = useRef<HTMLSpanElement>(null);
  const played = useRef(replay?.nonce ?? 0);
  const handKey = hand ? JSON.stringify(hand) : "";

  useLayoutEffect(() => {
    const page = pageRef.current;
    const layer = layerRef.current;
    if (!page || !layer || nib === "plain") return;
    const pen = createPen(layer, {
      strokeClass: "text-pen-stroke reader-marker-stroke",
      inkClass: "text-pen-ink reader-marker-ink",
    });
    const drawn: Partial<PenHand> | undefined = handKey
      ? (JSON.parse(handKey) as Partial<PenHand>)
      : undefined;
    // A replay that has not played yet draws the strokes on, as new
    // highlights; anything else shows them as they are.
    const replaying =
      replay !== undefined &&
      replay.nonce !== played.current &&
      replay.rate > 0 &&
      !prefersReducedMotion();
    played.current = replay?.nonce ?? 0;
    let cancelled = false;

    const draw = (animate: boolean) => {
      // A page not laid out, or scaled to nothing, has no lines to mark;
      // it keeps the marks' own fill.
      if (cancelled || page.getBoundingClientRect().width === 0) return;
      const paper = getComputedStyle(page)
        .getPropertyValue("--background")
        .trim();
      const options = { nib, mark, paper, hand: drawn };
      if (animate) {
        // The pen draws on only what is new since its last draw.
        pen.draw([], options);
        pen.draw(highlightsOf(page), { ...options, animate: true });
        for (const animation of layer.getAnimations({ subtree: true }))
          animation.playbackRate = replay?.rate ?? 1;
      } else {
        pen.draw(highlightsOf(page), { ...options, animate: false });
      }
      page.dataset.markerReady = mark;
    };

    if (document.fonts.status === "loaded") draw(replaying);
    else void document.fonts.ready.then(() => draw(replaying));

    let width = page.offsetWidth;
    let height = page.offsetHeight;
    const sizes = new ResizeObserver(() => {
      if (page.offsetWidth === width && page.offsetHeight === height) return;
      width = page.offsetWidth;
      height = page.offsetHeight;
      draw(false);
    });
    sizes.observe(page);
    // A paper's inks are its own: the strokes take them when it changes.
    const themes = new MutationObserver(() => draw(false));
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      cancelled = true;
      sizes.disconnect();
      themes.disconnect();
      pen.destroy();
      delete page.dataset.markerReady;
    };
  }, [nib, mark, handKey, replay]);

  return (
    <Tag
      ref={pageRef as never}
      className={cn("relative isolate [&_mark]:cursor-auto", className)}
      style={style}
      data-highlight-mark={mark === "highlight" ? undefined : mark}
    >
      {children}
      <span
        ref={layerRef}
        className="text-pen-layer reader-marker-layer"
        aria-hidden="true"
      />
    </Tag>
  );
}

/** Words marked in an ink, as the Reader marks them. One `id` is one highlight across lines. */
export function Marked({
  ink = "yellow",
  id,
  children,
}: {
  ink?: HighlightColor;
  id?: string;
  children: ReactNode;
}) {
  return (
    <mark
      className="epub-highlight"
      data-color={ink}
      data-highlight-id={id}
      data-highlight-start="true"
      data-highlight-end="true"
    >
      {children}
    </mark>
  );
}
