import { haptic } from "./haptics";

type Point = { x: number; y: number };
type View = Point & { scale: number; clip?: string };
type Size = { width: number; height: number };
const rest = { x: 0, y: 0, scale: 1 };
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n));
const clamp = (n: number) => Math.min(8, Math.max(1, n));

export function clampImage(v: View, box: Size, image: Size): View {
  const scale = clamp(v.scale);
  return {
    scale,
    x: limit(v.x, Math.max(0, (image.width * scale - box.width) / 2)),
    y: limit(v.y, Math.max(0, (image.height * scale - box.height) / 2)),
  };
}
// Locations are relative to the stage center. Preserve the image point
// under the middle of the two fingers as both distance and midpoint change.
export function magnify(v: View, factor: number, from: Point, to: Point): View {
  const scale = clamp(v.scale * factor);
  return {
    scale,
    x: to.x - ((from.x - v.x) * scale) / v.scale,
    y: to.y - ((from.y - v.y) * scale) / v.scale,
  };
}

type Stage = {
  root: HTMLDialogElement;
  image: HTMLImageElement;
  shade: HTMLElement;
  tools: HTMLElement;
  source: HTMLImageElement;
  origin: DOMRect;
  dismiss: () => void;
  zoomed: (value: boolean) => void;
};

export function imageMotion({ root, image, shade, tools, source, origin, dismiss, zoomed }: Stage) {
  const slow = matchMedia("(prefers-reduced-motion:reduce)");
  const events = new AbortController(),
    on = { signal: events.signal };
  const pointers = new Map<number, Point>();
  const original = {
    width: source.naturalWidth || origin.width,
    height: source.naturalHeight || origin.height,
  };
  let view: View = rest,
    box: Size,
    base: Size;
  let dragging = false,
    pinched = false,
    closing = false,
    moved = false;
  let lastTap: { point: Point; at: number } | undefined, toggle: number | undefined;
  let speed = 0,
    time = 0;
  let motion: Animation | undefined, dim: Animation | undefined, bar: Animation | undefined;
  let start: Point, prev: Point;
  function layout() {
    box = { width: root.clientWidth, height: root.clientHeight };
    const size = Math.min(
      box.width / original.width,
      box.height / original.height,
      Math.max(1, window.devicePixelRatio),
    );
    base = { width: original.width * size, height: original.height * size };
    image.style.width = base.width + "px";
    image.style.height = base.height + "px";
    image.style.left = (box.width - base.width) / 2 + "px";
    image.style.top = (box.height - base.height) / 2 + "px";
  }
  function fromSource(): View {
    const r = source.isConnected ? source.getBoundingClientRect() : origin;
    const fit = getComputedStyle(source).objectFit === "cover" ? Math.max : Math.min;
    const scale = fit(r.width / base.width, r.height / base.height);
    const centerX = r.x + r.width / 2;
    const centerY = r.y + r.height / 2;
    const target: View = { x: centerX - box.width / 2, y: centerY - box.height / 2, scale };
    if (!scale) return target;

    // The top-layer image loses the scroller's clip. Match the visible
    // pixels, including a Journal thumbnail's crop, at either end of the flight.
    const port = source.closest(".cm-scroller, [data-stream]")?.getBoundingClientRect() ?? r;
    const w = base.width * scale,
      h = base.height * scale;
    const top = Math.max(0, Math.max(port.top, r.top) - (centerY - h / 2));
    const bottom = Math.max(0, centerY + h / 2 - Math.min(port.bottom, r.bottom));
    const left = Math.max(0, Math.max(port.left, r.left) - (centerX - w / 2));
    const right = Math.max(0, centerX + w / 2 - Math.min(port.right, r.right));
    if (top + bottom >= h || left + right >= w) return { ...target, scale: 0 };
    if (Math.max(top, bottom, left, right) > 0.5)
      target.clip = `inset(${(100 * top) / h}% ${(100 * right) / w}% ${(100 * bottom) / h}% ${(100 * left) / w}%)`;
    return target;
  }
  const transform = (v: View) =>
    "translate3d(" + v.x + "px," + v.y + "px,0) scale(" + v.scale + ")";
  function present(v: View, opacity = 1) {
    if (view.clip !== v.clip) image.style.clipPath = v.clip ?? "";
    view = v;
    image.style.transform = transform(v);
    shade.style.opacity = String(opacity);
    const zoom = v.scale > 1 ? "in" : "fit";
    if (root.dataset.zoom !== zoom) {
      root.dataset.zoom = zoom;
      zoomed(zoom === "in");
    }
  }
  function interrupt() {
    if (!motion && !dim && !bar) return;
    const style = getComputedStyle(image);
    const matrix = new DOMMatrixReadOnly(style.transform);
    const clip = closing && style.clipPath !== "none" ? style.clipPath : undefined;
    const alpha = Number(getComputedStyle(shade).opacity);
    motion?.cancel();
    dim?.cancel();
    bar?.cancel();
    motion = dim = bar = undefined;
    present({ x: matrix.e, y: matrix.f, scale: matrix.a, clip }, alpha);
  }
  function animate(v: View, ms: number, end?: () => void) {
    interrupt();
    const initial = view,
      opacity = Number(shade.style.opacity);
    const alpha = closing ? 0 : 1;
    present(v, alpha);
    if (slow.matches || !ms) {
      end?.();
      return;
    }
    const options = { duration: ms, easing: "cubic-bezier(.19,.78,.22,1)" };
    dim = shade.animate([{ opacity }, { opacity: alpha }], options);
    const frame = (value: View) => ({
      transform: transform(value),
      clipPath: value.clip ?? "inset(0%)",
    });
    motion = image.animate(
      initial.clip || v.clip
        ? [frame(initial), frame(v)]
        : [{ transform: transform(initial) }, { transform: transform(v) }],
      options,
    );
    if (closing || initial.scale < 1)
      bar = tools.animate([{ opacity: closing ? 1 : 0 }, { opacity: alpha }], options);
    motion.onfinish = () => {
      motion = dim = bar = undefined;
      end?.();
    };
  }
  function close(end: () => void) {
    if (closing) return;
    closing = true;
    events.abort();
    observer.disconnect();
    clearTimeout(toggle);
    tools.style.opacity = "0";
    const target = fromSource();
    if (!target.scale || !source.isConnected) {
      interrupt();
      if (slow.matches) {
        end();
        return;
      }
      motion = root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 115 });
      motion.onfinish = end;
    } else animate(target, 210, end);
  }
  function point(e: MouseEvent) {
    return { x: e.clientX - box.width / 2, y: e.clientY - box.height / 2 };
  }
  function pair() {
    const [a, b] = [...pointers.values()];
    return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, dist: Math.max(4, gap(a!, b!)) };
  }
  const constrain = (v: View) => clampImage(v, box, base);
  function zoom(focus: Point = { x: 0, y: 0 }) {
    if (closing) return;
    interrupt();
    clearTimeout(toggle);
    lastTap = undefined;
    const factor = Math.max(2, Math.min(3, box.height / base.height));
    animate(view.scale > 1.01 ? rest : constrain(magnify(view, factor, focus, focus)), 235);
  }
  root.addEventListener(
    "pointerdown",
    (e) => {
      if (
        (e.target instanceof Element && e.target.closest("button")) ||
        e.button !== 0 ||
        pointers.size === 2
      )
        return;
      clearTimeout(toggle);
      interrupt();
      if (view.scale < 1) present(rest);
      root.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, point(e));
      time = e.timeStamp;
      speed = 0;
      if (pointers.size === 1) {
        start = prev = point(e);
        moved = pinched = dragging = false;
      } else {
        pinched = true;
        lastTap = undefined;
        dragging = false;
      }
    },
    on,
  );
  root.addEventListener(
    "pointermove",
    (e) => {
      if (!pointers.has(e.pointerId)) return;
      const p = point(e);
      if (pointers.size === 2) {
        const before = pair();
        pointers.set(e.pointerId, p);
        const after = pair();
        present(constrain(magnify(view, after.dist / before.dist, before, after)));
        return;
      }
      pointers.set(e.pointerId, p);
      if (!moved && gap(p, start) < 5) return;
      moved = true;
      const dx = p.x - prev.x,
        dy = p.y - prev.y;
      if (view.scale > 1.001)
        present(constrain({ scale: view.scale, x: view.x + dx, y: view.y + dy }));
      else if (!pinched) {
        dragging = true;
        const y = (p.y - start.y) * 0.89;
        present(
          { scale: 1, x: (p.x - start.x) * 0.34, y },
          Math.max(0.12, 1 - Math.abs(y) / (box.height * 0.57)),
        );
      }
      if (e.timeStamp > time) speed = dy / (e.timeStamp - time);
      time = e.timeStamp;
      prev = p;
    },
    on,
  );
  function finish(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) {
      start = prev = [...pointers.values()][0]!;
      return;
    }
    const cancelled = e.type !== "pointerup";
    if (
      dragging &&
      !cancelled &&
      (Math.abs(view.y) > Math.min(115, box.height * 0.16) ||
        (Math.abs(view.y) > 23 && speed * Math.sign(view.y) > 0.65 && e.timeStamp - time < 80))
    ) {
      haptic("snap");
      dismiss();
      return;
    }
    if (cancelled || moved || pinched) {
      if (view.scale < 1.02) animate(rest, 205);
      lastTap = undefined;
      return;
    }
    const r = image.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      dismiss();
      return;
    }
    const p = point(e);
    if (lastTap && e.timeStamp - lastTap.at < 310 && gap(lastTap.point, p) < 34) zoom(p);
    else {
      lastTap = { point: p, at: e.timeStamp };
      toggle = window.setTimeout(() => {
        tools.inert = !tools.inert;
        tools.style.opacity = tools.inert ? "0" : "1";
      }, 310);
    }
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    root.addEventListener(event, finish, on);
  root.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      interrupt();
      const p = point(e);
      if (e.ctrlKey || (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey))
        present(constrain(magnify(view, Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.002)), p, p)));
      else present(constrain({ ...view, x: view.x - e.deltaX, y: view.y - e.deltaY }));
    },
    { ...on, passive: false },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "0") animate(rest, 155);
      else if (e.key === "+" || e.key === "=" || e.key === "-")
        animate(constrain({ ...view, scale: view.scale * (e.key === "-" ? 0.67 : 1.5) }), 135);
      else if (e.key.startsWith("Arrow"))
        animate(
          constrain({
            ...view,
            x: view.x + (e.key === "ArrowLeft" ? 60 : e.key === "ArrowRight" ? -60 : 0),
            y: view.y + (e.key === "ArrowUp" ? 60 : e.key === "ArrowDown" ? -60 : 0),
          }),
          95,
        );
      else return;
      e.preventDefault();
    },
    on,
  );
  layout();
  const startView = fromSource();
  present(startView.scale ? startView : rest, 0);
  animate(rest, 245);
  const observer = new ResizeObserver(() => {
    if (root.clientWidth === box.width && root.clientHeight === box.height) return;
    interrupt();
    layout();
    present(rest);
    pointers.clear();
  });
  observer.observe(root);
  return {
    zoom: () => zoom(),
    close,
    dispose() {
      closing = true;
      observer.disconnect();
      events.abort();
      clearTimeout(toggle);
      motion?.cancel();
      bar?.cancel();
      dim?.cancel();
    },
  };
}
