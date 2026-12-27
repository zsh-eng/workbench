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

// The menu lives in a portal. Let its open state retain the same jacket
// the pointer was already moving, even when the pointer leaves the shelf.
type Hold = (cover: HTMLElement, point: Point) => (() => void) | undefined;
const shelves = new WeakMap<Element, Hold>();

export function holdMenuCover(link: HTMLElement, point: Point) {
  const root = link.closest("[data-cover-surface]");
  const cover = link.querySelector<HTMLElement>('[data-jacket="quiet"]');
  if (!root || !cover || link.closest("[data-cover-item]")?.querySelector("[data-cover-activity]"))
    return;
  return shelves.get(root)?.(cover, point);
}

// One delegated pointer listener per surface. A static shelf has no animation
// loop, geometry index or per-book pointer subscriptions.
export function installCoverHover(root: HTMLElement | null) {
  if (!root) return;
  const media = window.matchMedia("(any-hover: hover) and (prefers-reduced-motion: no-preference)");
  type Jacket = ReturnType<typeof jacket>;
  let active: Jacket | undefined;
  let leaving: Jacket | undefined;
  let held: Jacket | undefined;
  const preview = root.matches("[data-cover-preview]")
    ? root.querySelector<HTMLElement>("[data-jacket]")
    : null;
  function stop() {
    active?.clear();
    leaving?.clear();
    active = leaving = held = undefined;
  }

  function select(next: HTMLElement | null) {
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
    return active;
  }

  function move(event: PointerEvent) {
    if (held || event.pointerType === "touch" || !media.matches) return;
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
    select(next)?.aim(point);
  }

  if (root.hasAttribute("data-cover-surface"))
    shelves.set(root, (cover, point) => {
      if (!media.matches) return;
      const owner = select(cover);
      if (!owner) return;
      held = owner;
      const rect = cover.getBoundingClientRect();
      // A right-click on the caption lifts the cover at its neutral angle.
      owner.aim(
        insideCover(rect, point, 0)
          ? point
          : {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            },
      );
      return () => {
        if (held !== owner) return;
        held = undefined;
        select(null);
      };
    });

  function resetHover() {
    if (!held) stop();
  }

  const abort = new AbortController();
  const { signal } = abort;
  root.addEventListener("pointermove", move, { passive: true, signal });
  root.addEventListener("pointerleave", resetHover, { signal });
  root.addEventListener("pointercancel", resetHover, { signal });
  root.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 2 && !event.ctrlKey) resetHover();
    },
    { signal },
  );
  window.addEventListener("blur", resetHover, { signal });
  window.addEventListener("resize", resetHover, { signal });
  window.addEventListener("scroll", resetHover, { capture: true, passive: true, signal });
  media.addEventListener("change", stop, { signal });
  return () => {
    abort.abort();
    shelves.delete(root);
    stop();
  };
}
