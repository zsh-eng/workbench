import {
  DEFAULT_HAND,
  hashJitter,
  inkGradient,
  seedOf,
  strokeShape,
  type HighlightMark,
  type PenHand,
  type PenNib,
} from "./geometry";
import { GRAIN_HEIGHT, GRAIN_WIDTH, grainTile } from "./grain";
import { linesOf, type PenHighlight } from "./lines";
import { drawOn, liftOff, prefersReducedMotion, stopStroke } from "./motion";

export interface DrawOptions {
  nib: PenNib;
  mark: HighlightMark;
  /** The paper's colour, which the felt's streaks let through. No streaks without it. */
  paper?: string;
  /**
   * New highlights are drawn on and deleted ones lifted off, as a pen would.
   * False shows them as they are, as after a page turn. The pen's first
   * draw never moves, and nor does reduced motion. Default true.
   */
  animate?: boolean;
  /**
   * The hand that draws the strokes, in part or whole; what it leaves out
   * is Reader's own (`DEFAULT_HAND`). A stroke changes with its hand.
   */
  hand?: Partial<PenHand>;
}

export interface PenOptions {
  /** Class names for a stroke and its ink, for the app's CSS. */
  strokeClass?: string;
  inkClass?: string;
}

export interface Pen {
  /** Draws the highlights: new strokes, moved ones restyled, gone ones taken away. */
  draw(highlights: Iterable<PenHighlight>, options: DrawOptions): void;
  /**
   * Draws a highlight on again, after `delay` ms, so the eye finds it.
   * False if it has no strokes here.
   */
  retrace(id: string, delay?: number): boolean;
  /** Takes every stroke away. The pen draws nothing after. */
  destroy(): void;
}

interface Stroke {
  element: HTMLElement;
  ink: HTMLElement;
  id: string;
  width: number;
  top: number;
  left: number;
  look: string;
}

const inReadingOrder = (a: Stroke, b: Stroke) => a.top - b.top || a.left - b.left;

/** A hand as a key: two hands with the same values draw the same strokes. */
function handKeyOf(hand: Readonly<PenHand>): string {
  return (Object.keys(DEFAULT_HAND) as (keyof PenHand)[]).map((name) => hand[name]).join(",");
}

/**
 * A highlighter's strokes in `layer`: one per highlight per line, each a
 * clip-path outline over two backgrounds, the ink and its streaks. No
 * filter, mask or blend mode, each of which costs a pass in every paint.
 *
 * The layer should cover the text it is measured against (`position:
 * absolute; inset: 0` in the text's container) and take no pointer events.
 * Laid under the text, in a stacking context of the container's own, the
 * print stays as it is and the ink shows round it, as on paper. A deeper
 * ink is the app's CSS, on `[data-deep]` of the ink. Each stroke carries
 * its highlight's id in `data-pen-id`.
 */
