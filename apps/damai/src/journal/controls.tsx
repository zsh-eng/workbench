import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";
import { ArrowLeft, X } from "lucide-react";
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
    minHeight: 32,
    textAlign: "left",
    paddingInline: 10,
    borderRadius: d.l,
    flexShrink: 0,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    "@media (pointer:coarse)": { minHeight: 44, fontSize: 16, paddingInline: 15, gap: 13 },
  },
  selected: { backgroundColor: t.chosen, fontWeight: 540 },
  glyph: { color: t.muted, flexShrink: 0 },
  sheet: {
    position: "relative",
    zIndex: 8,
    width: "clamp(320px, 31%, 420px)",
    flexShrink: 0,
    minHeight: 0,
    color: t.ink,
    backgroundColor: t.canvas,
    borderLeft: "1px solid var(--border)",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  compact: {
    position: "absolute",
    top: 52,
    right: 12,
    width: "min(calc(100% - 24px),340px)",
    borderWidth: 0,
    borderRadius: 18,
    boxShadow: t.shadow,
    backgroundColor: t.pop,
    maxHeight: "calc(100% - 64px - env(safe-area-inset-bottom))",
    transformOrigin: "top center",
    animationName: appear,
    animationDuration: "135ms",
    animationTimingFunction: d.ease,
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  strip: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    width: "100%",
    borderLeftWidth: 0,
    borderTop: "1px solid var(--border)",
    maxHeight: "75%",
    paddingBottom: "env(safe-area-inset-bottom)",
  },
  custom: { flex: 1, minWidth: 0 },
  mobile: {
    position: "absolute",
    inset: 0,
    width: "100%",
    borderWidth: 0,
    paddingBottom: "env(safe-area-inset-bottom)",
    animationName: enter,
    animationDuration: "165ms",
    animationTimingFunction: d.ease,
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  back: { paddingInlineStart: 5 },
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
    backgroundColor: "inherit",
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
export function useDismiss(close: (() => void) | undefined, menu = false) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useLayoutEffect(() => {
    const dismiss = (e: Event) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      // The inspector stays mounted when a second message menu opens.
      if (!menu && document.querySelector("[data-journal-menu]")) return;
      if (e instanceof KeyboardEvent && (e.key !== "Escape" || e.isComposing)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current?.();
    };
    window.addEventListener("keydown", dismiss, true);
    window.addEventListener("damai:journal-back", dismiss, true);
    return () => {
      window.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("damai:journal-back", dismiss, true);
    };
  }, [menu]);
}

export function Panel({
  heading,
  compact,
  strip,
  title,
  mobile,
  children,
  close,
}: {
  title: string;
  heading?: ReactNode;
  compact?: boolean;
  strip?: boolean;
  mobile: boolean;
  children: ReactNode;
  close: (() => void) | undefined;
}) {
  const panel = useRef<HTMLElement>(null);
  useDismiss(close);
  const back = mobile && !compact && !strip;
  useLayoutEffect(() => {
    const root = panel.current!;
    const main = strip ? root.parentElement?.querySelector("main") : null;
    if (main) main.inert = true;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!root.contains(trigger)) root.focus({ preventScroll: true });
    return () => {
      if (main) main.inert = false;
      if (root.contains(document.activeElement))
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) trigger?.focus({ preventScroll: true });
        });
    };
  }, [strip]);
  useLayoutEffect(() => {
    if (!compact) return;
    const root = panel.current!;
    const journal = root.closest("[data-journal]");
    const anchor = journal?.querySelector<HTMLElement>("header [data-calendar-trigger]");
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      root.style.right = Math.max(12, journal!.getBoundingClientRect().right - rect.right) + "px";
    } else root.style.right = "max(12px,calc(50% - 170px))";
    const outside = (e: Event) => {
      if (!root.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close?.();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [compact, close]);
  return (
    <section
      aria-label={title}
      tabIndex={-1}
      data-journal-panel=""
      data-journal-locked={close ? undefined : ""}
      {...stylex.props(s.sheet, compact && s.compact, back && s.mobile, strip && s.strip)}
      ref={panel}
    >
      <div {...stylex.props(s.head, back && s.back)}>
        {back && (
          <Icon glyph={ArrowLeft} size={19} label="Back" disabled={!close} onClick={close} />
        )}
        <span {...stylex.props(s.label, !!heading && s.custom)}>{heading ?? title}</span>
        {!back && <Icon glyph={X} size={17} label="Close" disabled={!close} onClick={close} />}
      </div>
      {children}
    </section>
  );
}
