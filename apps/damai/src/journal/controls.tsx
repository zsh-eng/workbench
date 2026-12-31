import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";
import { X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";

const appear = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(5px) scale(.976)" },
  to: { opacity: 1, transform: "translateY(0) scale(1)" },
});
const enter = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(18px)" },
  to: { opacity: 1, transform: "translateY(0)" },
});
const s = stylex.create({
  button: {
    display: "inline-flex",
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    color: { default: t.muted, ":hover": t.ink },
    width: 32,
    height: 32,
    borderRadius: 99,
    transitionProperty: "background-color,color",
    transitionDuration: "85ms",
    "@media (pointer:coarse)": { width: 44, height: 44 },
    ":disabled": { opacity: 0.42 },
  },
  on: { color: t.accent, backgroundColor: t.accentSoft },
  strong: { color: t.canvas, backgroundColor: t.ink },
  card: {
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    padding: 5,
    display: "flex",
    flexDirection: "column",
    borderRadius: 15,
    minWidth: 188,
    maxWidth: "min(300px,calc(100vw - 24px))",
    overflowY: "auto",
    overscrollBehavior: "contain",
    maxHeight: "min(64dvh,420px)",
    color: t.ink,
    animationName: appear,
    animationDuration: "155ms",
    animationTimingFunction: d.ease,
    transformOrigin: "bottom left",
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  item: {
    display: "flex",
    width: "100%",
    gap: 11,
    letterSpacing: "-.005em",
    fontSize: d.ui,
    fontWeight: 455,
    alignItems: "center",
    minHeight: 34,
    textAlign: "left",
    paddingInline: 10,
    borderRadius: d.l,
    flexShrink: 0,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    "@media (pointer:coarse)": { minHeight: 46, fontSize: 16, paddingInline: 15, gap: 13 },
  },
  selected: { backgroundColor: t.chosen, fontWeight: 540 },
  glyph: { color: t.muted, flexShrink: 0 },
  sheet: {
    position: "fixed",
    inset: 0,
    margin: "auto",
    width: "min(94vw,442px)",
    maxWidth: "none",
    color: t.ink,
    backgroundColor: t.pop,
    borderRadius: 22,
    padding: 0,
    borderWidth: 0,
    maxHeight: "min(80dvh,740px)",
    boxShadow: t.shadow,
    overflowY: "auto",
    overscrollBehavior: "contain",
    animationName: enter,
    animationDuration: "195ms",
    animationTimingFunction: d.ease,
    "::backdrop": { backgroundColor: t.shade },
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  compact: {
    width: "min(94vw,340px)",
    borderRadius: 18,
    marginTop: "calc(47px + env(safe-area-inset-top))",
    marginRight: "calc(16px + env(safe-area-inset-right))",
    maxHeight: "calc(100dvh - 60px - env(safe-area-inset-top))",
    transformOrigin: "top right",
    animationName: appear,
    animationDuration: "135ms",
    "::backdrop": { backgroundColor: "transparent" },
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  custom: { flex: 1, minWidth: 0 },
  mobile: {
    width: "100%",
    marginBottom: 0,
    paddingBottom: "env(safe-area-inset-bottom)",
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  head: {
    display: "flex",
    gap: 10,
    alignItems: "center",
    padding: "10px 12px 8px 20px",
    fontWeight: 595,
    fontSize: 15,
    letterSpacing: "-.018em",
    position: "sticky",
    top: 0,
    zIndex: 2,
    backgroundColor: t.pop,
  },
  label: { marginRight: "auto" },
});
type CommandProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  label: string;
  glyph: LucideIcon;
  size?: number;
  chosen?: boolean;
  strong?: boolean;
};
export function Icon({ glyph: Glyph, label, size = 18, chosen, strong, ...props }: CommandProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...stylex.props(s.button, chosen && s.on, strong && s.strong)}
      {...props}
    >
      <Glyph size={size} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
export function Option({ glyph: Glyph, label, chosen, ...props }: CommandProps) {
  return (
    <button type="button" {...stylex.props(s.item, chosen && s.selected)} {...props}>
      <Glyph {...stylex.props(s.glyph)} size={17} strokeWidth={1.75} aria-hidden />
      {label}
    </button>
  );
}
export function Options({
  label,
  children,
  dismiss,
}: {
  label: string;
  children: ReactNode;
  dismiss: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = container.current!;
    const pointer = (e: Event) => {
      if (!panel.parentElement?.parentElement?.contains(e.target as Node)) dismiss();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
        return;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const items = [...panel.querySelectorAll("button:not(:disabled)")];
      const i = items.indexOf(document.activeElement!);
      (
        items[(items.length + i + (e.key === "ArrowUp" ? -1 : 1)) % items.length] as HTMLElement
      )?.focus();
    };
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [dismiss]);
  return (
    <div role="group" aria-label={label} {...stylex.props(s.card)} ref={container}>
      {children}
    </div>
  );
}
export function Sheet({
  heading,
  compact,
  title,
  mobile,
  children,
  close,
}: {
  title: string;
  heading?: ReactNode;
  compact?: boolean;
  mobile: boolean;
  children: ReactNode;
  close: (() => void) | undefined;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const root = panel.current!;
    root.showModal();
    return () => root.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      data-journal-locked={close ? undefined : ""}
      {...stylex.props(s.sheet, compact && !mobile && s.compact, mobile && s.mobile)}
      ref={panel}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            close?.();
        }
      }}
    >
      <div {...stylex.props(s.head)}>
        <span {...stylex.props(s.label, !!heading && s.custom)}>{heading ?? title}</span>
        <Icon glyph={X} size={17} label="Close" disabled={!close} onClick={close} />
      </div>
      {children}
    </dialog>
  );
}
