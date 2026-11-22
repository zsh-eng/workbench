import { springCurve, type Spring } from "@workbench/elements/spring";

/*
 * What the lift menu and its toast share: Core Animation's curves, and the
 * Web Animations helpers that let a part turn round mid-move.
 */

/* Core Animation's named curves, which Telegram's animations name. */
export const EASE_IN_OUT = "cubic-bezier(0.42, 0, 0.58, 1)";
export const EASE_OUT = "cubic-bezier(0, 0, 0.58, 1)";
/** Telegram's "spring" curve for a duration that its real spring does not fit. */
export const SPRING_CURVE = "cubic-bezier(0.38, 0.7, 0.125, 1)";

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

let linearEasing: boolean | undefined;

/** The spring as animation timing. Safari has `linear()` from 17.2. */
export function springTiming(spring: Spring, distance: number) {
  linearEasing ??= CSS.supports("animation-timing-function", "linear(0, 1)");
  const curve = springCurve(spring, distance);
  return linearEasing
    ? { duration: curve.duration, easing: curve.easing }
    : { duration: 420, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" };
}

/** Stops an element's animations and returns where they had it. */
export function halt<Property extends string>(
  element: HTMLElement,
  properties: readonly Property[],
): Record<Property, string> {
  const style = getComputedStyle(element);
  const at = {} as Record<Property, string>;
  for (const property of properties)
    at[property] = style.getPropertyValue(property);
  for (const animation of element.getAnimations()) animation.cancel();
  return at;
}

/**
 * Sends an element from wherever its animations have it now to `to`. A menu
 * closed while it opens turns round in place.
 */
export function retarget(
  element: HTMLElement,
  to: Record<string, string | number>,
  timing: KeyframeAnimationOptions,
): Animation {
  const from = halt(element, Object.keys(to));
  return element.animate([from, to], { ...timing, fill: "both" });
}

/**
 * Resolves when the animations end, or a little after they should have: a
 * page that draws no frames never ends an animation.
 */
export function settled(
  animations: Animation[],
  duration: number,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, duration + 100);
    const done = () => {
      window.clearTimeout(timer);
      resolve();
    };
    Promise.all(animations.map((animation) => animation.finished)).then(
      done,
      done,
    );
  });
}
