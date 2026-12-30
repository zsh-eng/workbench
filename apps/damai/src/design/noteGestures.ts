import { haptic } from "./haptics";
import { resist, spring } from "./spring";
import { coast, place, released, type Surface } from "./panelMotion";

type Side = "left" | "right";
type Actions = {
  eligible: (scroller: HTMLElement) => boolean;
  reveal: (side: Side, cancel: () => void) => Surface | null;
  settle: (surface: Surface, open: boolean) => void;
  search: () => void;
  cue: HTMLElement;
};
const reduced = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const excluded =
  "button,a,input,select,textarea,video,audio,[role=slider],[role=link],.md-table-scroll,.dm-code-preview,.dm-diagram-preview,.dm-math-preview,.cm-panels,.cm-gutters";

// Attach a cancellable listener only for the direction decision. Vertical
// swipes outside the very top of a note are immediately returned to WebKit.
export function noteGestures({ eligible, reveal, settle, search, cue }: Actions) {
  const owner = new AbortController();
  let end: (() => void) | undefined;
  const icon = cue.querySelector("circle")!;
  const clear = () => {
    cue.style.opacity = "0";
    cue.removeAttribute("data-armed");
  };
  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) {
        end?.();
        return;
      }
      end?.();
      const target = e.target;
      if (!(target instanceof Element) || target.closest(excluded)) return;
      const scroller = target.closest<HTMLElement>(".cm-scroller");
      if (
        !scroller ||
        !eligible(scroller) ||
        (window.visualViewport && window.visualViewport.scale !== 1)
      )
        return;
      if (window.getSelection()?.isCollapsed === false) return;
      const start = e.touches[0]!;
      const x0 = start.clientX,
        y0 = start.clientY;
      const editing =
        document.activeElement?.closest(".cm-editor") ||
        document.activeElement?.matches("input,textarea");
      const edge = x0 <= 20 || innerWidth - x0 <= 20;
      if (editing && !edge) return;
      const atTop = scroller.scrollTop <= 0.5 && !editing;
      let axis: "search" | "drawer" | undefined;
      let surface: Surface | null = null;
      let armed = false,
        distance = 0,
        extent = 0,
        sign = 1,
        speed = 0,
        height = 0;
      let previous = 0,
        time = e.timeStamp;
      const scope = new AbortController();
      const config = { capture: true, passive: false, signal: scope.signal };
      function cancel() {
        finish();
      }
      function finish(event?: TouchEvent) {
        if (scope.signal.aborted) return;
        scope.abort();
        end = undefined;
        if (!axis) return;
        if (event?.cancelable) event.preventDefault();
        const v = event && event.timeStamp - time < 85 ? speed : 0;
        if (axis === "drawer" && surface) {
          coast(surface.panel, -v);
          settle(surface, !!event && released(distance, v, extent));
          return;
        }
        scroller!.style.removeProperty("transform");
        const committed = !!event && armed;
        clear();
        if (!reduced()) {
          const duration = committed ? 186 : 314;
          const path = spring(height, 0, Math.min(1, Math.max(-1, v * 0.26)), duration);
          scroller!.animate(
            path.points.map((t) => ({ transform: "translate3d(0," + t + "px,0)" })),
            { duration },
          );
          cue.animate([{ opacity: 1 }, { opacity: 0 }], { duration: committed ? 80 : 128 });
        }
        if (committed) search();
      }
      end = cancel;
      function track(event: TouchEvent) {
        if (!event.cancelable || event.touches.length !== 1) return cancel();
        const touch = event.touches[0]!;
        const dx = touch.clientX - x0,
          dy = touch.clientY - y0,
          ax = Math.abs(dx),
          ay = Math.abs(dy);
        if (!axis) {
          if (Math.max(ax, ay) < 7) return;
          if (
            ax > ay * 1.42 &&
            (!editing || (x0 <= 20 && dx > 0) || (innerWidth - x0 <= 20 && dx < 0))
          ) {
            event.preventDefault();
            sign = dx > 0 ? 1 : -1;
            surface = reveal(dx > 0 ? "left" : "right", cancel);
            if (!surface) return cancel();
            extent = Math.max(1, surface.panel.offsetWidth);
            axis = "drawer";
          } else if (atTop && dy > ax * 1.5 && scroller!.scrollTop <= 0.5) {
            axis = "search";
            haptic("prepare");
          } else return cancel();
        }
        event.preventDefault();
        distance = Math.max(0, axis === "drawer" ? dx * sign : dy);
        if (event.timeStamp > time)
          speed = 0.3 * speed + (0.7 * (distance - previous)) / (event.timeStamp - time);
        previous = distance;
        time = event.timeStamp;
        if (axis === "drawer" && surface) {
          const rest = extent - distance;
          place(surface, (rest < 0 ? resist(rest, extent * 0.023) : rest) / extent);
        } else {
          const next = distance >= (armed ? 59 : 83);
          if (!armed && next) haptic("snap");
          armed = next;
          const amount = Math.min(1, distance / 83);
          height = reduced()
            ? 0
            : Math.min(distance * 0.72, 60) + resist(Math.max(0, distance - 83), 49);
          if (!reduced()) scroller!.style.transform = "translate3d(0," + height + "px,0)";
          cue.style.transform =
            "translateY(" +
            (reduced() ? 0 : Math.max(-27, (height - 57) * 0.5)) +
            "px) scale(" +
            (reduced() ? 1 : 0.68 + 0.32 * amount) +
            ")";
          cue.style.opacity = String(Math.min(1, distance / 45));
          cue.toggleAttribute("data-armed", armed);
          icon.style.strokeDashoffset = String(100 - 100 * amount);
        }
      }
      document.addEventListener("touchmove", track, config);
      document.addEventListener("touchend", finish, config);
      document.addEventListener("touchcancel", cancel, config);
      window.addEventListener("blur", cancel, config);
      window.addEventListener("resize", cancel, config);
    },
    { capture: true, passive: true, signal: owner.signal },
  );
  return () => {
    owner.abort();
    end?.();
  };
}
