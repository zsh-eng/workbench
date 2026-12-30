import { useEffect, useRef } from "react";
import * as stylex from "@stylexjs/stylex";
import { flushSync } from "react-dom";
import { Search } from "lucide-react";
import { t } from "../design/tokens.stylex";
import { haptic } from "../design/haptics";
import { resist, spring } from "../design/spring";

const s = stylex.create({
  glyph: {
    position: "absolute",
    top: 54,
    left: "calc(50% - 18px)",
    display: "grid",
    placeItems: "center",
    pointerEvents: "none",
    opacity: 0,
    color: t.accent,
    width: 36,
    height: 36,
    zIndex: 3,
    backgroundColor: t.canvas,
    borderRadius: 99,
  },
});
// A long timeline seldom rests at its top. Always accept a pull from
// the header. Elsewhere the scroll view owns the touch until its start.
export function Pull({ open }: { open: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const cue = ref.current!,
      host = cue.parentElement!,
      port = host.querySelector<HTMLElement>("[data-stream]")!;
    const reduced = matchMedia("(prefers-reduced-motion:reduce)");
    let clear: (() => void) | undefined;
    const start = (down: TouchEvent) => {
      clear?.();
      if (down.touches.length !== 1 || !(down.target instanceof Element)) return;
      const title = down.target.closest("header");
      if (
        !title &&
        (!port.contains(down.target) ||
          port.scrollTop > 1 ||
          down.target.closest("a,button,input,textarea"))
      )
        return;
      if (title && down.target.closest("[role=group]")) return;
      const initial = down.touches[0],
        x = initial.clientX,
        y = initial.clientY;
      let active = false,
        armed = false,
        tapped = false,
        offset = 0,
        velocity = 0,
        time = down.timeStamp;
      const motion = new AbortController();
      const finish = (e?: TouchEvent) => {
        clear = undefined;
        motion.abort();
        if (!active) return;
        const commit = !!e && armed;
        port.style.removeProperty("transform");
        const alpha = Number(cue.style.opacity);
        cue.style.opacity = "0";
        if (!reduced.matches) {
          const duration = commit ? 150 : 245;
          const path = spring(offset, 0, Math.max(-1, Math.min(1, velocity * 0.22)), duration);
          port.animate(
            path.points.map((h) => ({ transform: "translate3d(0," + h + "px,0)" })),
            { duration },
          );
          cue.animate([{ opacity: alpha }, { opacity: 0 }], { duration: 95 });
        }
        if (commit) {
          if (e.cancelable) e.preventDefault();
          // Keep WebKit’s transient user activation through search focus.
          flushSync(open);
          host
            .querySelector<HTMLInputElement>("[role=search] input")
            ?.focus({ preventScroll: true });
        }
      };
      clear = () => finish();
      const move = (e: TouchEvent) => {
        if (e.touches.length !== 1) return finish();
        const dx = e.touches[0].clientX - x,
          dy = e.touches[0].clientY - y;
        if (!active) {
          if (Math.abs(dx) + Math.abs(dy) < 6) return;
          if (dy <= 0 || dy < Math.abs(dx) * 1.18 || !e.cancelable) return finish();
          active = true;
          for (const a of port.getAnimations()) a.cancel();
          haptic("prepare");
        }
        if (e.cancelable) e.preventDefault();
        armed = dy >= (armed ? 43 : 69);
        if (armed && !tapped) {
          haptic("tick");
          tapped = true;
        }
        const distance = Math.max(dy, 0);
        const height = Math.min(distance, 69) * 0.72 + resist(Math.max(0, distance - 69), 49);
        velocity = (height - offset) / Math.max(1, e.timeStamp - time);
        time = e.timeStamp;
        offset = height;
        const progress = Math.max(0, Math.min(1, (dy - 10) / 59));
        if (!reduced.matches) {
          port.style.transform = "translate3d(0," + height + "px,0)";
          cue.style.transform =
            "translateY(" + (height * 0.45 - 22) + "px) scale(" + (0.78 + 0.22 * progress) + ")";
        }
        cue.style.opacity = String(progress);
      };
      const opts = { passive: false, signal: motion.signal };
      document.addEventListener("touchmove", move, opts);
      document.addEventListener("touchend", finish, opts);
      document.addEventListener("touchcancel", clear, opts);
    };
    host.addEventListener("touchstart", start, { passive: true });
    return () => {
      clear?.();
      host.removeEventListener("touchstart", start);
    };
  }, [open]);
  return (
    <span ref={ref} aria-hidden {...stylex.props(s.glyph)}>
      <Search size={19} strokeWidth={2} />
    </span>
  );
}
