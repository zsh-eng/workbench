import { at, type Frame } from "./geometry";

type Point = { x: number; y: number };
export type Anchor = Point & { page: number; u: number; v: number };
type Book = { frames: Frame[]; height: number };
type WindowSize = { width: number; height: number };
export type Zoom = { value: number; anchor?: Anchor };

export type ZoomControls = Pick<ReturnType<typeof bindZoom>, "adjust">;

function boundZoom(value: number) {
  return Math.min(5, Math.max(0.5, value));
}
export function steppedZoom(base: number, step: -1 | 0 | 1) {
  return step ? Math.round(boundZoom(base + step * 0.2) * 100) / 100 : 1;
}

const inset = (windowWidth: number, pageWidth: number) =>
  Math.max(0, (windowWidth - pageWidth) / 2);
const clamp = (n: number, limit: number) => Math.max(0, Math.min(limit, n));

export function pageAnchor(
  book: Book,
  size: WindowSize,
  left: number,
  top: number,
  point: Point,
): Anchor {
  const frame = at(book.frames, top + point.y);
  return {
    ...point,
    page: frame.page,
    u: (left + point.x - inset(size.width, frame.width)) / frame.width,
    v: (top + point.y - frame.top) / frame.height,
  };
}

export function scrollFor(book: Book, size: WindowSize, anchor: Anchor) {
  const frame = book.frames[anchor.page - 1];
  return {
    left: clamp(frame.width * anchor.u - anchor.x, frame.width - size.width),
    top: clamp(frame.top + frame.height * anchor.v - anchor.y, book.height - size.height),
  };
}

