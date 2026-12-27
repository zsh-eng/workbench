import {
  coverPointer,
  coverPose,
  createCoverMotion,
  insideCover,
  stepCover,
  type Point,
  type CoverMode,
} from "./cover-motion";

function jacket(element: HTMLElement) {
  const mode: CoverMode = element.dataset.jacket === "hinge" ? "hinge" : "quiet";
  const face = element.firstElementChild as HTMLElement;
  const state = createCoverMotion();
  let target: Point | null = null;
  let frame = 0;
  let last = 0;
  let rect: DOMRect | undefined;

  function clear() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    Object.assign(state, createCoverMotion());
    element.removeAttribute("data-tilting");
    element.removeAttribute("style");
  }

  function tick(time: number) {
    frame = 0;
    if (!element.isConnected || face !== element.firstElementChild) {
      clear();
      return;
    }
    const moving = stepCover(state, target, mode, last ? time - last : 16);
    last = time;
    if (!moving && !target) {
      clear();
      return;
    }
    if (state.lift > 0) {
      const pose = coverPose(state, mode);
      const style = element.style;
      if (!element.hasAttribute("data-tilting")) element.setAttribute("data-tilting", "");
      style.setProperty(
        "--pose",
        `translate(${pose.left}%,${pose.top}%) rotateX(${pose.pitch}deg) rotateY(${pose.yaw}deg) rotateZ(${pose.roll}deg) scale(${pose.scale})`,
      );
      style.setProperty("--opening", `${-pose.hinge}deg`);
      style.setProperty("--sheen", `translate(${pose.lightX / 2}%,${pose.lightY / 2}%)`);
      style.setProperty("--shine", String(pose.shine));
      style.setProperty("--lift", String(state.lift));
    }
    if (moving) frame = requestAnimationFrame(tick);
  }

  return {
    element,
    clear,
    contains(point: Point) {
      if (!rect || !element.isConnected) return false;
      // Keep the tilted jacket in play, stopping short of the next column.
      if (mode === "quiet" && !insideCover(rect, point, window.innerWidth >= 768 ? 15 : 9))
        return false;
      return insideCover(rect, point, 10) || insideCover(face.getBoundingClientRect(), point, 8);
    },
    aim(point: Point | null) {
      if (point) {
        if (!rect || mode === "hinge") rect = element.getBoundingClientRect();
        target = coverPointer(rect, point);
      } else {
        target = null;
        rect = undefined;
      }
      if (!frame) frame = requestAnimationFrame(tick);
    },
  };
}

// One delegated pointer listener per surface. A static shelf has no animation
// loop, geometry index or per-book pointer subscriptions.
export function installCoverHover(root: HTMLElement | null) {
  if (!root) return;
  const media = window.matchMedia("(any-hover: hover) and (prefers-reduced-motion: no-preference)");
  type Jacket = ReturnType<typeof jacket>;
  let active: Jacket | undefined;
  let leaving: Jacket | undefined;
  const preview = root.matches("[data-cover-preview]")
    ? root.querySelector<HTMLElement>("[data-jacket]")
    : null;
  function stop() {
    active?.clear();
    leaving?.clear();
    active = leaving = undefined;
  }

  function move(event: PointerEvent) {
    if (event.pointerType === "touch" || !media.matches) return;
    const from = event.target;
    if (!(from instanceof Element)) return;
    const point = { x: event.clientX, y: event.clientY };
    const blocked = from.closest("button,[role=menu],input,[data-popup-open]");
    let next: HTMLElement | null = null;
    if (!blocked) {
      next = from.closest<HTMLElement>("[data-jacket]");
      // The six-pixel sensor belongs to the item, outside its link.
      if (!next && (preview || from.matches("[data-cover-item]"))) {
        const near = preview ?? from.querySelector<HTMLElement>("[data-jacket]");
        if (near && insideCover(near.getBoundingClientRect(), point, 6)) next = near;
      }
    }
    if (!next && active && !blocked && active.contains(point)) next = active.element;
    // Download progress and Retry belong to a stationary cover.
    if (
      next?.closest("[data-cover-item]")?.querySelector("[data-cover-activity],[data-popup-open]")
    ) {
      stop();
      return;
    }
    if (next !== active?.element) {
      const returning = next === leaving?.element ? leaving : undefined;
      if (returning) leaving = undefined;
      if (active) {
        leaving?.clear();
        leaving = active;
        leaving.aim(null);
      }
      active = returning ?? (next ? jacket(next) : undefined);
    }
    active?.aim(point);
  }

  const abort = new AbortController();
  const { signal } = abort;
  root.addEventListener("pointermove", move, { passive: true, signal });
  root.addEventListener("pointerleave", stop, { signal });
  root.addEventListener("pointercancel", stop, { signal });
  root.addEventListener("pointerdown", stop, { signal });
  window.addEventListener("blur", stop, { signal });
  window.addEventListener("resize", stop, { signal });
  window.addEventListener("scroll", stop, { capture: true, passive: true, signal });
  media.addEventListener("change", stop, { signal });
  return () => {
    abort.abort();
    stop();
  };
}
