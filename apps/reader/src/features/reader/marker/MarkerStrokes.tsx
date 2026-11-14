import { useLayoutEffect, useRef } from "react";
import {
  hashJitter,
  inkGradient,
  seedOf,
  strokeShape,
  type HighlightMark,
  type PenNib,
} from "./marker-geometry";

const MARKS = 'mark.epub-highlight[data-color]:not([data-color="invisible"])';
/** A highlight under the pointer, or with its tools open, deepens. */
const DEEPENING = ["epub-highlight-active", "epub-highlight-group-hover"];
/** How fast a new highlight's pen crosses a line, px per ms. */
const DRAW_SPEED = 1.5;
const DRAW_MIN_MS = 140;
/** A line's stroke starts when the one above is this far along. */
const DRAW_OVERLAP = 0.8;

interface Line {
  key: string;
  id: string;
  fill: string;
  /** The ink for a narrower band: an underline or a strike. */
  band: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  deep: boolean;
}

/**
 * The page's highlights line by line: one run per highlight per line,
 * across every mark the line has of it, in the page's own px. A page in
 * the middle of a turn may be scaled, and its marks' boxes with it.
 */
function linesOf(page: HTMLElement): Line[] {
  const origin = page.getBoundingClientRect();
  const scale = page.offsetWidth > 0 ? origin.width / page.offsetWidth : 1;
  const lines = new Map<string, Line>();
  const marks = page.querySelectorAll<HTMLElement>(MARKS);
  for (const [index, mark] of marks.entries()) {
    // A mark that is not a stored highlight, as in a preview, stands alone.
    const id = mark.dataset.highlightId ?? `mark-${index}`;
    const style = getComputedStyle(mark);
    const fill = style.getPropertyValue("--highlight-fill").trim();
    if (!fill) continue;
    const band = style.getPropertyValue("--highlight-band").trim() || fill;
    const deep = DEEPENING.some((name) => mark.classList.contains(name));
    for (const rect of mark.getClientRects()) {
      if (rect.width < 0.5 || rect.height < 0.5) continue;
      const left = (rect.left - origin.left) / scale;
      const top = (rect.top - origin.top) / scale;
      const right = (rect.right - origin.left) / scale;
      const bottom = (rect.bottom - origin.top) / scale;
      const at = `${id}@${Math.round((top + bottom) / 2)}`;
      const line = lines.get(at);
      if (line) {
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        line.top = Math.min(line.top, top);
        line.bottom = Math.max(line.bottom, bottom);
        line.deep ||= deep;
        continue;
      }
      lines.set(at, {
        key: at,
        id,
        fill,
        band,
        left,
        top,
        right,
        bottom,
        deep,
      });
    }
  }
  const ordered = [...lines.values()].sort(
    (a, b) => a.top - b.top || a.left - b.left,
  );
  // Seeded by the highlight and its line, so a stroke keeps its shape
  // when the page's text moves.
  const count = new Map<string, number>();
  for (const line of ordered) {
    const index = count.get(line.id) ?? 0;
    count.set(line.id, index + 1);
    line.key = `${line.id}:${index}`;
  }
  return ordered;
}

const GRAIN_WIDTH = 256;
const GRAIN_HEIGHT = 32;
/** The most of the paper a streak lets through. */
const STREAK_ALPHA = 0.22;
const grains = new Map<string, string>();

/**
 * The felt's streaks, as a tile in the paper's colour laid over the ink:
 * value noise stretched along the stroke and fine across it, wrapping at
 * the tile's edges, clear where the felt laid its ink and showing the paper
 * through where it skipped. Made once per paper, as a small image, so a
 * stroke paints as two backgrounds: a mask or filter would take a pass of
 * its own in every paint, and a page turn repaints.
 */
function grainTile(paper: string): string {
  const made = grains.get(paper);
  if (made) return made;
  const canvas = document.createElement("canvas");
  canvas.width = GRAIN_WIDTH;
  canvas.height = GRAIN_HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "none";
  context.fillStyle = paper;
  context.fillRect(0, 0, 1, 1);
  const [red = 255, green = 255, blue = 255] = context.getImageData(
    0,
    0,
    1,
    1,
  ).data;
  const image = context.createImageData(GRAIN_WIDTH, GRAIN_HEIGHT);
  const octaves = [
    { cellX: 64, cellY: 4, weight: 0.6 },
    { cellX: 16, cellY: 2, weight: 0.4 },
  ];
  const lattice = (x: number, y: number, octave: number) =>
    (hashJitter(x * 73 + y * 9173 + octave * 31337) + 1) / 2;
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < GRAIN_HEIGHT; y++) {
    for (let x = 0; x < GRAIN_WIDTH; x++) {
      let value = 0;
      octaves.forEach(({ cellX, cellY, weight }, octave) => {
        const columns = GRAIN_WIDTH / cellX;
        const rows = GRAIN_HEIGHT / cellY;
        const gx = x / cellX;
        const gy = y / cellY;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const tx = ease(gx - x0);
        const ty = ease(gy - y0);
        const at = (i: number, j: number) =>
          lattice(i % columns, j % rows, octave);
        const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
        const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
        value += (top * (1 - ty) + bottom * ty) * weight;
      });
      // Only the thinner half of the noise skips, so streaks are sparse.
      const skip = Math.min(1, Math.max(0, (0.58 - value) / 0.3));
      const index = (y * GRAIN_WIDTH + x) * 4;
      image.data[index] = red;
      image.data[index + 1] = green;
      image.data[index + 2] = blue;
      image.data[index + 3] = Math.round(skip * STREAK_ALPHA * 255);
    }
  }
  context.putImageData(image, 0, 0);
  const url = `url(${canvas.toDataURL()})`;
  grains.set(paper, url);
  return url;
}

