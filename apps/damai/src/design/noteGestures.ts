import { haptic } from "./haptics";
import { resist, spring } from "./spring";
import { coast, place, released, type Surface } from "./panelMotion";

type Side = "left" | "right";
type Actions = {
  nativeSidebar?: boolean;
  eligible: (scroller: HTMLElement) => boolean;
  reveal: (side: Side, cancel: () => void) => Surface | null;
  settle: (surface: Surface, open: boolean) => void;
  search: () => void;
  cue: HTMLElement;
  file: () => string | undefined;
};

type PanHandler = { postMessage: (body: Record<string, unknown>) => Promise<boolean> };
let sequence = 0;

// Only the editor can identify a table, a selection or a nested scroll position.
// Grant one matching UIKit touch, never a blanket permission for the whole view.
function nativePan(file: string | undefined, x: number, y: number, atTop: boolean) {
  if (!file || window.damaiNative?.platform !== "ios") return;
  const handler = (window as Window & { webkit?: { messageHandlers?: { damaiPan?: PanHandler } } })
    .webkit?.messageHandlers?.damaiPan;
  if (!handler) return;
  const id = ++sequence;
  const root = document.documentElement;
  const top = parseFloat(root.style.getPropertyValue("--native-top")) || 44;
  const accepted = handler.postMessage({
    id,
    file,
    x,
    y,
    atTop,
    top,
    dark: root.dataset.theme === "dark",
  });
  let pending = true;
  return {
    accepted,
    cancel() {
      if (!pending) return;
      pending = false;
      void handler.postMessage({ cancel: id }).catch(() => {});
    },
  };
}
const reduced = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const arm = 72,
  disarm = 46;
const excluded =
  "button,a,input,select,textarea,video,audio,[role=slider],[role=link],.md-table-scroll,.dm-code-preview,.dm-diagram-preview,.dm-math-preview,.cm-panels,.cm-gutters";

