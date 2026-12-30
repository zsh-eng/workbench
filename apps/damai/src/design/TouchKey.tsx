import * as stylex from "@stylexjs/stylex";
import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { Material, type MaterialName } from "./Material";
import { android } from "./platform";
import { d, t, keyMarker } from "./tokens.stylex";

const s = stylex.create({
  key: {
    display: "inline-flex",
    justifyContent: "center",
    alignItems: "center",
    width: 44,
    height: 44,
    flexShrink: 0,
    color: t.ink,
    borderRadius: 48,
    transitionDuration: d.instant,
    transitionProperty: "background-color",
    backgroundColor: { default: "transparent", ":active": t.chosen },
    "@media (hover:hover)": { backgroundColor: { ":hover": t.hover } },
  },
  android: { width: 48, height: 48, color: t.muted },
  face: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    transform: { default: "scale(1)", [stylex.when.ancestor(":active", keyMarker)]: "scale(.93)" },
    transitionDuration: "135ms",
    transitionTimingFunction: d.ease,
    transitionProperty: "transform",
  },
});

// The touch target stays fixed while the image gives press feedback.
export function TouchKey({
  label,
  icon: Symbol,
  glyph,
  size = 21,
  xstyle,
  ...props
}: Omit<ComponentProps<"button">, "style" | "className"> & {
  label: string;
  icon: LucideIcon;
  glyph?: MaterialName;
  size?: number;
  xstyle?: stylex.StyleXStyles;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      {...stylex.props(keyMarker, s.key, android && s.android, xstyle)}
      {...props}
    >
      <span {...stylex.props(s.face)}>
        {android && glyph ? (
          <Material name={glyph} />
        ) : (
          <Symbol size={android ? 23 : size} strokeWidth={android ? 2 : 1.95} aria-hidden />
        )}
      </span>
    </button>
  );
}
