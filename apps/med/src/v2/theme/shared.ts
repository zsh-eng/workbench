import * as stylex from "@stylexjs/stylex";
import { font } from "@/v2/theme/tokens.stylex";

const pulse = stylex.keyframes({
  "0%": { opacity: 1 },
  "50%": { opacity: 0.35 },
  "100%": { opacity: 1 },
});
const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

/** Type treatments that many surfaces share. */
export const text = stylex.create({
  /** Code, paths, branches, and counts that line up in columns. */
  mono: { fontFamily: font.mono, fontVariantNumeric: "tabular-nums" },
  /** Figures in UI type that must not shift as they change. */
  num: { fontVariantNumeric: "tabular-nums" },
  /** One line that ends in an ellipsis. */
  truncate: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
});

export const motion = stylex.create({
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
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
});
