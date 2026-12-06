/** A stroke that moves: its element, and the width of the words it covers. */
export interface MovingStroke {
  element: HTMLElement;
  width: number;
}

/**
 * How the pen moves. A line is drawn on at `speed` px per ms, in no less
 * than `minMs`, along its cubic Bézier `easing`; lifting a highlight away
 * is quicker than laying it down. Each line starts when the one before it
 * is `overlap` of the way along.
 */
export const PEN_MOTION = {
  drawOn: { speed: 1.5, minMs: 140, easing: [0.3, 0, 0.4, 1] },
  liftOff: { speed: 3, minMs: 90, easing: [0.5, 0, 0.75, 0] },
  overlap: 0.8,
} as const;

const bezier = (easing: readonly number[]) =>
  `cubic-bezier(${easing.join(", ")})`;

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
    delay += duration * PEN_MOTION.overlap;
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
    PEN_MOTION.drawOn.speed,
    PEN_MOTION.drawOn.minMs,
    [{ clipPath: HIDDEN }, { clipPath: SHOWN }],
    { easing: bezier(PEN_MOTION.drawOn.easing), fill: "backwards" },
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
    PEN_MOTION.liftOff.speed,
    PEN_MOTION.liftOff.minMs,
    [{ clipPath: SHOWN }, { clipPath: HIDDEN }],
    { easing: bezier(PEN_MOTION.liftOff.easing), fill: "forwards" },
  );
  await Promise.all(
    animations.map((animation) => animation.finished.catch(() => undefined)),
  );
}
