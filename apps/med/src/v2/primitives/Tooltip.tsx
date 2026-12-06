import * as stylex from "@stylexjs/stylex";
import { useTooltip } from "@/v2/primitives/use-tooltip";
import { ease, font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * The attributes that give a control the window's tooltip: a short name, and
 * the keys that do the same. `IconButton` sets them from its `title` or its
 * `aria-label`; use this for other elements. A control with these has no
 * `title` attribute: the browser's own tooltip is slow and would show too.
 */
export function tooltip(label: string | undefined, keys?: string) {
  if (!label) return {};
  return { "data-tooltip": label, "data-tooltip-keys": keys };
}

/** The whole of a name, shown only while the element cuts it. */
export function clippedTooltip(label: string) {
  return { "data-tooltip": label, "data-tooltip-when": "clipped" };
}

/** Draws the window's one tooltip. Mount it once, inside the theme scope. */
export function TooltipLayer() {
  const tip = useTooltip();
  if (!tip) return null;
  return (
    <div
      role="tooltip"
      {...stylex.props(
        styles.tip,
        styles.at(tip.top, tip.bottom, tip.left, tip.right),
        tip.centred && styles.centred,
        !tip.instant && styles.enter,
      )}
    >
      {tip.label}
      {tip.keys && <span {...stylex.props(styles.keys)}>{tip.keys}</span>}
    </div>
  );
}

const reduced = "@media (prefers-reduced-motion: reduce)";

const appear = stylex.keyframes({
  from: { opacity: 0 },
  to: { opacity: 1 },
});

const styles = stylex.create({
  // Classic Med's tooltip: 28px high, 11.5px text, on the menu surface.
  tip: {
    position: "fixed",
    zIndex: 150,
    display: "flex",
    alignItems: "center",
    gap: 10,
    minHeight: 28,
    maxWidth: "min(320px, 90vw)",
    boxSizing: "border-box",
    paddingBlock: 5,
    paddingInline: 8,
    borderRadius: 7,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowFloat,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 11.5,
    lineHeight: 1.4,
    // As wide as its words, up to the most; a long name wraps.
    width: "max-content",
    overflowWrap: "anywhere",
    pointerEvents: "none",
  },
  at: (top: number | null, bottom: number | null, left: number | null, right: number | null) => ({
    top,
    bottom,
    left,
    right,
  }),
  centred: { transform: "translateX(-50%)" },
  enter: {
    animationName: { default: appear, [reduced]: "none" },
    animationDuration: "120ms",
    animationTimingFunction: ease.out,
  },
  keys: { color: tokens.faint },
});
