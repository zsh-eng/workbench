import { useId } from "react";
import type { HighlightNib } from "../paper/paper-preference";

/**
 * The nib's own outline, above the collar: a chisel's wedge, cut on a
 * slant; a bullet's dome; a fine nib's narrow point.
 */
const NIB_PATHS: Record<Exclude<HighlightNib, "plain">, string> = {
  chisel:
    "M11.5 27 L11.5 16.5 Q11.5 14.6 13.2 13.8 L22.4 9.2 Q24.5 8.2 24.5 10.5 L24.5 27 Z",
  bullet: "M12 27 L12 15 A6 6 0 0 1 24 15 L24 27 Z",
  fine: "M13.5 27 L16.6 10.5 Q18 7.5 19.4 10.5 L22.5 27 Z",
};

/**
 * A highlighter standing upright, drawn for the Highlights picker: a
 * barrel, shoulder and collar in the panel's greys, an ink band, and its
 * nib in the ink. Plain wears its cap, as a pen that draws no strokes.
 * Colours come from App.css (`.reader-pen`), so it follows the paper.
 */
export function PenArt({ nib }: { nib: HighlightNib }) {
  const id = useId();
  const barrel = `${id}-barrel`;
  return (
    <svg
      viewBox="0 0 36 132"
      width="40"
      height="147"
      aria-hidden="true"
      className="reader-pen"
    >
      <defs>
        <linearGradient id={barrel} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: "var(--pen-edge)" }} />
          <stop offset="0.28" style={{ stopColor: "var(--pen-light)" }} />
          <stop offset="0.55" style={{ stopColor: "var(--pen-mid)" }} />
          <stop offset="0.78" style={{ stopColor: "var(--pen-light)" }} />
          <stop offset="1" style={{ stopColor: "var(--pen-edge)" }} />
        </linearGradient>
      </defs>
      <rect x="5" y="44" width="26" height="88" fill={`url(#${barrel})`} />
      {nib === "plain" ? (
        <>
          <rect
            x="4"
            y="8"
            width="28"
            height="48"
            rx="7"
            fill={`url(#${barrel})`}
          />
          <rect
            x="4"
            y="47"
            width="28"
            height="6"
            style={{ fill: "var(--pen-ink)" }}
          />
          <rect
            x="25"
            y="12"
            width="3"
            height="30"
            rx="1.5"
            style={{ fill: "var(--pen-edge)" }}
          />
        </>
      ) : (
        <>
          <path d={NIB_PATHS[nib]} style={{ fill: "var(--pen-nib)" }} />
          <path
            d="M5 46 C5 39 10.5 37 10.5 31 L25.5 31 C25.5 37 31 39 31 46 Z"
            fill={`url(#${barrel})`}
          />
          <rect
            x="10.5"
            y="26"
            width="15"
            height="5"
            rx="1"
            style={{ fill: "var(--pen-edge)" }}
          />
          <rect
            x="5"
            y="56"
            width="26"
            height="8"
            style={{ fill: "var(--pen-ink)" }}
          />
        </>
      )}
    </svg>
  );
}