export function createPen(
  layer: HTMLElement,
  { strokeClass = "text-pen-stroke", inkClass = "text-pen-ink" }: PenOptions = {},
): Pen {
  const strokes = new Map<string, Stroke>();
  const lifting = new Map<string, { stroke: Stroke; batch: Stroke[] }>();
  /** The highlights drawn so far; none before the first draw. */
  let seen: Set<string> | undefined;
  let destroyed = false;

  function stroke(id: string): Stroke {
    const element = document.createElement("div");
    element.className = strokeClass;
    element.dataset.penId = id;
    element.style.position = "absolute";
    const ink = document.createElement("div");
    ink.className = inkClass;
    Object.assign(ink.style, {
      position: "absolute",
      inset: "0",
      backgroundRepeat: "repeat, no-repeat",
      backgroundSize: `${GRAIN_WIDTH}px ${GRAIN_HEIGHT}px, 100% 100%`,
    });
    element.appendChild(ink);
    layer.appendChild(element);
    return { element, ink, id, width: 0, top: 0, left: 0, look: "" };
  }

  function draw(
    highlights: Iterable<PenHighlight>,
    { nib, mark, paper, animate = true, hand: partial }: DrawOptions,
  ) {
    if (destroyed || layer.offsetWidth === 0) return;
    const hand = partial ? { ...DEFAULT_HAND, ...partial } : DEFAULT_HAND;
    const handKey = partial ? handKeyOf(hand) : "";
    const origin = layer.getBoundingClientRect();
    const lines = linesOf(highlights, origin, origin.width / layer.offsetWidth);
    const grain = paper ? grainTile(paper) : "none";
    const moving = animate && seen !== undefined && !prefersReducedMotion();
    const known = seen ?? new Set<string>();
    const fresh: Stroke[] = [];
    const keep = new Set<string>();
    const present = new Set<string>();

    for (const line of lines) {
      keep.add(line.key);
      present.add(line.id);
      let drawn = strokes.get(line.key);
      if (!drawn) {
        const interrupted = lifting.get(line.key);
        drawn = interrupted?.stroke ?? stroke(line.id);
        lifting.delete(line.key);
        strokes.set(line.key, drawn);
        if (moving && (!known.has(line.id) || interrupted)) fresh.push(drawn);
        else if (interrupted) stopStroke(drawn.element);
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
        hand,
      );
      drawn.width = line.right - line.left;
      drawn.top = line.top;
      drawn.left = line.left;
      const colour = mark === "highlight" ? line.colour : line.band;
      // A stroke whose place, shape and ink are as drawn is left alone, so
      // a redraw restyles only what moved.
      const look = `${shape.left},${shape.top},${shape.width},${shape.height},${nib},${mark},${colour},${grain},${handKey}`;
      if (drawn.look !== look) {
        drawn.look = look;
        const { element, ink } = drawn;
        element.style.left = `${shape.left}px`;
        element.style.top = `${shape.top}px`;
        element.style.width = `${shape.width}px`;
        element.style.height = `${shape.height}px`;
        ink.style.clipPath = shape.clipPath;
        ink.style.backgroundImage = `${grain}, ${inkGradient(shape.pool, colour)}`;
        ink.style.backgroundPosition = `${Math.round(hashJitter(seed) * GRAIN_WIDTH)}px 0, 0 0`;
      }
      if (drawn.ink.hasAttribute("data-deep") !== line.deep)
        drawn.ink.toggleAttribute("data-deep", line.deep);
    }

    // A highlight deleted from the text in view is lifted off; a line it
    // no longer covers, or a page turned away, goes at once.
    const gone: Stroke[] = [];
    for (const [key, drawn] of strokes) {
      if (keep.has(key)) continue;
      strokes.delete(key);
      if (moving && !present.has(drawn.id)) {
        gone.push(drawn);
        lifting.set(key, { stroke: drawn, batch: gone });
      } else drawn.element.remove();
    }
    if (gone.length) {
      for (const drawn of gone) known.delete(drawn.id);
      void liftOff(gone.sort(inReadingOrder)).then(() => {
        // A rapid remove → undo → remove may have reused the same DOM.
        // Finish only those lines still owned by this specific lift.
        for (const [key, flight] of lifting)
          if (flight.batch === gone) {
            flight.stroke.element.remove();
            lifting.delete(key);
          }
      });
    }

    for (const id of present) known.add(id);
    seen = known;
    drawOn(fresh);
  }

  function retrace(id: string, delay = 0) {
    const mine = [...strokes.values()].filter((drawn) => drawn.id === id).sort(inReadingOrder);
    if (destroyed || !mine.length) return false;
    if (prefersReducedMotion()) return true;
    for (const { element } of mine)
      for (const animation of element.getAnimations?.() ?? []) animation.cancel();
    drawOn(mine, delay);
    return true;
  }

  function destroy() {
    destroyed = true;
    for (const { element } of strokes.values()) element.remove();
    for (const { stroke } of lifting.values()) stroke.element.remove();
    strokes.clear();
    lifting.clear();
    seen = undefined;
  }

  return { draw, retrace, destroy };
}
