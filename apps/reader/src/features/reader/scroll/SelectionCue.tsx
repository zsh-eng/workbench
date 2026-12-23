import { ArrowDown } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { SelectionDrag } from "./follow-selection";
import type { PageBreakSelection } from "./use-page-break-selection";

interface Press extends SelectionDrag {
  id: number;
  selection: PageBreakSelection;
  originX: number;
  moved: boolean;
  following: boolean;
}

/** Leave the native knob free. The text and arrow share one touch target.
 * Keep that target mounted (and captured) through the change of layout. */
export function SelectionCue({
  offered,
  follow,
  capture,
  visit,
}: {
  offered: PageBreakSelection | null;
  follow: boolean;
  capture: () => PageBreakSelection | null;
  visit: (from: PageBreakSelection | null, drag?: SelectionDrag) => boolean;
}) {
  const reduced = useReducedMotion();
  const press = useRef<Press | null>(null);
  const [held, setHeld] = useState<PageBreakSelection | null>(null);
  const [pull, setPull] = useState(0);
  const cancel = () => {
    if (press.current) press.current.state = "cancelled";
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
      if (press.current) press.current.state = "cancelled";
    };
  }, []);
  const snapshot = held ?? offered;
  if (!snapshot) return null;
  const { cut, page, fontFamily, continuation, otherPageNumber } = snapshot;
  const width = page.right - page.left;
  const knob = Math.min(width - 12, Math.max(12, cut.right - page.left));
  const room = document.documentElement.clientHeight - cut.bottom;
  const compact = room < 55;
  const height = compact ? 44 : 55;
  const label = "Extend selection to page " + otherPageNumber;
  const line = (
    <span
      className="block overflow-hidden whitespace-nowrap text-left font-normal text-foreground/80"
      style={{
        fontFamily,
        fontSize: snapshot.fontSize,
        lineHeight: compact ? "20px" : "24px",
        background: "linear-gradient(to right,var(--selection),transparent)",
        maskImage: "linear-gradient(to right,black 63%,transparent)",
      }}
    >
      {continuation.beyond}
    </span>
  );
  return (
    <motion.button
      type="button"
      data-reader-spill-tab="end"
      data-selection-cue={follow ? "follow" : "extend"}
      aria-label={label + ": “" + continuation.beyond + "”"}
      initial={{ opacity: 0, y: reduced ? 0 : -3 }}
      animate={{ opacity: press.current?.following ? 0 : 1, y: 0 }}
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
          x: e.clientX,
          y: e.clientY,
          moved: false,
          following: false,
          state: "down",
        };
        setHeld(selection);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        p.x = e.clientX;
        p.y = e.clientY;
        const dy = p.y - p.originY;
        p.moved ||= Math.hypot(p.x - p.originX, dy) > 6;
        if (p.following) return;
        if (follow && dy >= 14) p.following = visit(p.selection, p);
        setPull(Math.min(1, Math.max(0, dy / (follow ? 14 : 26))));
      }}
      onPointerUp={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        p.x = e.clientX;
        p.y = e.clientY;
        p.state = "released";
        if (!p.following && (!p.moved || e.clientY - p.originY >= 26))
          visit(p.selection);
        press.current = null;
        setHeld(null);
        setPull(0);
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
        top: cut.bottom + 1,
        left: page.left,
        width,
        height,
        color: "color-mix(in oklab,var(--blue-line) 65%,var(--foreground))",
      }}
    >
      {follow ? (
        <span className="relative flex h-full flex-col justify-start text-left">
          <span
            style={{
              width: knob > width * 0.5 ? knob - 15 : width,
              paddingLeft: knob > width * 0.5 ? 0 : knob + 15,
            }}
          >
            {line}
          </span>
          <span
            className="mt-1 text-[12px]"
            style={{ textAlign: knob < width * 0.5 ? "right" : "left" }}
          >
            Drag to select on page {otherPageNumber}
          </span>
          <svg
            className="absolute"
            width="24"
            height="35"
            viewBox="0 0 24 35"
            style={{
              left: knob - 12,
              top: compact ? 6 : 10,
              transform: "translateY(" + (reduced ? 0 : pull * 5) + "px)",
            }}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M12 4v18" strokeDasharray="1 4" />
            <path d="m7 19 5 5 5-5" />
          </svg>
        </span>
      ) : (
        <span
          className="flex h-full flex-col justify-center gap-1.5"
          style={{
            transform: "translateY(" + (reduced ? 0 : pull * 7) + "px)",
          }}
        >
          <span className="flex items-center gap-1 before:mr-1 before:h-px before:flex-1 before:bg-border after:ml-1 after:h-px after:flex-1 after:bg-border">
            <ArrowDown className="size-3.5" aria-hidden />
            {label}
          </span>
          {!compact && line}
        </span>
      )}
    </motion.button>
  );
}
