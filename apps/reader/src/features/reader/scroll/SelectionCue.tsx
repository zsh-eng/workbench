import { ArrowDown, ArrowUp } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { PageBreakSelection } from "./use-page-break-selection";

interface Press {
  originY: number;
  id: number;
  selection: PageBreakSelection;
  originX: number;
  moved: boolean;
}

/** Both page edges use the same gesture. Keep the selection captured on
 * press in case the browser collapses it before release. */
export function SelectionCue({
  offered,
  capture,
  visit,
}: {
  offered: PageBreakSelection | null;
  capture: () => PageBreakSelection | null;
  visit: (from: PageBreakSelection | null) => void;
}) {
  const reduced = useReducedMotion();
  const press = useRef<Press | null>(null);
  const [held, setHeld] = useState<PageBreakSelection | null>(null);
  const [pull, setPull] = useState(0);
  const cancel = () => {
    press.current = null;
    setHeld(null);
    setPull(0);
  };
  useEffect(() => {
    // A system gesture can take the release away from the captured button.
    const restart = (event: PointerEvent) => {
      if (event.isPrimary && press.current) cancel();
    };
    document.addEventListener("pointerdown", restart, true);
    document.addEventListener("visibilitychange", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    return () => {
      document.removeEventListener("pointerdown", restart, true);
      document.removeEventListener("visibilitychange", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
    };
  }, []);
  const snapshot = held ?? offered;
  if (!snapshot) return null;
  const { cut, page, fontFamily, continuation, otherPageNumber } = snapshot;
  const previous = continuation.edge === "start";
  const direction = previous ? -1 : 1;
  const Arrow = previous ? ArrowUp : ArrowDown;
  const room = previous
    ? cut.top
    : document.documentElement.clientHeight - cut.bottom;
  const inset = previous ? "safe-area-inset-top" : "safe-area-inset-bottom";
  const label = "Extend selection to page " + otherPageNumber;
  const gradient = previous ? "to left" : "to right";
  return (
    <motion.button
      type="button"
      data-selection-edge={continuation.edge}
      data-selection-cue="extend"
      aria-label={label + ": “" + continuation.beyond + "”"}
      initial={{ opacity: 0, y: reduced ? 0 : -3 * direction }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.14 }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        // Capture while the selection still exists. A touch can collapse it
        // before the first drag event or the release.
        const selection = capture();
        if (!selection) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = {
          id: e.pointerId,
          selection,
          originX: e.clientX,
          originY: e.clientY,
          moved: false,
        };
        setHeld(selection);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        const distance = direction * (e.clientY - p.originY);
        p.moved ||= Math.hypot(e.clientX - p.originX, distance) > 6;
        setPull(Math.min(1, Math.max(0, distance / 26)));
      }}
      onPointerUp={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        cancel();
        if (!p.moved || direction * (e.clientY - p.originY) >= 26)
          visit(p.selection);
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId === press.current?.id) cancel();
      }}
      onPointerCancel={cancel}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.detail === 0) visit(capture());
      }}
      className="fixed z-30 touch-none bg-background text-[12px] font-semibold select-none"
      style={{
        ...(previous
          ? { bottom: `calc(100% - ${cut.top - 1}px)` }
          : { top: cut.bottom + 1 }),
        left: page.left,
        width: page.right - page.left,
        // Keep the label clear of the notch and the selection itself.
        height: `clamp(0px, calc(${room - 1}px - env(${inset}, 0px)), 55px)`,
        containerType: "size",
        color: "color-mix(in oklab,var(--blue-line) 65%,var(--foreground))",
      }}
    >
      <span
        className="flex h-full flex-col justify-center gap-1.5"
        style={{
          flexDirection: previous ? "column-reverse" : "column",
          transform: `translateY(${reduced ? 0 : direction * pull * 7}px)`,
        }}
      >
        <span className="flex items-center gap-1 before:mr-1 before:h-px before:flex-1 before:bg-border after:ml-1 after:h-px after:flex-1 after:bg-border">
          <Arrow className="size-3.5" aria-hidden />
          {label}
        </span>
        <span
          className="hidden overflow-hidden whitespace-nowrap font-normal text-foreground/80 [@container(height>=54px)]:block"
          style={{
            fontFamily,
            fontSize: snapshot.fontSize,
            lineHeight: "24px",
            textAlign: previous ? "right" : "left",
            background: `linear-gradient(${gradient},var(--selection),transparent)`,
            maskImage: `linear-gradient(${gradient},black 63%,transparent)`,
          }}
        >
          <span
            className="inline-block min-w-full"
            style={{ float: previous ? "right" : "left" }}
          >
            {continuation.beyond}
          </span>
        </span>
      </span>
    </motion.button>
  );
}