function stroke(): HTMLElement {
  const outer = document.createElement("div");
  outer.className = "reader-marker-stroke";
  const ink = document.createElement("div");
  ink.className = "reader-marker-ink";
  outer.appendChild(ink);
  return outer;
}

/**
 * The page's highlights as a highlighter's strokes (Paper → Highlights, a
 * nib other than Plain, on paper without grain).
 *
 * The marks keep their place in the page, so selection, hit-testing, the
 * highlight tools and stored offsets work as they always have; once the
 * strokes are drawn, the marks' own fill turns clear (App.css). Strokes are
 * plain elements, a clip-path outline over two backgrounds, the ink and its
 * streaks, in one layer under the text: no filter, mask or blend mode,
 * each of which costs a pass in every paint of a page turn. They are
 * drawn again when the page's text or highlights change, the theme
 * changes, or a highlight deepens under a pointer. A highlight made on the
 * page as it stands is drawn on, line by line, as a pen would.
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
  const drawn = useRef({
    strokes: new Map<string, HTMLElement>(),
    seen: new Set<string>(),
    text: null as string | null,
  });

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const page = layer?.parentElement;
    if (!layer || !page) return;
    const state = drawn.current;
    let cancelled = false;

    const draw = () => {
      if (cancelled || page.offsetWidth === 0) return;
      const root = getComputedStyle(document.documentElement);
      const grain = grainTile(root.getPropertyValue("--background").trim());
      const lines = linesOf(page);
      // New highlights on the same text are drawn on; a turned or relaid
      // page shows its highlights as they are. Whitespace is left out: a
      // mark at a line's start drops the space between it and the last line.
      const text = page.textContent.replace(/\s+/g, "");
      const sameText = state.text === text;
      state.text = text;
      const still =
        !sameText || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const fresh: [HTMLElement, number][] = [];
      const keep = new Set<string>();
      for (const line of lines) {
        keep.add(line.key);
        let element = state.strokes.get(line.key);
        if (!element) {
          element = stroke();
          state.strokes.set(line.key, element);
          layer.appendChild(element);
          if (!still && !state.seen.has(line.id))
            fresh.push([element, line.right - line.left]);
        }
        const seed = seedOf(line.key);
        const shape = strokeShape(
          {
            left: line.left,
            top: line.top,
            width: line.right - line.left,
            height: line.bottom - line.top,
          },
          seed,
          nib,
          mark,
        );
        const colour = mark === "highlight" ? line.fill : line.band;
        // A stroke whose place, shape and ink are as drawn is left alone,
        // so a redraw restyles only what moved.
        const look = `${shape.left},${shape.top},${shape.width},${shape.height},${nib},${mark},${colour},${grain}`;
        const ink = element.firstElementChild as HTMLElement;
        if (element.dataset.look !== look) {
          element.dataset.look = look;
          element.style.left = `${shape.left}px`;
          element.style.top = `${shape.top}px`;
          element.style.width = `${shape.width}px`;
          element.style.height = `${shape.height}px`;
          ink.style.clipPath = shape.clipPath;
          ink.style.backgroundImage = `${grain}, ${inkGradient(shape.pool, colour)}`;
          ink.style.backgroundPosition = `${Math.round(hashJitter(seed) * GRAIN_WIDTH)}px 0, 0 0`;
        }
        if (ink.hasAttribute("data-deep") !== line.deep)
          ink.toggleAttribute("data-deep", line.deep);
      }
      for (const [key, element] of state.strokes) {
        if (keep.has(key)) continue;
        element.remove();
        state.strokes.delete(key);
      }
      for (const line of lines) state.seen.add(line.id);

      // Each new line is drawn left to right, the next starting as this
      // one nears its end.
      let delay = 0;
      for (const [element, width] of fresh) {
        const duration = Math.max(DRAW_MIN_MS, width / DRAW_SPEED);
        element.animate(
          [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
          {
            duration,
            delay,
            easing: "cubic-bezier(0.3, 0, 0.4, 1)",
            fill: "backwards",
          },
        );
        delay += duration * DRAW_OVERLAP;
      }
      page.dataset.markerReady = mark;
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
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      themes.disconnect();
      marks.disconnect();
      sizes.disconnect();
    };
  }, [content, nib, mark]);

  // The spread is the strokes' stacking context, so they lie over its paper
  // and under its text; the marks keep their fill whenever they are gone.
  useLayoutEffect(() => {
    const page = layerRef.current?.parentElement;
    if (!page) return;
    page.style.isolation = "isolate";
    return () => {
      page.style.removeProperty("isolation");
      delete page.dataset.markerReady;
    };
  }, []);

  return (
    <div ref={layerRef} className="reader-marker-layer" aria-hidden="true" />
  );
}
