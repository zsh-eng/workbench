import type { LightboxMotion } from "./lightbox-motion";
type Point = { x: number; y: number };
const center = { x: 0, y: 0 };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
const clamp = (n: number, limit: number) =>
  Math.max(-limit, Math.min(limit, n));
export const MAX_ZOOM = 8;

/** Coordinates are CSS pixels relative to the centre of the fitted image.
 * Move the image directly during a drag. Only scale changes affect the toolbar. */
export function bindImageGestures(
  stage: HTMLElement,
  image: HTMLImageElement,
  onZoom: (scale: number) => void,
  motion: LightboxMotion,
  page?: {
    canStep: (by: number) => boolean;
    onStep: (by: number) => void;
  },
) {
  let scale = 1;
  let offset = center;
  const pointers = new Map<number, Point>();
  let start: Point | undefined;
  let lastTap: { at: number; point: Point } | undefined;
  let dragged = false;
  let mouse = false;
  let axis: "horizontal" | "vertical" | undefined;
  let pull: ReturnType<LightboxMotion["beginPull"]> | undefined;
  let held = 0;
  let x = 0;
  let sample = { at: 0, position: 0 };
  let velocity = 0;
  // A short history of the release speed, in CSS pixels per millisecond.
  function record(position: number, at: number) {
    const dt = at - sample.at;
    if (dt > 0) velocity = dt > 90 ? 0 : (position - sample.position) / dt;
    sample = { position, at };
  }

  function step(by: number, speed = 0) {
    if (motion.closing || !page?.canStep(by)) return;
    motion.preparePage(x + by * (box.width + 16), speed);
    page.onStep(by);
  }

  // Gesture frames only write transforms. ResizeObserver keeps fit bounds
  // current for a newly decoded image and when the viewport rotates.
  let box = stage.getBoundingClientRect();
  let imageWidth = image.offsetWidth;
  let imageHeight = image.offsetHeight;
  function position(event: MouseEvent) {
    return {
      x: event.clientX - box.left - box.width / 2,
      y: event.clientY - box.top - box.height / 2,
    };
  }

  function apply(next: Point, animated = true) {
    const dx = Math.max(0, (imageWidth * scale - box.width) / 2);
    const dy = Math.max(0, (imageHeight * scale - box.height) / 2);
    offset = { x: clamp(next.x, dx), y: clamp(next.y, dy) };
    image.style.transitionDuration = animated ? "" : "0s";
    image.style.transform =
      "translate3d(" +
      offset.x +
      "px," +
      offset.y +
      "px,0) scale(" +
      scale +
      ")";
  }

  // Keep the same point of the image under the fingers as they spread and move.
  function zoom(value: number, from = center, to = from, animated = true) {
    if (animated) motion.interact(image);
    const previous = scale;
    scale = Math.max(1, Math.min(MAX_ZOOM, value));
    const ratio = scale / previous;
    apply(
      {
        x: to.x + (offset.x - from.x) * ratio,
        y: to.y + (offset.y - from.y) * ratio,
      },
      animated,
    );
    if (scale !== previous) onZoom(scale);
  }

  function down(event: PointerEvent) {
    if (motion.closing || event.button !== 0 || pointers.size >= 2) return;
    if (!pointers.size) {
      held = x = motion.catchTrack();
      axis = undefined;
      velocity = 0;
      sample = { at: event.timeStamp, position: 0 };
    } else {
      if (axis === "vertical") motion.restore(image);
      motion.interact(image);
      motion.settleTrack(x);
      x = held = 0;
      axis = undefined;
    }
    mouse = event.pointerType === "mouse";
    stage.setPointerCapture(event.pointerId);
    const point = position(event);
    pointers.set(event.pointerId, point);
    start = pointers.size === 1 ? point : undefined;
    dragged = !start;
    if (!start) lastTap = undefined;
  }

  function move(event: PointerEvent) {
    const previous = pointers.get(event.pointerId);
    if (!previous || motion.closing) return;
    const next = position(event);
    if (!dragged && start && distance(start, next) < 6) return;
    dragged = true;
    lastTap = undefined;
    pointers.set(event.pointerId, next);
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      const other = next === a ? b : a;
      const span = distance(previous, other);
      if (span > 0)
        zoom(
          (scale * distance(next, other)) / span,
          midpoint(previous, other),
          midpoint(next, other),
          false,
        );
    } else if (scale > 1) {
      apply(
        {
          x: offset.x + next.x - previous.x,
          y: offset.y + next.y - previous.y,
        },
        false,
      );
    } else if (start) {
      const dx = next.x - start.x;
      const dy = next.y - start.y;
      if (!axis) {
        axis = Math.abs(dy) > Math.abs(dx) ? "vertical" : "horizontal";
        if (axis === "vertical") {
          if (held) motion.settleTrack(held);
          pull = motion.beginPull(image);
        }
      }
      if (axis === "vertical") {
        record(dy, event.timeStamp);
        pull?.(dx, dy);
      } else {
        record(dx, event.timeStamp);
        const raw = held + dx;
        x = page?.canStep(-Math.sign(raw))
          ? clamp(raw, box.width + 16)
          : raw / (3 + Math.abs(raw) / 80);
        motion.slide(x);
      }
    }
  }

  function end(event: PointerEvent) {
    if (!pointers.delete(event.pointerId) || pointers.size || motion.closing)
      return;
    const released = event.type === "pointerup";
    if (!released) dragged = true;
    if (!start || !axis) {
      if (held) motion.settleTrack(held);
      x = held = 0;
      return;
    }
    const finish = position(event);
    const delta = axis === "vertical" ? finish.y - start.y : finish.x - start.x;
    const speed = event.timeStamp - sample.at < 75 ? velocity : 0;
    const flick =
      Math.abs(delta) > 18 && Math.abs(speed) > 0.65 && delta * speed > 0;
    if (axis === "vertical") {
      if (
        released &&
        (Math.abs(delta) > Math.min(116, box.height * 0.22) || flick)
      )
        motion.close(image);
      else motion.restore(image);
    } else {
      const by = -Math.sign(delta);
      if (
        released &&
        page?.canStep(by) &&
        (Math.abs(delta) > box.width * 0.24 || flick)
      )
        step(by, speed);
      else motion.settleTrack(x, speed);
    }
    x = held = 0;
    axis = undefined;
  }

  function click(event: MouseEvent) {
    // A gallery swipe can deliver its trailing click to the next image.
    if (!start || dragged || motion.closing) return;
    const { left, right, top, bottom } = image.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    ) {
      motion.close(image);
      return;
    }
    const point = position(event);
    if (mouse) {
      if (event.detail === 1) zoom(scale > 1 ? 1 : 2.5, point);
      return;
    }
    if (
      lastTap &&
      event.timeStamp - lastTap.at < 350 &&
      distance(lastTap.point, point) < 32
    ) {
      zoom(scale > 1 ? 1 : 2.5, point);
      lastTap = undefined;
    } else lastTap = { at: event.timeStamp, point };
  }

  function wheel(event: WheelEvent) {
    event.preventDefault();
    if (motion.closing) return;
    if (
      !event.ctrlKey &&
      scale === 1 &&
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ) {
      const by = motion.wheelStep(event.deltaX, event.timeStamp);
      if (by) step(by);
      return;
    }
    zoom(
      scale * Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.002)),
      position(event),
      undefined,
      false,
    );
  }

  function key(key: string) {
    if (motion.closing) return true;
    switch (key) {
      case "+":
      case "=":
        zoom(scale * 1.5);
        break;
      case "-":
        zoom(scale / 1.5);
        break;
      case "0":
        zoom(1);
        break;
      case "ArrowRight":
      case "ArrowLeft": {
        const direction = key === "ArrowRight" ? 1 : -1;
        if (scale === 1) step(direction);
        else apply({ ...offset, x: offset.x - direction * 72 });
        break;
      }
      case "ArrowUp":
      case "ArrowDown":
        apply({ ...offset, y: offset.y + (key === "ArrowUp" ? 72 : -72) });
        break;
      default:
        return false;
    }
    return true;
  }

  const controller = new AbortController();
  const { signal } = controller;
  stage.addEventListener("pointerdown", down, { signal });
  stage.addEventListener("pointermove", move, { signal });
  stage.addEventListener("pointerup", end, { signal });
  stage.addEventListener("pointercancel", end, { signal });
  stage.addEventListener("lostpointercapture", end, { signal });
  stage.addEventListener("click", click, { signal });
  stage.addEventListener("wheel", wheel, { signal, passive: false });
  const resize = new ResizeObserver(() => {
    box = stage.getBoundingClientRect();
    imageWidth = image.offsetWidth;
    imageHeight = image.offsetHeight;
    if (!motion.closing && !axis) apply(offset, false);
  });
  resize.observe(stage);
  resize.observe(image);
  onZoom(1);
  apply(center, false);
  return {
    key,
    step,
    destroy() {
      controller.abort();
      // The previous photo can stay mounted as the adjacent slide.
      image.style.transitionDuration = "0s";
      image.style.transform = "none";
      resize.disconnect();
    },
  };
}