// During motion keep the browser's scroll area and all page backing stores
// fixed. Only move mounted sheets. Gaps stay constant, even 500 pages down.
export function bindZoom(
  el: HTMLDivElement,
  book: Book,
  size: WindowSize,
  fit: number,
  scale: number,
  commit: (next: Zoom) => void,
) {
  let motion: ReturnType<typeof start> | undefined;
  let goal: number | undefined;
  let animation = 0,
    idle = 0;
  let touchSpan = 0,
    gestureScale = 0;
  const width = book.frames[0].width;
  const gap = book.frames[0].top;
  const label = el.parentElement?.querySelector<HTMLElement>(".scale");
  function start(point: Point) {
    const { scrollTop: top, scrollLeft: left } = el;
    const anchor = pageAnchor(book, size, left, top, point);
    const sheets = Array.from(el.querySelectorAll<HTMLElement>(".sheet"), (node) => {
      const frame = book.frames[Number(node.dataset.page) - 1];
      return { node, frame, y: frame.top - top };
    });
    el.dataset.zooming = "";
    return { anchor, sheets, left, top, value: scale, x: inset(size.width, width) - left, width };
  }
  // A pinch can take over from a button animation between any two frames.
  // Use the last projected sheet bounds, not the original scroll position.
  // This also lets the wheel pivot follow the mouse without a layout read.
  function grab(point: Point) {
    if (!motion) return start(point);
    if (motion.anchor.x === point.x && motion.anchor.y === point.y) return motion;
    const sheet = motion.sheets.findLast((s) => s.y <= point.y) ?? motion.sheets[0];
    if (sheet)
      motion.anchor = {
        ...point,
        page: sheet.frame.page,
        u: (point.x - motion.x) / motion.width,
        v: (point.y - sheet.y) / ((sheet.frame.height * motion.width) / width),
      };
    return motion;
  }
  function clear() {
    cancelAnimationFrame(animation);
    clearTimeout(idle);
    goal = undefined;
    touchSpan = 0;
    gestureScale = 0;
    if (!motion) return;
    for (const sheet of motion.sheets) sheet.node.style.removeProperty("transform");
    delete el.dataset.zooming;
    if (label) delete label.dataset.live;
    motion = undefined;
    el.dispatchEvent(new Event("paperszoomend"));
  }
  function finish() {
    if (!motion) return;
    cancelAnimationFrame(animation);
    clearTimeout(idle);
    commit({ value: Math.round(motion.value * 1000) / 1000, anchor: { ...motion.anchor } });
  }
  function move(value: number, point?: Point, direct = true) {
    if (!motion) return;
    const { anchor, left, top, sheets } = motion;
    if (point) {
      anchor.x = point.x;
      anchor.y = point.y;
    }
    motion.value = boundZoom(value);
    if (direct) goal = undefined;
    if (direct && label) {
      const percent = Math.round(motion.value * 100) + "%";
      if (label.dataset.live !== percent) label.dataset.live = percent;
    }
    const nextWidth = fit * motion.value;
    const factor = nextWidth / width;
    const nextY = (y: number, page: number) => (y - page * gap) * factor + page * gap;
    const focus = book.frames[anchor.page - 1];
    const nextTop = clamp(
      nextY(focus.top + focus.height * anchor.v, anchor.page) - anchor.y,
      nextY(book.height, book.frames.length + 1) - size.height,
    );
    const nextLeft = clamp(nextWidth * anchor.u - anchor.x, nextWidth - size.width);
    motion.x = inset(size.width, nextWidth) - nextLeft;
    motion.width = nextWidth;
    const dx = motion.x - inset(size.width, width) + left;
    for (const sheet of sheets) {
      const { node, frame } = sheet;
      sheet.y = nextY(frame.top, frame.page) - nextTop;
      const dy = sheet.y - frame.top + top;
      node.style.transform = "translate3d(" + dx + "px," + dy + "px,0) scale(" + factor + ")";
    }
  }
  function adjust(step: -1 | 0 | 1) {
    // Repeated keys build on the last requested step. A pinch takes
    // precedence over the committed state until its idle timer fires.
    const base = goal ?? motion?.value ?? scale;
    const target = steppedZoom(base, step);
    if (target === scale && !motion) return;
    goal = target;
    touchSpan = gestureScale = 0;
    if (label) label.dataset.live = Math.round(target * 100) + "%";
    clearTimeout(idle);
    cancelAnimationFrame(animation);
    motion ??= start({ x: size.width / 2, y: el.scrollTop < 1 ? gap : size.height / 2 });
    const from = motion.value;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || from === target) {
      move(target, undefined, false);
      finish();
      return;
    }
    const time = performance.now();
    function tick(now: number) {
      const t = clamp((now - time) / 155, 1);
      move(from + (target - from) * (1 - (1 - t) ** 3), undefined, false);
      if (t < 1) animation = requestAnimationFrame(tick);
      else finish();
    }
    animation = requestAnimationFrame(tick);
  }
  const rect = el.getBoundingClientRect();
  const local = (x: number, y: number) => ({ x: x - rect.left, y: y - rect.top });
  function wheel(e: WheelEvent) {
    if (!e.ctrlKey) {
      if (motion) finish();
      return;
    }
    e.preventDefault();
    if (touchSpan || gestureScale || !e.deltaY) return;
    cancelAnimationFrame(animation);
    motion = grab(local(e.clientX, e.clientY));
    move(motion.value * Math.exp(-e.deltaY * (e.deltaMode === 0 ? 0.01 : 0.14)));
    clearTimeout(idle);
    idle = window.setTimeout(finish, 110);
  }
  function fingers(e: TouchEvent) {
    if (e.touches.length !== 2) {
      if (touchSpan) {
        touchSpan = 0;
        finish();
      }
      return;
    }
    if (e.cancelable) e.preventDefault();
    const [a, b] = Array.from(e.touches);
    const point = local((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    const span = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (span < 1) return;
    if (!touchSpan) {
      cancelAnimationFrame(animation);
      clearTimeout(idle);
      motion = grab(point);
      touchSpan = span / motion.value;
    }
    move(span / touchSpan, point);
  }
  function gesture(e: Event) {
    e.preventDefault();
    if (touchSpan) return;
    const event = e as MouseEvent & { scale: number };
    if (e.type === "gestureend") {
      if (gestureScale) {
        gestureScale = 0;
        finish();
      }
      return;
    }
    if (!Number.isFinite(event.scale) || event.scale <= 0) return;
    if (!gestureScale) {
      clearTimeout(idle);
      cancelAnimationFrame(animation);
      motion = grab(
        event.clientX || event.clientY
          ? local(event.clientX, event.clientY)
          : { x: size.width / 2, y: size.height / 2 },
      );
      gestureScale = motion.value;
    }
    move(event.scale * gestureScale);
  }
  // Page jumps, search reveals and keyboard scrolls own the next
  // reading position. Never restore a stale gesture anchor over them.
  function interrupt() {
    if (!motion) return;
    const value = Math.round(motion.value * 1000) / 1000;
    clear();
    commit({ value });
  }
  const abort = new AbortController();
  const options = { passive: false, signal: abort.signal };
  el.addEventListener("wheel", wheel, options);
  for (const name of ["touchstart", "touchmove", "touchend", "touchcancel"] as const)
    el.addEventListener(name, fingers, options);
  for (const name of ["gesturestart", "gesturechange", "gestureend"])
    el.addEventListener(name, gesture, options);
  return {
    adjust,
    interrupt,
    scrolled() {
      // A queued scroll event can arrive *after* a new pinch read its
      // start position. Only an actual change since that read wins.
      if (motion && (motion.top !== el.scrollTop || motion.left !== el.scrollLeft)) interrupt();
    },
    dispose() {
      abort.abort();
      clear();
    },
  };
}
