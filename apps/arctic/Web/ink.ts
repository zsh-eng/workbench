import { createPen } from "@zsh-eng/text-highlighter/pen";

/**
 * Highlights in Arctic's own reader, drawn as a chisel highlighter's strokes
 * under the text by the pen in `@zsh-eng/text-highlighter/pen`. One copy
 * for the phone's and Mac's script (annotations.ts) and the web app.
 */
export const COLOURS = ["yellow", "sage", "rose", "blue"] as const;
export type Colour = (typeof COLOURS)[number];

export type Passage = { id: string; colour: Colour; range: Range };

/**
 * Code and tables have a background of their own, which would hide a stroke
 * under their text, and they scroll sideways, which would leave it behind.
 * Their passages keep flat colour.
 */
const FLAT = "pre, table";

export function inkable(range: Range): boolean {
  const common = range.commonAncestorContainer;
  const element =
    common.nodeType === Node.ELEMENT_NODE
      ? (common as Element)
      : common.parentElement;
  if (!element || element.closest(FLAT)) return false;
  for (const block of element.querySelectorAll(FLAT))
    if (range.intersectsNode(block)) return false;
  return true;
}

/** Class names for the strokes, for each app's CSS (`[data-deep]` deepens). */
export const STROKE_CLASS = "arctic-stroke";
export const INK_CLASS = "arctic-ink";

export interface Ink {
  /**
   * Draws these passages. After the first time, a new one is drawn on and a
   * removed one lifted off, unless `animate` is false.
   */
  draw(passages: Passage[], animate?: boolean): void;
  /** The passage whose tools are open, or that was gone to: its ink deepens. */
  focus(id: string | undefined): void;
  /** Draws a passage on again, after `delay` ms, so the eye finds it. */
  retrace(id: string, delay?: number): boolean;
  /** How many passages it draws. */
  readonly size: number;
  destroy(): void;
}

/**
 * Strokes in `layer` for passages in `text`. The layer lies under the text,
 * at the top of the page or of the text's container, and takes no pointer
 * events. `colour` names each colour's ink in CSS. The strokes are drawn
 * again when the text reflows, the fonts load, or the theme changes.
 */
export function createInk(
  layer: HTMLElement,
  text: Element,
  colour: (colour: Colour) => string,
): Ink {
  const pen = createPen(layer, {
    strokeClass: `text-pen-stroke ${STROKE_CLASS}`,
    inkClass: `text-pen-ink ${INK_CLASS}`,
  });
  const doc = layer.ownerDocument;
  const win = doc.defaultView!;
  let passages: Passage[] = [];
  let focused: string | undefined;

  /** The page's colour, which the felt's streaks let through. */
  const paper = () => {
    const background = win.getComputedStyle(doc.body).backgroundColor;
    return background && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(background)
      ? background
      : undefined;
  };

  function paint(animate: boolean) {
    pen.draw(
      passages.map((passage) => ({
        id: passage.id,
        colour: colour(passage.colour),
        rects: passage.range.getClientRects(),
        deep: passage.id === focused,
      })),
      { nib: "chisel", mark: "highlight", paper: paper(), animate },
    );
  }

  let frame = 0;
  let alive = true;
  const redraw = () => {
    if (!alive) return;
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(() => paint(false));
  };
  const sizes = new win.ResizeObserver(redraw);
  sizes.observe(text);
  const themes = new win.MutationObserver(redraw);
  themes.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme", "data-mode"],
  });
  const scheme = win.matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", redraw);
  void doc.fonts?.ready.then(redraw);

  return {
    draw(next, animate = true) {
      passages = next;
      paint(animate);
    },
    focus(id) {
      if (id === focused) return;
      focused = id;
      paint(false);
    },
    retrace: (id, delay) => pen.retrace(id, delay),
    get size() {
      return passages.length;
    },
    destroy() {
      alive = false;
      win.cancelAnimationFrame(frame);
      sizes.disconnect();
      themes.disconnect();
      scheme.removeEventListener("change", redraw);
      pen.destroy();
    },
  };
}
