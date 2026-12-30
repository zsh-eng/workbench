import type { PointerEvent as ReactPointer } from "react";

type Edge = "left" | "right" | "bottom";
type Surface = { panel: HTMLElement; edge: Edge; shade?: HTMLElement | null };

const reduce = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const current = new WeakMap<HTMLElement, Animation>();
const move = (edge: Edge, amount: number) =>
  edge === "bottom"
    ? "translateY(" + amount + "%)"
    : "translateX(" + (edge === "left" ? -amount : amount) + "%)";

function stop(node: HTMLElement) {
  current.get(node)?.cancel();
  current.delete(node);
}

function play(node: HTMLElement, frames: Keyframe[], duration: number, done?: () => void) {
  stop(node);
  if (reduce() || duration <= 0) {
    done?.();
    return;
  }
  const animation = node.animate(frames, { duration, easing: "cubic-bezier(.2,.76,.18,1)" });
  current.set(node, animation);
  animation.onfinish = () => {
    if (current.get(node) !== animation) return;
    current.delete(node);
    done?.();
  };
}

// Retarget an interrupted panel from its actual presentation, including any
// finger displacement. React only sees open/closed, never touch coordinates.
export function slide({ panel, edge, shade }: Surface, open: boolean, done?: () => void) {
  const first = !panel.style.transform && !current.has(panel);
  const from = open && first ? move(edge, 100) : getComputedStyle(panel).transform;
  const alpha = shade ? (open && first ? "0" : getComputedStyle(shade).opacity) : "";
  const to = move(edge, open ? 0 : 100);
  const duration = open ? 232 : 177;
  panel.style.transform = to;
  if (shade) {
    shade.style.opacity = open ? "1" : "0";
    play(shade, [{ opacity: alpha }, { opacity: shade.style.opacity }], duration);
  }
  play(panel, [{ transform: from }, { transform: to }], duration, done);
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
  const origin = event[axis],
    start = event[cross];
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
  }
  function track(e: PointerEvent) {
    if (e.pointerId !== id) return;
    const delta = (e[axis] - origin) * sign;
    if (!captured) {
      const off = Math.abs(e[cross] - start);
      if (off > 7 && off >= Math.abs(delta)) return cleanup();
      if (delta < -7) return cleanup();
      if (delta < 7) return;
      target.setPointerCapture(id);
      captured = true;
      stop(panel);
      if (shade) stop(shade);
    }
    if (e.timeStamp > time) {
      speed = (sign * (e[axis] - last)) / (e.timeStamp - time);
      last = e[axis];
      time = e.timeStamp;
    }
    amount = Math.min(1, Math.max(0, delta / extent));
    panel.style.transform = move(edge, amount * 100);
    if (shade) shade.style.opacity = String(1 - amount);
  }
  function finish(e: PointerEvent) {
    // Transferring implicit capture from a child bubbles a loss for the child.
    // Only a loss on this panel ends the gesture.
    if (e.pointerId !== id || (e.type === "lostpointercapture" && e.target !== target)) return;
    cleanup();
    if (!captured) return;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    const fling = amount * extent > 22 && speed > 0.5 && e.timeStamp - time < 90;
    if (e.type === "pointerup" && (amount > 0.32 || fling)) {
      if (edge === "bottom")
        slide(surface, false, () => {
          panel.style.removeProperty("transform");
          dismiss();
        });
      else dismiss();
    } else slide(surface, true);
  }
  target.addEventListener("pointermove", track);
  target.addEventListener("pointerup", finish);
  target.addEventListener("pointercancel", finish);
  target.addEventListener("lostpointercapture", finish);
}
