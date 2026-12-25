import {
  createPen,
  type HighlightMark,
  type Pen,
  type PenHighlight,
  type PenNib,
} from "@zsh-eng/text-highlighter/pen";
import { useLayoutEffect, useRef } from "react";
import { onRetrace, pendingRetrace, retraced } from "./retrace";

const MARKS = 'mark.epub-highlight[data-color]:not([data-color="invisible"])';
/** A highlight under the pointer, or with its tools open, deepens. */
const DEEPENING = ["epub-highlight-active", "epub-highlight-group-hover"];
/** A highlight gone to from Notes is drawn on once Notes has closed. */
const RETRACE_DELAY_MS = 300;

/** The page's highlights from their marks: one per highlight, across all its marks. */
function highlightsOf(page: HTMLElement): PenHighlight[] {
  const highlights = new Map<string, PenHighlight & { rects: DOMRect[] }>();
  const marks = page.querySelectorAll<HTMLElement>(MARKS);
  for (const [index, mark] of marks.entries()) {
    // A mark that is not a stored highlight, as in a preview, stands alone.
    const id = mark.dataset.highlightId ?? `mark-${index}`;
    const style = getComputedStyle(mark);
    const colour = style.getPropertyValue("--highlight-fill").trim();
    if (!colour) continue;
    const deep = DEEPENING.some((name) => mark.classList.contains(name));
    const rects = [...mark.getClientRects()];
    const known = highlights.get(id);
    if (known) {
      known.rects.push(...rects);
      known.deep ||= deep;
      continue;
    }
    const band = style.getPropertyValue("--highlight-band").trim() || colour;
    highlights.set(id, { id, colour, band, rects, deep });
  }
  return [...highlights.values()];
}

/**
 * The page's text without spaces, and without its running heads and folios
 * (`data-reader-page-furniture`): they come and go with the chrome, and a
 * highlight deleted as they do is still on the same text.
 */
function readingText(page: HTMLElement): string {
  const walker = document.createTreeWalker(
    page,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) =>
      node instanceof Element && node.hasAttribute("data-reader-page-furniture")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  );
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (node instanceof Text) text += node.data;
  return text.replace(/\s+/g, "");
}

/** The spread being read, not one sliding away or waiting beside it. */
const isCurrent = (page: HTMLElement) =>
  page.closest('[data-reader-spread-layer="current"]') !== null;

/**
 * The page's highlights as a highlighter's strokes (Paper → Highlights, a
 * nib other than Plain, on paper without grain), drawn by the pen in
 * `@zsh-eng/text-highlighter/pen`.
 *
 * The marks keep their place in the page, so selection, hit-testing, the
 * highlight tools and stored offsets work as they always have; once the
 * strokes are drawn, the marks' own fill turns clear (App.css). They are
 * drawn again when the page's text or highlights change, the theme
 * changes, or a highlight deepens under a pointer. A highlight made on the
 * page as it stands is drawn on, line by line, as a pen would, and one
 * deleted is lifted off. One gone to from Notes is drawn on again.
 */
export function MarkerStrokes({
  nib,
  mark,
  content,
}: {
  nib: PenNib;
  mark: HighlightMark;
  /** Changes whenever the page's text or highlights may have moved. */
  content: unknown;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const penRef = useRef<Pen | null>(null);
  const textRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const page = layer?.parentElement;
    if (!layer || !page) return;
    const pen = (penRef.current ??= createPen(layer, {
      strokeClass: "text-pen-stroke reader-marker-stroke",
      inkClass: "text-pen-ink reader-marker-ink",
    }));
    let cancelled = false;

    const retrace = (id: string) => {
      if (isCurrent(page) && pen.retrace(id, RETRACE_DELAY_MS)) retraced(id);
    };

    const draw = () => {
      if (cancelled || page.offsetWidth === 0) return;
      const paper = getComputedStyle(document.documentElement)
        .getPropertyValue("--background")
        .trim();
      // New highlights on the same text are drawn on; a turned or relaid
      // page shows its highlights as they are. Whitespace is left out: a
      // mark at a line's start drops the space between it and the last line.
      const text = readingText(page);
      const sameText = textRef.current === text;
      textRef.current = text;
      pen.draw(highlightsOf(page), { nib, mark, paper, animate: sameText });
      page.dataset.markerReady = mark;
      const waiting = pendingRetrace();
      if (waiting) retrace(waiting);
    };

    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    // Marks measured in a fallback font would sit where the text is not.
    if (document.fonts.status === "loaded") draw();
    else void document.fonts.ready.then(draw);

    const themes = new MutationObserver(redraw);
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    const marks = new MutationObserver((records) => {
      if (records.some((record) => (record.target as Element).matches(MARKS)))
        redraw();
    });
    marks.observe(page, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    let width = page.offsetWidth;
    let height = page.offsetHeight;
    const sizes = new ResizeObserver(() => {
      if (page.offsetWidth === width && page.offsetHeight === height) return;
      width = page.offsetWidth;
      height = page.offsetHeight;
      redraw();
    });
    sizes.observe(page);
    const stopRetracing = onRetrace(retrace);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      themes.disconnect();
      marks.disconnect();
      sizes.disconnect();
      stopRetracing();
    };
  }, [content, nib, mark]);

  // The spread is the strokes' stacking context, so they lie over its paper
  // and under its text; the marks keep their fill whenever they are gone.
  useLayoutEffect(() => {
    const page = layerRef.current?.parentElement;
    if (!page) return;
    page.style.setProperty("isolation","isolate");
    return () => {
      page.style.removeProperty("isolation");
      delete page.dataset.markerReady;
    };
  }, []);

  return (
    <div
      ref={layerRef}
      className="text-pen-layer reader-marker-layer"
      aria-hidden="true"
    />
  );
}
