import type { PointerEvent as ReactPointer } from "react";
import { spring, resist } from "./spring";
import { haptic } from "./haptics";

type Edge = "left" | "right" | "bottom";
export type Surface = { panel: HTMLElement; edge: Edge; shade?: HTMLElement | null };

const reduce = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const current = new WeakMap<HTMLElement, Animation>();
const velocities = new WeakMap<HTMLElement, (time: number) => number>();
const pending = new WeakMap<HTMLElement, number>();
export function coast(panel: HTMLElement, pixelsPerMs: number) {
  pending.set(panel, Math.min(3.4, Math.max(-3.4, pixelsPerMs)));
}
function move(edge: Edge, amount: number) {
  const stretch = 1 + Math.min(0.028, Math.max(0, -amount / 100));
  const progress = Math.min(100, Math.max(0, amount));
  return edge === "bottom"
    ? "translateY(" + progress + "%) scaleY(" + stretch + ")"
    : "translateX(" + (edge === "left" ? -progress : progress) + "%) scaleX(" + stretch + ")";
}
function presented(panel: HTMLElement, edge: Edge, extent: number) {
  const transform = getComputedStyle(panel).transform;
  if (transform === "none") return 0;
  const m = new DOMMatrixReadOnly(transform);
  return edge === "bottom"
    ? m.f + (1 - m.d) * extent
    : (edge === "left" ? -m.e : m.e) + (1 - m.a) * extent;
}

function stop(node: HTMLElement) {
  current.get(node)?.cancel();
  current.delete(node);
  velocities.delete(node);
}

function play(node: HTMLElement, frames: Keyframe[], duration: number, done?: () => void) {
  stop(node);
  if (reduce() || duration <= 0) {
    done?.();
    return;
  }
  const animation = node.animate(frames, { duration, easing: "linear" });
  current.set(node, animation);
  animation.onfinish = () => {
    if (current.get(node) !== animation) return;
    current.delete(node);
    velocities.delete(node);
    done?.();
  };
}

// Retarget an interrupted panel from its actual presentation, including any
// finger displacement. React only sees open/closed, never touch coordinates.
export function slide({ panel, edge, shade }: Surface, open: boolean, done?: () => void) {
  const extent = Math.max(1, edge === "bottom" ? panel.offsetHeight : panel.offsetWidth);
  const first = !panel.style.transform && !current.has(panel);
  const from = open && first ? 1 : presented(panel, edge, extent) / extent;
  const to = open ? 0 : 1;
  const inherited = velocities.get(panel)?.(Number(current.get(panel)?.currentTime ?? 0)) ?? 0;
  const release = pending.get(panel);
  pending.delete(panel);
  const velocity = release === undefined ? inherited : release / extent;
  const duration =
    Math.abs(from - to) < 0.001 && Math.abs(velocity) < 0.00008
      ? 0
      : Math.round((open ? 248 : 205) + Math.min(1, Math.abs(to - from)) * (open ? 126 : 91));
  panel.style.transformOrigin = edge === "bottom" ? "center bottom" : edge + " center";
  panel.style.transform = move(edge, to * 100);
  if (!duration || reduce()) {
    stop(panel);
    if (shade) {
      stop(shade);
      shade.style.opacity = open ? "1" : "0";
    }
    done?.();
    return;
  }
  const path = spring(from, to, velocity, duration);
  if (shade) {
    shade.style.opacity = open ? "1" : "0";
    play(
      shade,
      path.points.map((value) => ({ opacity: Math.min(1, Math.max(0, 1 - value)) })),
      duration,
    );
  }
  play(
    panel,
    path.points.map((value) => ({ transform: move(edge, value * 100) })),
    duration,
    done,
  );
  velocities.set(panel, path.velocity);
}

// During a drag the presentation follows the finger exactly. The final
// slide reads the presentation back and settles from that fraction.
export function place({ panel, edge, shade }: Surface, hidden: number) {
  if (current.has(panel)) stop(panel);
  panel.style.transform = move(edge, 100 * hidden);
  if (shade) {
    if (current.has(shade)) stop(shade);
    shade.style.opacity = String(1 - Math.min(1, Math.max(0, hidden)));
  }
}
export function released(distance: number, velocity: number, extent: number) {
  if (distance < 22) return false;
  const projected = distance + Math.max(-1.3, Math.min(1.3, velocity)) * 145;
  return projected > extent * 0.34 || distance > extent * 0.79;
}

