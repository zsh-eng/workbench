import { focusSidebarToggle } from "@/v2/effects/focus";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { IconButton } from "@/v2/primitives/controls";
import { sidebarToggle } from "@/v2/theme/markers.stylex";

// The sidebar and its toggle mount and unmount at once, and the toggle of the
// other state takes the same corner. A toggle remembers that it was pressed,
// so that the next one plays the change once, and not on a page load.
let pendingMorph = false;
let clearMorph: ReturnType<typeof setTimeout> | undefined;

function markToggled() {
  pendingMorph = true;
  clearTimeout(clearMorph);
  clearMorph = setTimeout(() => {
    pendingMorph = false;
  }, 250);
}

function takeMorph() {
  const morph = pendingMorph;
  pendingMorph = false;
  return morph;
}

/**
 * The left sidebar's toggle, with classic Med's icon. Open: the left pane is
 * filled and a chevron points in; hover moves it 1px to the left. Closed: the
 * pane is empty and the chevron points out. The change between the two takes
 * 200ms; the sidebar itself shows and hides at once.
 */
export function SidebarToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  // Read once when it mounts: whether this toggle follows a press.
  const [animate] = useState(takeMorph);
  return (
    <IconButton
      shape="pill"
      data-slot="sidebar-toggle"
      aria-label={open ? "Hide sidebar" : "Show sidebar"}
      aria-pressed={open}
      keys="Mod+B"
      marker={sidebarToggle}
      xstyle={styles.toggle}
      onClick={(event) => {
        markToggled();
        onToggle();
        if (!event.detail) focusSidebarToggle();
      }}
    >
      <svg
        width={15}
        height={15}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.45}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        {...stylex.props(styles.svg)}
      >
        <rect x="1.75" y="2.5" width="12.5" height="11" rx="2.25" />
        <rect
          x="2.5"
          y="3.25"
          width="3.75"
          height="9.5"
          rx="1.1"
          fill="currentColor"
          stroke="none"
          {...stylex.props(
            styles.pane,
            open ? styles.paneOpen : styles.paneClosed,
            animate && (open ? styles.paneToOpen : styles.paneToClosed),
          )}
        />
        <line
          x1="6.25"
          y1="2.75"
          x2="6.25"
          y2="13.25"
          {...stylex.props(
            styles.rail,
            open ? styles.railOpen : styles.railClosed,
            animate && (open ? styles.railToOpen : styles.railToClosed),
          )}
        />
        <path
          d="m10.75 6.25-1.75 1.75 1.75 1.75"
          {...stylex.props(
            styles.chevron,
            open ? styles.chevronOpen : styles.chevronClosed,
            animate && (open ? styles.chevronToOpen : styles.chevronToClosed),
          )}
        />
      </svg>
    </IconButton>
  );
}

const reduced = "@media (prefers-reduced-motion: reduce)";
// The hover move is for a pointer that can rest: after a tap it would stay.
const hoverFine = "@media (any-hover: hover) and (any-pointer: fine)";
const MORPH = "200ms";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const paneToOpen = stylex.keyframes({
  from: { transform: "scaleX(0.15)", opacity: 0 },
  to: { transform: "scaleX(1)", opacity: 0.32 },
});
const paneToClosed = stylex.keyframes({
  from: { transform: "scaleX(1)", opacity: 0.32 },
  to: { transform: "scaleX(0.15)", opacity: 0 },
});
const railToOpen = stylex.keyframes({
  from: { transform: "translateX(-1.35px)" },
  to: { transform: "translateX(0px)" },
});
const railToClosed = stylex.keyframes({
  from: { transform: "translateX(0px)" },
  to: { transform: "translateX(-1.35px)" },
});
const chevronToOpen = stylex.keyframes({
  from: { transform: "translateX(0.5px) scaleX(-1)", opacity: 0.55 },
  to: { transform: "translateX(0px) scaleX(1)", opacity: 0.9 },
});
const chevronToClosed = stylex.keyframes({
  from: { transform: "translateX(0px) scaleX(1)", opacity: 0.9 },
  to: { transform: "translateX(0.5px) scaleX(-1)", opacity: 0.72 },
});

const styles = stylex.create({
  toggle: { flexShrink: 0, transform: "none" },
  svg: { flexShrink: 0, overflow: "visible" },
  pane: {
    transformBox: "fill-box",
    transformOrigin: "left center",
    transitionProperty: "transform, opacity",
    transitionDuration: { default: "150ms", [reduced]: "0ms" },
    transitionTimingFunction: EASE,
  },
  paneOpen: { opacity: 0.32, transform: "scaleX(1)" },
  paneClosed: { opacity: 0, transform: "scaleX(0.15)" },
  paneToOpen: {
    animationName: { default: paneToOpen, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
    animationFillMode: "both",
  },
  paneToClosed: {
    animationName: { default: paneToClosed, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
    animationFillMode: "both",
  },
  rail: {
    transitionProperty: "transform",
    transitionDuration: { default: "150ms", [reduced]: "0ms" },
    transitionTimingFunction: EASE,
  },
  // While the button is hovered, the rail and the chevron move up to 1px.
  railOpen: {
    transform: {
      default: "translateX(0px)",
      [hoverFine]: {
        default: "translateX(0px)",
        [stylex.when.ancestor(":hover", sidebarToggle)]: "translateX(-0.55px)",
      },
    },
  },
  railClosed: {
    transform: {
      default: "translateX(-1.35px)",
      [hoverFine]: {
        default: "translateX(-1.35px)",
        [stylex.when.ancestor(":hover", sidebarToggle)]: "translateX(-0.7px)",
      },
    },
  },
  railToOpen: {
    animationName: { default: railToOpen, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
  },
  railToClosed: {
    animationName: { default: railToClosed, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
  },
  chevron: {
    transformBox: "fill-box",
    transformOrigin: "center",
    transitionProperty: "transform, opacity",
    transitionDuration: { default: "150ms", [reduced]: "0ms" },
    transitionTimingFunction: EASE,
  },
  chevronOpen: {
    opacity: 0.85,
    transform: {
      default: "translateX(0px) scaleX(1)",
      [hoverFine]: {
        default: "translateX(0px) scaleX(1)",
        [stylex.when.ancestor(":hover", sidebarToggle)]: "translateX(-0.8px) scaleX(1)",
      },
    },
  },
  chevronClosed: {
    opacity: 0.72,
    transform: {
      default: "translateX(0.35px) scaleX(-1)",
      [hoverFine]: {
        default: "translateX(0.35px) scaleX(-1)",
        [stylex.when.ancestor(":hover", sidebarToggle)]: "translateX(1.15px) scaleX(-1)",
      },
    },
  },
  chevronToOpen: {
    animationName: { default: chevronToOpen, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
  },
  chevronToClosed: {
    animationName: { default: chevronToClosed, [reduced]: "none" },
    animationDuration: MORPH,
    animationTimingFunction: EASE,
  },
});
