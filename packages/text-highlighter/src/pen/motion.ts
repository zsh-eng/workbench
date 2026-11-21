/** A stroke that moves: its element, and the width of the words it covers. */
export interface MovingStroke {
  element: HTMLElement;
  width: number;
}

/** How fast a pen crosses a line, in px per ms, and the least a line takes. */
const DRAW_SPEED = 1.5;
const DRAW_MIN_MS = 140;
/** Lifting a highlight away is quicker than laying it down. */
const LIFT_SPEED = 3;
const LIFT_MIN_MS = 90;
/** A line starts when the one before it is this far along. */
const OVERLAP = 0.8;

const SHOWN = "inset(0 0 0 0)";
const HIDDEN = "inset(0 100% 0 0)";

export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function run(
  strokes: readonly MovingStroke[],
  speed: number,
  least: number,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  start = 0,
): Animation[] {
  const animations: Animation[] = [];
  let delay = start;
  for (const { element, width } of strokes) {
    if (typeof element.animate !== "function") continue;
    const duration = Math.max(least, width / speed);
    animations.push(
      element.animate(keyframes, { ...options, duration, delay }),
    );
    delay += duration * OVERLAP;
  }
  return animations;
}

/**
 * Draws strokes on as a pen does: each line left to right, the next
 * starting as this one nears its end. Give them in reading order. Until
 * `delay` ms have passed they are hidden.
 */
export function drawOn(
  strokes: readonly MovingStroke[],
  delay = 0,
): Animation[] {
  return run(
    strokes,
    DRAW_SPEED,
    DRAW_MIN_MS,
    [{ clipPath: HIDDEN }, { clipPath: SHOWN }],
    { easing: "cubic-bezier(0.3, 0, 0.4, 1)", fill: "backwards" },
    delay,
  );
}

/**
 * Wipes strokes away: each line right to left, the last line first. Give
 * them in reading order. Resolves once they are all gone from sight.
 */
export async function liftOff(strokes: readonly MovingStroke[]): Promise<void> {
  const animations = run(
    [...strokes].reverse(),
    LIFT_SPEED,
    LIFT_MIN_MS,
    [{ clipPath: SHOWN }, { clipPath: HIDDEN }],
    { easing: "cubic-bezier(0.5, 0, 0.75, 0)", fill: "forwards" },
  );
  await Promise.all(
    animations.map((animation) => animation.finished.catch(() => undefined)),
  );
}
