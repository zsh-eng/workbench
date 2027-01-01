import { LoadingText } from "@/v2/primitives/LoadingText";
import { ariaKeys } from "@/v2/theme/keys";
import * as stylex from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import type { ComponentProps } from "react";
import { tooltip } from "@/v2/primitives/Tooltip";
import { motion } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

const reduced = "@media (prefers-reduced-motion: reduce)";
const live = ":hover:not(:disabled)";

const styles = stylex.create({
  labels: { display: "inline-grid", placeItems: "center" },
  label: { gridColumn: "1", gridRow: "1" },
  hidden: { visibility: "hidden" },
  button: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 28,
    paddingBlock: 0,
    paddingInline: 10,
    borderRadius: radius.sm,
    borderWidth: 0,
    backgroundColor: { default: "transparent", [live]: tokens.fill },
    boxShadow: `inset 0 0 0 1px ${tokens.lineStrong}`,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    fontWeight: 500,
    whiteSpace: "nowrap",
    // Disabled: `button:disabled` in @/web/reset.css gives the default cursor.
    cursor: "pointer",
    opacity: { default: 1, ":disabled": 0.4 },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 1,
    transform: {
      default: "none",
      ":active:not(:disabled)": "scale(0.97)",
      [reduced]: "none",
    },
    transitionProperty: "background-color, color, transform",
    transitionDuration: "140ms, 140ms, 120ms",
    transitionTimingFunction: `${ease.out}, ${ease.out}, ${ease.press}`,
  },
  ghost: {
    boxShadow: "none",
    color: { default: tokens.muted, [live]: tokens.text },
  },
  primary: {
    boxShadow: "none",
    color: tokens.canvas,
    backgroundColor: {
      default: tokens.text,
      [live]: `color-mix(in srgb, ${tokens.text} 88%, ${tokens.canvas})`,
    },
  },
  accent: {
    boxShadow: "none",
    color: "#ffffff",
    backgroundColor: {
      default: tokens.accent,
      [live]: `color-mix(in srgb, ${tokens.accent} 90%, #000000)`,
    },
  },
  danger: {
    boxShadow: "none",
    color: tokens.red,
    backgroundColor: {
      default: tokens.redSoft,
      [live]: `color-mix(in srgb, ${tokens.red} 20%, transparent)`,
    },
  },
  pill: { borderRadius: radius.pill },

  iconButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 26,
    height: 26,
    padding: 0,
    borderRadius: radius.sm,
    borderWidth: 0,
    backgroundColor: { default: "transparent", [live]: tokens.fill },
    color: { default: tokens.muted, [live]: tokens.text },
    // Disabled: `button:disabled` in @/web/reset.css gives the default cursor.
    cursor: "pointer",
    opacity: { default: 1, ":disabled": 0.35 },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 1,
    transform: {
      default: "none",
      ":active:not(:disabled)": "scale(0.95)",
      [reduced]: "none",
    },
    transitionProperty: "background-color, color, transform",
    transitionDuration: "140ms, 140ms, 120ms",
    transitionTimingFunction: `${ease.out}, ${ease.out}, ${ease.press}`,
  },
  // Classic Med's tool button: 28px and full-round, as in the bars.
  iconButtonPill: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    opacity: { default: 1, ":disabled": 0.4 },
  },
  iconButtonActive: {
    backgroundColor: tokens.fillStrong,
    color: tokens.text,
  },

  floatingPill: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingBlock: 0,
    paddingInline: 12,
    borderWidth: 0,
    borderRadius: radius.pill,
    backgroundColor: {
      default: tokens.menu,
      ":hover": `color-mix(in srgb, ${tokens.text} 6%, ${tokens.menu})`,
    },
    boxShadow: tokens.shadowFloat,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12,
    fontWeight: 500,
    lineHeight: 1,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transform: {
      default: "none",
      ":active": "scale(0.97)",
      [reduced]: "none",
    },
    transitionProperty: "background-color, transform",
    transitionDuration: "140ms, 120ms",
    transitionTimingFunction: `${ease.out}, ${ease.press}`,
  },
});

type ButtonElementProps = Omit<ComponentProps<"button">, "className" | "style">;

export type ButtonVariant = "outline" | "ghost" | "primary" | "accent" | "danger";

interface ButtonProps extends ButtonElementProps {
  /** `outline` is a hairline ring; `ghost` shows nothing until it is hovered. */
  variant?: ButtonVariant;
  pill?: boolean;
  /** A tooltip for a button whose text does not say enough. It is the window's, not the browser's. */
  title?: string;
  keys?: string;
  marker?: ReturnType<typeof stylex.defineMarker>;
  xstyle?: StyleXStyles;
}

/* oxlint-disable react/button-has-type -- each button here takes `type` from its parameters; the default is "button". */

/** A text button, 28px high. `xstyle` changes its size or alignment for one place. */
export function Button({
  variant = "outline",
  pill,
  xstyle,
  type = "button",
  title,
  keys,
  marker,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      aria-keyshortcuts={keys ? ariaKeys(keys) : rest["aria-keyshortcuts"]}
      {...tooltip(title, keys)}
      {...stylex.props(
        styles.button,
        variant !== "outline" && styles[variant],
        pill && styles.pill,
        xstyle,
        marker,
      )}
    />
  );
}

interface IconButtonProps extends ButtonElementProps {
  /** What the button does: its accessible name, since it shows no text. */
  "aria-label": string;
  /**
   * The words of the button's tooltip, when they differ from `aria-label`.
   * It is the window's tooltip (`Tooltip.tsx`), not the browser's.
   */
  title?: string;
  /** The keys that do the same, shown in the tooltip ("⌘K"). */
  keys?: string;
  /** A marker from `theme/markers.stylex.ts`, for an icon whose parts follow the button's hover. */
  marker?: ReturnType<typeof stylex.defineMarker>;
  /** Holds the pressed look, for a toggle that is on or a menu that is open. */
  active?: boolean;
  /** `pill` is the 28px full-round button of a bar; the default is a 26px square. */
  shape?: "square" | "pill";
  xstyle?: StyleXStyles;
}

/** A button for one icon: a 26px square, or a 28px pill in a bar. Its name shows in a tooltip. */
export function IconButton({
  active,
  shape = "square",
  xstyle,
  type = "button",
  title,
  keys,
  marker,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      aria-keyshortcuts={keys && ariaKeys(keys)}
      {...tooltip(title ?? rest["aria-label"], keys)}
      {...stylex.props(
        styles.iconButton,
        shape === "pill" && styles.iconButtonPill,
        active && styles.iconButtonActive,
        xstyle,
        marker,
      )}
    />
  );
}

interface FloatingPillProps extends ButtonElementProps {
  xstyle?: StyleXStyles;
}

/** A pill that floats over content, such as "New output below" in a thread. */
export function FloatingPill({ xstyle, type = "button", ...rest }: FloatingPillProps) {
  return <button type={type} {...rest} {...stylex.props(styles.floatingPill, xstyle)} />;
}

// Both labels share a cell. A slow operation still has a visible status with
// reduced motion, and a quick one doesn't change either label or width.
export function ActionLabel({
  active,
  label,
  pending,
}: {
  active: boolean;
  label: string;
  pending: string;
}) {
  return (
    <span {...stylex.props(styles.labels)}>
      <span {...stylex.props(styles.label, active && motion.untilDelayed)}>{label}</span>
      <span {...stylex.props(styles.label, !active && styles.hidden)}>
        {active ? <LoadingText action>{pending}</LoadingText> : pending}
      </span>
    </span>
  );
}
