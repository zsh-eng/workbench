/** A stroke that moves: its element, and the width of the words it covers. */
export interface MovingStroke {
  element: HTMLElement;
  width: number;
}

/** Planned timing for one stroke in a sequence, in ms. */
export interface StrokeTiming {
  delay: number;
  duration: number;
}

/**
 * How the pen moves.
 *
 * Short highlights (whose sequential spread stays within `kneeMs`) draw on
 * line by line as one continuous hand stroke, each line starting when the
 * one before is `overlap` of the way along. Longer multi-line highlights
 * transition continuously past `kneeMs` into a cascading stagger whose
 * total spread saturates toward `maxSpreadMs`, keeping even full-paragraph
 * or narrow multi-line marks crisp, rhythmic, and monotonic in duration.
 */
export const PEN_MOTION = {
  drawOn: {
    speed: 1.5,
    minMs: 140,
    maxMs: 270,
    easing: [0.22, 0.72, 0.3, 1],
    kneeMs: 170,
    maxSpreadMs: 440,
    tauMs: 520,
  },
  liftOff: {
    speed: 3,
    minMs: 90,
    maxMs: 160,
    easing: [0.5, 0, 0.75, 0],
    kneeMs: 100,
    maxSpreadMs: 210,
    tauMs: 260,
  },
  overlap: 0.8,
  /** Subtle opening breath on the first lines of a cascade before gathering pace. */
  cascadeWarp: 0.18,
  cascadePower: 0.78,
} as const;

type MotionProfile = typeof PEN_MOTION.drawOn | typeof PEN_MOTION.liftOff;

const bezier = (easing: readonly number[]) => `cubic-bezier(${easing.join(", ")})`;

const SHOWN = "inset(0 0 0 0)";
const HIDDEN = "inset(0 100% 0 0)";

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Computes per-stroke delays and durations for a list of stroke widths.
 * Pure so tests and callers can inspect the schedule without DOM animations.
 */
export function scheduleStrokes(
  widths: readonly number[],
  kind: "drawOn" | "liftOff" = "drawOn",
  start = 0,
): StrokeTiming[] {
  if (widths.length === 0) return [];
  const profile: MotionProfile = PEN_MOTION[kind];
  const durations = widths.map((w) =>
    Math.min(profile.maxMs, Math.max(profile.minMs, w / profile.speed)),
  );
  if (widths.length === 1) {
    return [{ delay: start, duration: durations[0]! }];
  }

  // Cumulative reading-order positions along all strokes except the last.
  const positions: number[] = [0];
  for (let i = 0; i < durations.length - 1; i++) {
    positions.push(positions[i]! + durations[i]!);
  }
  const totalSpan = positions[positions.length - 1]!;
  const rawSpread = totalSpan * PEN_MOTION.overlap;

  const cascading = rawSpread > profile.kneeMs;
  const targetSpread = cascading
    ? profile.kneeMs +
      (profile.maxSpreadMs - profile.kneeMs) *
        (1 - Math.exp(-(rawSpread - profile.kneeMs) / profile.tauMs))
    : rawSpread;
  const warp = cascading
    ? PEN_MOTION.cascadeWarp * Math.min(1, (rawSpread - profile.kneeMs) / 300)
    : 0;

  return durations.map((duration, i) => {
    const t = totalSpan > 0 ? positions[i]! / totalSpan : 0;
    const easedT = t === 0 ? 0 : (1 - warp) * t + warp * Math.pow(t, PEN_MOTION.cascadePower);
    return {
      delay: start + targetSpread * easedT,
      duration,
    };
  });
}

// Keep ownership local to this pen. A quick reversal must start at the
// leading edge the reader can actually see, including during a stagger.
const running = new WeakMap<HTMLElement, Animation>();
export function stopStroke(element: HTMLElement) {
  running.get(element)?.cancel();
  running.delete(element);
}
function run(
  strokes: readonly MovingStroke[],
  kind: "drawOn" | "liftOff",
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  start = 0,
): Animation[] {
  const animations: Animation[] = [];
  const schedule = scheduleStrokes(
    strokes.map((s) => s.width),
    kind,
    start,
  );
  for (let i = 0; i < strokes.length; i++) {
    const { element } = strokes[i]!;
    if (typeof element.animate !== "function") continue;
    const { delay, duration } = schedule[i]!;
    const prior = running.get(element);
    let frames = keyframes;
    if (prior) {
      const style = getComputedStyle(element);
      if (style.clipPath && style.clipPath !== "none")
        frames = [{ clipPath: style.clipPath, opacity: style.opacity }, keyframes[1]!];
      stopStroke(element);
    }
    const animation = element.animate(frames, { ...options, duration, delay });
    running.set(element, animation);
    animations.push(animation);
  }
  return animations;
}

/**
 * Draws strokes on as a pen does: each line left to right, shifting into a
 * rhythmic cascading stagger for longer multi-line passages. Give them in
 * reading order. Until `delay` ms have passed they are hidden.
 */
export function drawOn(strokes: readonly MovingStroke[], delay = 0): Animation[] {
  return run(
    strokes,
    "drawOn",
    [
      { clipPath: HIDDEN, opacity: 0.78 },
      { clipPath: SHOWN, opacity: 1 },
    ],
    { easing: bezier(PEN_MOTION.drawOn.easing), fill: "backwards" },
    delay,
  );
}

/**
 * Wipes strokes away: each line right to left, the last line first, with a
 * crisp reverse cascade for longer highlights. Give them in reading order.
 * Resolves once they are all gone from sight.
 */
export async function liftOff(strokes: readonly MovingStroke[]): Promise<void> {
  const animations = run(
    [...strokes].reverse(),
    "liftOff",
    [
      { clipPath: SHOWN, opacity: 1 },
      { clipPath: HIDDEN, opacity: 0.75 },
    ],
    { easing: bezier(PEN_MOTION.liftOff.easing), fill: "both" },
  );
  await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
}
