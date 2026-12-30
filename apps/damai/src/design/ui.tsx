import * as stylex from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { File, FileText, FileImage, FileAudio, FileVideo, FileType2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { d, t } from "./tokens.stylex";
import { mime } from "../vault/transfer";

export const ui = stylex.create({
  row: { display: "flex", alignItems: "center", minWidth: 0 },
  col: { display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 },
  fill: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, minHeight: 0 },
  truncate: { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", minWidth: 0 },
  faint: { color: t.faint },
  muted: { color: t.muted },
  small: { fontSize: d.small },
  micro: { fontSize: d.micro },
  strong: { fontWeight: 600 },
  danger: { color: t.danger },
  accent: { color: t.accent },
  pad: { paddingInline: d.pad },
  action: {
    display: "inline-flex",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    fontWeight: 500,
    minHeight: 30,
    fontSize: d.ui,
    borderRadius: d.m,
    paddingInline: 10,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    transitionProperty: "background-color,color",
    transitionDuration: d.instant,
  },
  icon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    flexShrink: 0,
    width: 27,
    height: 27,
    borderRadius: d.s,
    color: { default: t.muted, ":hover": t.ink },
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    transitionProperty: "color,background-color",
    transitionDuration: d.instant,
    "@media (pointer:coarse)": { width: 38, height: 38, borderRadius: d.m },
  },
  iconActive: { color: t.ink, backgroundColor: t.chosen },
  on: { color: t.accent, backgroundColor: t.accentSoft },
  primary: {
    backgroundColor: { default: t.ink, ":hover": t.ink },
    color: t.canvas,
    opacity: { default: 1, ":hover": 0.9 },
  },
  outline: { backgroundColor: t.pop, boxShadow: t.miniShadow },
  selected: { backgroundColor: { default: t.chosen, ":hover": t.chosen }, color: t.ink },
  quiet: { fontSize: d.small, color: t.faint },
  tip: { fontSize: d.small, lineHeight: 1.5, color: t.muted, overflowWrap: "anywhere" },
  smallCap: { fontSize: d.micro, fontWeight: 500, color: t.faint, letterSpacing: ".008em" },
  key: {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
    fontSize: d.small,
    fontWeight: 400,
    color: t.faint,
    lineHeight: "17px",
    fontVariantNumeric: "tabular-nums",
    letterSpacing: ".03em",
  },
  keycap: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 19,
    height: 19,
    paddingInline: 4,
    fontSize: d.micro,
    borderRadius: 4,
    color: t.muted,
    boxShadow: t.miniShadow,
    backgroundColor: t.panel,
  },
  scroll: { overflow: "auto", overscrollBehavior: "contain" },
  field: {
    borderRadius: d.m,
    paddingBlock: 7,
    paddingInline: 10,
    backgroundColor: t.canvas,
    boxShadow: {
      default: "inset 0 0 0 1px var(--line)",
      ":focus": "inset 0 0 0 1.5px var(--ring)",
    },
    outlineStyle: "none",
    width: "100%",
  },
  separator: { height: 1, flexShrink: 0, marginBlock: 5, backgroundColor: t.border },
  divide: { width: 1, height: 14, marginInline: 5, backgroundColor: t.border, flexShrink: 0 },
  listItem: {
    display: "flex",
    width: "100%",
    alignItems: "center",
    gap: 9,
    fontSize: d.ui,
    minHeight: d.row,
    paddingInline: 8,
    overflow: "hidden",
    borderRadius: d.s,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    color: t.ink,
    "@media (pointer:coarse)": { minHeight: 42, fontSize: 15 },
  },
  empty: {
    height: "100%",
    width: "100%",
    display: "grid",
    placeContent: "center",
    color: t.faint,
    textAlign: "center",
    padding: 24,
    gap: 10,
  },
  sr: { position: "absolute", left: -10000, top: "auto", height: 1, width: 1, overflow: "hidden" },
});

type ButtonProps = Omit<ComponentProps<"button">, "style" | "className"> & {
  xstyle?: StyleXStyles;
};
export function Button({ xstyle, ...rest }: ButtonProps) {
  return <button type="button" {...stylex.props(ui.action, xstyle)} {...rest} />;
}
export function Icon({
  icon: Symbol,
  label,
  xstyle,
  size = 16,
  shortcut,
  ...rest
}: ButtonProps & { icon: LucideIcon; label: string; size?: number; shortcut?: string }) {
  return (
    <button
      type="button"
      {...stylex.props(ui.icon, xstyle)}
      data-hint={label}
      data-keys={shortcut ? keyNames(shortcut).join("") : undefined}
      aria-label={label}
      {...rest}
    >
      <Symbol size={size} aria-hidden />
    </button>
  );
}
export function fileIcon(path: string) {
  const type = mime(path);
  return type.startsWith("image/")
    ? FileImage
    : type.startsWith("audio/")
      ? FileAudio
      : type.startsWith("video/")
        ? FileVideo
        : type === "application/pdf"
          ? FileType2
          : type.startsWith("text/")
            ? FileText
            : File;
}
export function DocIcon({ path, size = 15 }: { path: string; size?: number }) {
  return createElement(fileIcon(path), { size, "aria-hidden": true });
}
export const apple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const labels: Record<string, string> = {
  Mod: apple ? "⌘" : "Ctrl",
  Meta: "⌘",
  Ctrl: apple ? "⌃" : "Ctrl",
  Alt: apple ? "⌥" : "Alt",
  Shift: "⇧",
  Enter: "↵",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowRight: "→",
  ArrowLeft: "←",
  Escape: "Esc",
  Backspace: "⌫",
  Space: "Space",
};
export function keyNames(chord: string) {
  return chord
    .split("+")
    .filter(Boolean)
    .map((k) => labels[k] ?? (k.length === 1 ? k.toUpperCase() : k));
}
export function Keys({ chord, caps = false }: { chord?: string; caps?: boolean }) {
  if (!chord) return null;
  const names = keyNames(chord);
  return (
    <kbd aria-hidden {...stylex.props(ui.key)}>
      {caps
        ? names.map((n, i) => (
            <span {...stylex.props(ui.keycap)} key={i}>
              {n}
            </span>
          ))
        : names.join(apple ? "" : " ")}
    </kbd>
  );
}
export function Label({ children }: { children: ReactNode }) {
  return <span {...stylex.props(ui.fill, ui.truncate)}>{children}</span>;
}
