/**
 * The pen: highlights drawn as a highlighter's strokes, and how they move.
 * It knows only where a highlight's text is on screen, so each app keeps
 * its own record of where a highlight is in its text.
 */
export { createPen } from "./pen";
export type { DrawOptions, Pen, PenOptions } from "./pen";

export { linesOf } from "./lines";
export type { PenHighlight, PenLine } from "./lines";

export {
  drawOn,
  liftOff,
  PEN_MOTION,
  prefersReducedMotion,
  scheduleStrokes,
} from "./motion";
export type { MovingStroke, StrokeTiming } from "./motion";

export { GRAIN_HEIGHT, GRAIN_WIDTH, grainTile } from "./grain";

export {
  DEFAULT_HAND,
  hashJitter,
  inkGradient,
  isHighlightMark,
  isPenNib,
  seedOf,
  strokeShape,
} from "./geometry";
export type {
  HighlightMark,
  InkStop,
  PenHand,
  PenNib,
  StrokeLine,
  StrokeShape,
} from "./geometry";
