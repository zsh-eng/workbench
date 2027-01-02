import {
  coverPointer,
  coverPose,
  createCoverMotion,
  insideCover,
  stepCover,
  type Point,
  type CoverMode,
} from "./cover-motion";

const STAGGER_MS = 22;
const GLANCE_MS = 88;

function jacket(element: HTMLElement, rect: DOMRect) {
  const mode: CoverMode = element.dataset.jacket === "hinge" ? "hinge" : "quiet";
  const face = element.firstElementChild as HTMLElement;
  const state = createCoverMotion();
  return {
    element,
    face,
    mode,
    state,
    rect,
    target: { x: 0, y: 0 },
    start: 0,
    last: 0,
    clear() {
      element.removeAttribute("data-tilting");
      element.removeAttribute("style");
    },
    paint() {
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
  const surface = root;
  const media = window.matchMedia("(any-hover: hover) and (prefers-reduced-motion: no-preference)");
  type Jacket = ReturnType<typeof jacket>;
  // Only moving jackets and the one under the pointer are retained. They
  // share one frame so an earlier book can finish lifting as the next starts.
  const moving = new Map<HTMLElement, Jacket>();
  let active: Jacket | undefined;
  let held: Jacket | undefined;
  let pointer: Point | undefined;
  let frame = 0;
  let scrolled = false;
  const preview = root.matches("[data-cover-preview]")
    ? root.querySelector<HTMLElement>("[data-jacket]")
    : null;

  // The popup can appear under a stationary mouse. Hit-test the landing
  // slot throughout the flight, even while the jacket is still on its way.
  const slot = preview?.closest(".cover-slot");
  const bounds = (element: HTMLElement) => (slot ?? element).getBoundingClientRect();

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    scrolled = false;
    pointer = undefined;
    for (const book of moving.values()) book.clear();
    moving.clear();
    active = held = undefined;
  }

  function tick(time: number) {
    frame = 0;
    if (scrolled && pointer && !held) {
      scrolled = false;
      const from = document.elementFromPoint(pointer.x, pointer.y);
      if (active) active.rect = bounds(active.element);
      aim(from && surface.contains(from) ? from : null, pointer, time, false);
    }
    let again = false;
    for (const [element, book] of moving) {
      if (!element.isConnected || element.firstElementChild !== book.face) {
        if (active === book) active = undefined;
        if (held === book) held = undefined;
      } else if (time < book.start) {
        again = true;
        continue;
      } else {
        // A glancing pass gets a short lift without waiting long enough to
        // open the hinge or load the book.
        const lifting =
          active === book ||
          (book.mode === "quiet" && (time - book.start < GLANCE_MS || !book.last));
        const run = stepCover(
          book.state,
          lifting ? book.target : null,
          book.mode,
          book.last ? time - book.last : 16,
        );
        book.last = time;
        if (run || lifting) {
          book.paint();
          again ||= run;
          continue;
        }
      }
      book.clear();
      moving.delete(element);
    }
    if (again) frame = requestAnimationFrame(tick);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function select(element: HTMLElement, point: Point, time: number) {
    let book = moving.get(element);
    if (!book) {
      book = jacket(element, bounds(element));
      moving.set(element, book);
    } else if (book !== active || book.mode === "hinge") {
      book.rect = bounds(element);
    }
    // Reversing direction can reach a book while it is still settling.
    // Renew its lift without resetting the pose or accumulating a backlog.
    if (book !== active) book.start = Math.min(time, performance.now() + 6 * STAGGER_MS);
    book.target = coverPointer(book.rect, point);
    active = book;
    return book;
  }

  function hit(from: Element | null) {
    if (!from || from.closest("button,[role=menu],input,[data-popup-open]")) return null;
    const item = from.closest("[data-cover-item]");
    if (item?.querySelector("[data-cover-activity],[data-popup-open]")) return null;
    return (
      from.closest<HTMLElement>("[data-jacket]") ??
      item?.querySelector<HTMLElement>("[data-jacket]") ??
      null
    );
  }

  function aim(from: Element | null, point: Point, time: number, sweep: boolean) {
    let next = hit(from);
    if (preview && !next && from && !from.closest("button,a")) {
      if (
        insideCover(bounds(preview), point, 6) ||
        (active && insideCover(active.face.getBoundingClientRect(), point, 8))
      )
        next = preview;
    }
    // A browser can coalesce an entire row into two pointer events. Sample
    // the skipped distance, never the whole library or the track of a scroll.
    const prev = pointer;
    pointer = point;
    if (sweep && prev && !preview && (!active || next !== active.element)) {
      // A pass can start and end in the gutters, outside any book.
      const { width, height } = active?.rect ?? { width: 96, height: 144 };
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      if (width > 0 && height > 0 && (Math.abs(dx) > width || Math.abs(dy) > height)) {
        const steps = Math.min(
          16,
          Math.ceil(Math.max(Math.abs(dx) / width, Math.abs(dy) / height)),
        );
        for (let i = 1; i < steps; i++) {
          const x = prev.x + (dx * i) / steps;
          const y = prev.y + (dy * i) / steps;
          const at = document.elementFromPoint(x, y);
          const crossed = at && surface.contains(at) ? hit(at) : null;
          if (crossed && crossed !== active?.element && crossed !== next) {
            if (active) time = Math.max(time, active.start + STAGGER_MS);
            select(crossed, { x, y }, time);
          }
        }
      }
    }
    if (!next) {
      active = undefined;
      return;
    }
    if (sweep && active && next !== active.element)
      time = Math.max(time, active.start + STAGGER_MS);
    select(next, point, time);
  }

  function move(event: PointerEvent) {
    if (
      held ||
      event.pointerType === "touch" ||
      !media.matches ||
      !(event.target instanceof Element)
    )
      return;
    const point = { x: event.clientX, y: event.clientY };
    aim(event.target, point, performance.now(), !scrolled);
    if (active || moving.size) schedule();
  }

  if (root.hasAttribute("data-cover-surface"))
    shelves.set(root, (cover, point) => {
      if (!media.matches) return;
      pointer = undefined;
      const rect = cover.getBoundingClientRect();
      // A right-click on the caption lifts the cover at its neutral angle.
      const owner = select(
        cover,
        insideCover(rect, point, 0)
          ? point
          : {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            },
        performance.now(),
      );
      held = owner;
      schedule();
      return () => {
        if (held !== owner) return;
        held = undefined;
        active = undefined;
        schedule();
      };
    });

  function resetHover() {
    if (!held) stop();
  }

  const abort = new AbortController();
  const { signal } = abort;
  if (slot) root.addEventListener("pointerenter", move, { passive: true, signal });
  root.addEventListener("pointermove", move, { passive: true, signal });
  root.addEventListener(
    "pointerleave",
    () => {
      pointer = undefined;
      if (!held && active) {
        active = undefined;
        schedule();
      }
    },
    { signal },
  );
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
  window.addEventListener(
    "scroll",
    () => {
      if (!held && pointer) {
        scrolled = true;
        schedule();
      }
    },
    { capture: true, passive: true, signal },
  );
  media.addEventListener("change", stop, { signal });
  return () => {
    abort.abort();
    shelves.delete(root);
    stop();
  };
}