// Attach a cancellable listener only for the direction decision. Vertical
// swipes outside the very top of a note are immediately returned to WebKit.
export function noteGestures({
  eligible,
  reveal,
  settle,
  search,
  cue,
  file,
  nativeSidebar,
}: Actions) {
  const owner = new AbortController();
  let end: (() => void) | undefined;
  let settleNote: Animation | undefined, fade: Animation | undefined;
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
      // A hardware keyboard or a dismissed software keyboard can leave
      // CodeMirror focused. Only reserve the note while the keyboard is up.
      if (document.activeElement?.matches("input,textarea,select")) return;
      const keyboard = (window.visualViewport?.height ?? innerHeight) < innerHeight - 110;
      const edge = x0 <= 20 || innerWidth - x0 <= 20;
      if (keyboard && !edge) return;
      const atTop = scroller.scrollTop <= 2 && !keyboard;
      const native = nativePan(file(), x0, y0, atTop);
      const still = reduced();
      let axis: "search" | "native" | "drawer" | undefined;
      let surface: Surface | null = null;
      let armed = false,
        ticked = false,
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
        native?.cancel();
        finish();
      }
      function finish(event?: TouchEvent) {
        if (scope.signal.aborted) return;
        scope.abort();
        end = undefined;
        if (!axis) return;
        if (event?.cancelable) event.preventDefault();
        if (axis === "native") return;
        const v = event && event.timeStamp - time < 85 ? speed : 0;
        if (axis === "drawer" && surface) {
          coast(surface.panel, -v);
          settle(surface, !!event && released(distance, v, extent));
          return;
        }
        scroller!.style.removeProperty("transform");
        const committed = !!event && armed;
        const opacity = Number(cue.style.opacity);
        clear();
        if (!still) {
          const duration = committed ? 186 : 250;
          const path = spring(height, 0, Math.min(1, Math.max(-1, v * 0.26)), duration);
          settleNote = scroller!.animate(
            path.points.map((t) => ({ transform: "translate3d(0," + t + "px,0)" })),
            { duration },
          );
          if (opacity > 0)
            fade = cue.animate([{ opacity }, { opacity: 0 }], { duration: committed ? 80 : 110 });
        }
        if (committed) search();
      }
      end = cancel;
      void native?.accepted.then(
        (ok) => {
          if (!ok) finish();
        },
        () => finish(),
      );
      function track(event: TouchEvent) {
        if (event.touches.length !== 1) return cancel();
        if (!event.cancelable && !native) return cancel();
        const touch = event.touches[0]!;
        // UIKit can already be translating the web view. Classify against
        // the stationary screen so its motion never changes the chosen axis.
        const screen = native && start.screenX !== undefined;
        const dx = screen ? touch.screenX - start.screenX : touch.clientX - x0,
          dy = screen ? touch.screenY - start.screenY : touch.clientY - y0,
          ax = Math.abs(dx),
          ay = Math.abs(dy);
        if (!axis) {
          if (!ax && !ay) return;
          if (window.getSelection()?.isCollapsed === false || !eligible(scroller!)) return cancel();
          const sideways =
            ax > ay && (!keyboard || (x0 <= 20 && dx > 0) || (innerWidth - x0 <= 20 && dx < 0));
          const down = atTop && dy > 0 && scroller!.scrollTop <= 2;
          if (!sideways && !down) return finish();
          // Cancelling the first DOM move can fail the native recognizer
          // before UIKit reaches .began. Only capture web-driven drags.
          const nativeMove = native && (sideways ? dx > 0 && nativeSidebar : down);
          if (!nativeMove && event.cancelable) event.preventDefault();
          const travel = Math.max(ax, ay);
          if (travel < 6 || (travel < 18 && travel < Math.min(ax, ay) * 1.25)) return;
          if (sideways && dx > 0 && native && nativeSidebar) {
            // The same UIKit pan that was granted this exact touch drives
            // the entire page and both toolbars. No per-frame bridge traffic.
            axis = "native";
          } else if (sideways) {
            // Live DOM tracking owns this swipe. UIKit only rescues swipes
            // for which WebKit never delivered directional moves.
            native?.cancel();
            sign = dx > 0 ? 1 : -1;
            surface = reveal(dx > 0 ? "left" : "right", cancel);
            if (!surface) return cancel();
            extent = Math.max(1, surface.panel.offsetWidth);
            axis = "drawer";
          } else if (native) {
            axis = "native";
          } else {
            axis = "search";
            settleNote?.cancel();
            fade?.cancel();
            haptic("prepare");
          }
        } else if (axis !== "native" && event.cancelable) event.preventDefault();
        if (axis === "native") return;
        distance = Math.max(0, axis === "drawer" ? dx * sign : dy);
        if (event.timeStamp > time)
          speed = 0.3 * speed + (0.7 * (distance - previous)) / (event.timeStamp - time);
        previous = distance;
        time = event.timeStamp;
        if (axis === "drawer" && surface) {
          const rest = extent - distance;
          place(surface, (rest < 0 ? resist(rest, extent * 0.023) : rest) / extent);
        } else {
          armed = distance >= (armed ? disarm : arm);
          if (armed && !ticked) {
            haptic("tick");
            ticked = true;
          }
          if (!still) {
            height = Math.min(distance, arm) * 0.72 + resist(Math.max(0, distance - arm), 46);
            scroller!.style.transform = "translate3d(0," + height + "px,0)";
            cue.style.transform = "translateY(" + (height - 24) / 2 + "px)";
          } else cue.style.removeProperty("transform");
          cue.style.opacity = String(Math.min(1, Math.max(0, (distance - 12) / (arm - 12))));
          cue.toggleAttribute("data-armed", armed);
        }
      }
      document.addEventListener("touchmove", track, config);
      document.addEventListener("touchend", finish, config);
      // The nested WebKit scroll view can cancel the DOM stream while the
      // one-finger UIKit observer keeps tracking. Selection still wins.
      document.addEventListener("touchcancel", () => finish(), config);
      document.addEventListener("compositionstart", cancel, config);
      document.addEventListener(
        "selectionchange",
        () => {
          if (window.getSelection()?.isCollapsed === false) cancel();
        },
        config,
      );
      window.addEventListener("blur", cancel, config);
      window.addEventListener("resize", cancel, config);
    },
    { capture: true, passive: true, signal: owner.signal },
  );
  return () => {
    owner.abort();
    end?.();
    settleNote?.cancel();
    fade?.cancel();
  };
}
