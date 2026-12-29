/**
 * One motion vocabulary for the app's floating surfaces and the Reader's
 * chrome. Surfaces animate opacity and transform; only the Notes Island also
 * changes its size, with `shape`. Surfaces leave faster than they arrive, so
 * the page stays primary. Use these instead of local durations and curves.
 */

/** Settles quickly; for anything that appears. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** The reading chrome's slide: a long, soft landing. */
const EASE_CHROME = [0.16, 1, 0.3, 1] as const;
/** Accelerates away; for the chrome leaving. */
const EASE_CHROME_EXIT = [0.32, 0, 0.67, 0] as const;

export const MOTION = {
  /** A short fade between places. Lists, filters and selections update immediately. */
  viewFade: { duration: 0.12, ease: [0.25, 0.1, 0.25, 1] as const },
  /** Floating surfaces appear: the Notes Island, notebook, composer, toolbars. */
  enter: { duration: 0.18, ease: EASE_OUT },
  /** Floating surfaces leave. */
  exit: { duration: 0.14, ease: "easeIn" },
  /** The Notes Island changes shape in place. */
  shape: { duration: 0.26, ease: EASE_OUT },
  /** Phone header and footer slide with the reading chrome. */
  chromeEnter: { duration: 0.26, ease: EASE_CHROME },
  chromeExit: { duration: 0.18, ease: EASE_CHROME_EXIT },
  chromeFadeIn: { duration: 0.18, ease: "easeOut" },
  chromeFadeOut: { duration: 0.14, ease: "easeIn" },
  /** Desktop chrome fades in place. */
  desktopChromeFade: { duration: 0.16, ease: EASE_OUT },
  /** A page turned by a tap, a key or a button fades in over the last. */
  pageFade: { duration: 0.15, ease: "easeOut" },
} as const;

/** Durations for surfaces that transition with CSS. */
export const MOTION_MS = {
  enter: MOTION.enter.duration * 1000,
  exit: MOTION.exit.duration * 1000,
} as const;

/** Web Animations timings in ms. Choose by the visible face, not the hit
 * target. See "Press and release" in packages/elements/docs/MOTION.md. */
export const PRESS = {
  compact: {
    scale: 0.86,
    down: { duration: 70, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
    release: { duration: 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
  },
  icon: {
    scale: 0.9,
    down: { duration: 80, easing: "cubic-bezier(0.2, 0.6, 0.3, 1)" },
    release: { duration: 160, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
  },
  button: {
    scale: 0.97,
    down: { duration: 100, easing: "cubic-bezier(0.2, 0.5, 0.3, 1)" },
    release: { duration: 150, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
  },
  row: {
    scale: 0.985,
    down: { duration: 110, easing: "cubic-bezier(0.25, 0.4, 0.35, 1)" },
    release: { duration: 180, easing: "cubic-bezier(0.25, 1, 0.5, 1)" },
  },
} as const;