// Wait for a directional gesture before capturing the pointer. A tap still
// goes to its row, and vertical flicks continue to scroll the file list.
export function pull(event: ReactPointer<HTMLElement>, surface: Surface, dismiss: () => void) {
  if (!event.isPrimary || event.button !== 0 || event.pointerType === "mouse") return;
  const { panel, edge, shade } = surface;
  const target = event.currentTarget;
  const axis = edge === "bottom" ? "clientY" : "clientX";
  const cross = axis === "clientY" ? "clientX" : "clientY";
  const id = event.pointerId,
    sign = edge === "left" ? -1 : 1;
  let origin = event[axis];
  const start = event[cross];
  let last = origin,
    time = event.timeStamp,
    speed = 0,
    amount = 0;
  let captured = false;
  const extent = edge === "bottom" ? panel.offsetHeight : panel.offsetWidth;
  if (!extent) return;
  function cleanup() {
    target.removeEventListener("pointermove", track);
    target.removeEventListener("pointerup", finish);
    target.removeEventListener("pointercancel", finish);
    target.removeEventListener("lostpointercapture", finish);
    if (captured && target.hasPointerCapture(id)) target.releasePointerCapture(id);
  }
  function track(e: PointerEvent) {
    if (e.pointerId !== id) return;
    let delta = (e[axis] - origin) * sign;
    if (!captured) {
      const off = Math.abs(e[cross] - start);
      if (off > 7 && off >= Math.abs(delta)) return cleanup();
      if (delta < -7) return cleanup();
      if (delta < 7) return;
      target.setPointerCapture(id);
      captured = true;
      const offset = presented(panel, edge, extent);
      origin -= offset * sign;
      delta += offset;
      stop(panel);
      if (shade) stop(shade);
    }
    if (e.timeStamp > time) {
      speed = 0.35 * speed + (0.65 * sign * (e[axis] - last)) / (e.timeStamp - time);
      last = e[axis];
      time = e.timeStamp;
    }
    amount = Math.min(1, (delta < 0 ? resist(delta, extent * 0.024) : delta) / extent);
    place(surface, amount);
  }
  function finish(e: PointerEvent) {
    // Transferring implicit capture from a child bubbles a loss for the child.
    // Only a loss on this panel ends the gesture.
    if (e.pointerId !== id || (e.type === "lostpointercapture" && e.target !== target)) return;
    cleanup();
    if (!captured) return;
    coast(panel, e.type === "pointerup" && e.timeStamp - time < 85 ? speed : 0);
    if (
      e.type === "pointerup" &&
      released(amount * extent, e.timeStamp - time < 85 ? speed : 0, extent)
    )
      dismiss();
    else slide(surface, true);
  }
  target.addEventListener("pointermove", track);
  target.addEventListener("pointerup", finish);
  target.addEventListener("pointercancel", finish);
  target.addEventListener("lostpointercapture", finish);
  return cleanup;
}

export function sheetDrag(surface: Surface, dismiss: () => void) {
  const { panel } = surface;
  let start: number | undefined,
    x = 0,
    last = 0,
    time = 0,
    speed = 0,
    distance = 0,
    captured = false,
    extent = 0;
  const events = new AbortController(),
    on = { signal: events.signal };
  let scroller: HTMLElement | undefined;
  function reset() {
    start = undefined;
    scroller = undefined;
    captured = false;
  }
  function cancel() {
    if (captured) slide(surface, true);
    reset();
  }
  panel.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return cancel();
      const target = e.target;
      if (
        !(target instanceof HTMLElement || target instanceof SVGElement) ||
        target.closest(
          "input,textarea,select,[role=slider],[data-scrub],[contenteditable=true],audio,video",
        )
      )
        return;
      const touch = e.touches[0]!;
      x = touch.clientX;
      start = last = touch.clientY;
      time = e.timeStamp;
      speed = distance = 0;
      let element: HTMLElement | null =
        target instanceof HTMLElement ? target : target.parentElement;
      while (element) {
        if (
          element.scrollHeight > element.clientHeight + 1 &&
          /(auto|scroll)/.test(getComputedStyle(element).overflowY)
        ) {
          scroller = element;
          break;
        }
        if (element === panel) break;
        element = element.parentElement;
      }
    },
    { ...on, passive: true },
  );
  panel.addEventListener(
    "touchmove",
    (e) => {
      if (start === undefined) return;
      if (!e.cancelable || e.touches.length !== 1) return cancel();
      const touch = e.touches[0]!,
        y = touch.clientY,
        off = Math.abs(touch.clientX - x);
      if (!captured && scroller && scroller.scrollTop > 1) {
        start = last = y;
        time = e.timeStamp;
        return;
      }
      if (!captured) {
        if ((off > 7 && off > Math.abs(y - start)) || (y < start - 6 && scroller)) return reset();
        if (Math.abs(y - start) < 6) return;
        extent = panel.offsetHeight;
        if (!extent) return reset();
        captured = true;
        // Reversing the entrance should continue from the presentation.
        start -= presented(panel, "bottom", extent);
        haptic("prepare");
      }
      e.preventDefault();
      if (e.timeStamp > time) speed = 0.32 * speed + (0.68 * (y - last)) / (e.timeStamp - time);
      time = e.timeStamp;
      last = y;
      distance = Math.min(extent, y < start ? resist(y - start, extent * 0.025) : y - start);
      place(surface, distance / extent);
    },
    { ...on, passive: false },
  );
  panel.addEventListener(
    "touchend",
    (e) => {
      if (captured) {
        if (e.cancelable) e.preventDefault();
        const v = e.timeStamp - time < 82 ? speed : 0;
        coast(panel, v);
        const leave = released(distance, v, extent);
        reset();
        if (leave) dismiss();
        else slide(surface, true);
      } else reset();
    },
    { ...on, passive: false },
  );
  panel.addEventListener("touchcancel", cancel, { ...on, passive: true });
  return () => events.abort();
}
