import * as stylex from "@stylexjs/stylex";
import { font, tokens } from "@/v2/theme/tokens.stylex";

const pulse = stylex.keyframes({
  "0%": { opacity: 1 },
  "50%": { opacity: 0.35 },
  "100%": { opacity: 1 },
});
// Match Classic's ui.delayed. Reserve the status row, but do not flash
// or announce it for a fast read. This only delays feedback, never data.
const reveal = stylex.keyframes({
  from: { opacity: 0, visibility: "hidden" },
  to: { opacity: 1, visibility: "visible" },
});
const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

/** Type treatments that many surfaces share. */
export const text = stylex.create({
  // Match the live Markdown editor’s H1 (1.86 × 16px).
  documentTitle: { fontSize: 29.76, fontWeight: 500, lineHeight: 1.2, letterSpacing: "-0.033em" },
  /** Code, paths, branches, and counts that line up in columns. */
  mono: { fontFamily: font.mono, fontVariantNumeric: "tabular-nums" },
  /** Figures in UI type that must not shift as they change. */
  num: { fontVariantNumeric: "tabular-nums" },
  /** One line that ends in an ellipsis. */
  truncate: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
});

const sweep = stylex.keyframes({
  "0%": { backgroundPosition: "100% 50%" },
  "75%": { backgroundPosition: "0% 50%" },
  "100%": { backgroundPosition: "0% 50%" },
});
const maskSweep = stylex.keyframes({
  "0%": { maskPosition: "100% 50%" },
  "75%": { maskPosition: "0% 50%" },
  "100%": { maskPosition: "0% 50%" },
});
const animate = "@media (prefers-reduced-motion: no-preference) and (forced-colors: none)";
export const motion = stylex.create({
  gleam: {
    backgroundImage: {
      default: "none",
      [animate]: `linear-gradient(100deg, ${tokens.muted} 40%, ${tokens.text} 50%, ${tokens.muted} 60%)`,
    },
    backgroundSize: "250% 100%",
    backgroundClip: "text",
    color: { default: tokens.muted, [animate]: "transparent" },
    animationName: { default: "none", [animate]: sweep },
    animationDuration: "2.1s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },

  // A button supplies its own foreground, including on inverted fills.
  actionGleam: {
    maskImage: {
      default: "none",
      [animate]: "linear-gradient(100deg, #0009 40%, #000 50%, #0009 60%)",
    },
    maskSize: "250% 100%",
    animationName: { default: "none", [animate]: maskSweep },
    animationDuration: "2.1s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  delayed: {
    animationName: reveal,
    animationDuration: { default: "150ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    animationDelay: "300ms",
    animationFillMode: "backwards",
  },
  /** Pair with delayed for two labels in the same space. */
  untilDelayed: {
    animationName: reveal,
    animationDirection: "reverse",
    animationDuration: "0ms",
    animationDelay: "300ms",
    animationFillMode: "forwards",
  },
  /** A slow pulse for work in progress; still when motion is reduced. */
  pulse: {
    animationName: { default: pulse, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "1.5s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  /** A refresh icon's turn while its read runs; still when motion is reduced. */
  spin: {
    animationName: { default: spin, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "0.9s",
    animationDelay: "300ms",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
});
