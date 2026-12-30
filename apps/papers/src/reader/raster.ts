import type { PDFPageProxy, PageViewport } from "pdfjs-dist";
import type { Frame } from "./geometry";

type Box = { x: number; y: number; width: number; height: number };
const full = { x: 0, y: 0, width: 1, height: 1 };

export function density(width: number, height: number, dpr: number, pixels = 5_000_000) {
  // Limit both axes for tall scans and keep each base under 20 MiB.
  return Math.min(
    Math.max(1.25, dpr),
    3,
    Math.sqrt(pixels / (width * height)),
    8192 / width,
    8192 / height,
  );
}

export function basePixels(width: number, height: number, dpr: number) {
  const ratio = density(width, height, dpr);
  return Math.round(width * ratio) * Math.round(height * ratio);
}

// Render directly into a physical-pixel crop. Scaling x/y separately accounts
// for rounding canvas dimensions and keeps the crop registered with the base.
export function raster(
  page: PDFPageProxy,
  view: PageViewport,
  width: number,
  height: number,
  box: Box = full,
) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.max(1, Math.round(width * box.width));
  canvas.height = Math.max(1, Math.round(height * box.height));
  const w = canvas.width / box.width;
  const h = canvas.height / box.height;
  const job = page.render({
    canvas,
    viewport: view,
    transform: [w / view.width, 0, 0, h / view.height, -box.x * w, -box.y * h],
  });
  return { canvas, job };
}

// The original bitmap remains behind the detail layer for the lifetime of
// the sheet. Never clear the last good frame while new pixels are in flight.
export function refine(
  root: HTMLElement,
  page: PDFPageProxy,
  view: PageViewport,
  base: HTMLCanvasElement,
) {
  const scroller = root.closest<HTMLElement>(".pdf-scroll")!;
  let painted: Box | undefined;
  let detail: HTMLCanvasElement | undefined;
  let job: ReturnType<PDFPageProxy["render"]> | undefined;
  let timer = 0;
  const update = () => {
    if (!root.isConnected || scroller.hasAttribute("data-zooming")) return;
    const r = root.getBoundingClientRect(),
      box = scroller.getBoundingClientRect();
    const w = r.width,
      h = r.height;
    const left = Math.max(0, box.left - r.left),
      top = Math.max(0, box.top - r.top);
    const right = Math.min(w, box.left + scroller.clientWidth - r.left);
    const bottom = Math.min(h, box.top + scroller.clientHeight - r.top);
    const dpr = Math.min(3, Math.max(1.25, devicePixelRatio));
    job?.cancel();
    job = undefined;
    if (right <= left || bottom <= top || w * dpr <= base.width + 0.5) {
      detail?.remove();
      detail = undefined;
      painted = undefined;
      return;
    }
    const pad = 96;
    const x = Math.max(0, Math.floor(left) - pad),
      y = Math.max(0, Math.floor(top) - pad);
    const width = Math.min(w, Math.ceil(right) + pad) - x,
      height = Math.min(h, Math.ceil(bottom) + pad) - y;
    // Only the portion on screen (plus a little pan room) can use this
    // larger budget. A 1440 x 990 window can still reach native 2x.
    const ratio = density(width, height, dpr, 8_500_000);
    if (
      painted &&
      detail &&
      painted.x <= left / w &&
      painted.y <= top / h &&
      painted.x + painted.width >= right / w &&
      painted.y + painted.height >= bottom / h &&
      Math.abs(detail.width / painted.width - w * ratio) < 2
    )
      return;
    const next = { x: x / w, y: y / h, width: width / w, height: height / h };
    const result = raster(page, view, w * ratio, h * ratio, next);
    const { canvas } = result;
    canvas.className = "pdf-detail";
    Object.assign(canvas.style, {
      left: next.x * 100 + "%",
      top: next.y * 100 + "%",
      width: next.width * 100 + "%",
      height: next.height * 100 + "%",
    });
    job = result.job;
    job.onContinue = (resume: () => void) => {
      if (job !== result.job || scroller.hasAttribute("data-zooming")) result.job.cancel();
      else resume();
    };
    void job.promise.then(
      () => {
        if (job !== result.job) return;
        job = undefined;
        if (scroller.hasAttribute("data-zooming")) return;
        if (detail) detail.replaceWith(canvas);
        else base.after(canvas);
        detail = canvas;
        painted = next;
      },
      () => {
        /* Cancelled or out of memory. Keep the base and previous crop. */
      },
    );
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = window.setTimeout(update, 72);
  };
  // Scroll settles on a short delay. A committed scale is already
  // debounced, so position its detail as soon as the new layout is ready.
  const settle = () => {
    clearTimeout(timer);
    timer = window.setTimeout(update, 24);
  };
  // A pinch against the scale limit can cancel a scroll render without
  // causing another resize. Always recheck coverage at the handoff.
  const observer = new ResizeObserver(settle);
  scroller.addEventListener("paperszoomend", settle);
  observer.observe(root);
  observer.observe(scroller);
  scroller.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  return () => {
    observer.disconnect();
    scroller.removeEventListener("paperszoomend", settle);
    scroller.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    clearTimeout(timer);
    job?.cancel();
    job = undefined;
    detail?.remove();
  };
}

type PaintJob = { page: number; paint: () => Promise<void> };

// PDF.js can spend hundreds of milliseconds decoding one scan. Let the
// page in view reach the renderer before its neighbors. Reconsider the
// reading position between pages, without reordering the selectable DOM.
export function pagePaintQueue() {
  const pending = new Set<PaintJob>();
  let running: PaintJob | undefined;
  let first = 1,
    last = 1,
    target = 1;

  function distance(page: number) {
    // Prepare two following pages for each one behind the reader.
    return page === target ? -1 : Math.max(0, 2 * (first - page), page - last);
  }

  function next() {
    if (running) return;
    let best: PaintJob | undefined;
    for (const job of pending) {
      if (!best || distance(job.page) <= distance(best.page)) best = job;
    }
    if (!best) return;
    const job = best;
    pending.delete(job);
    running = job;
    void job.paint().finally(() => release(job));
  }
  function release(job: PaintJob) {
    if (running !== job) return;
    running = undefined;
    queueMicrotask(next);
  }

  return {
    pixels: new Map<number, number>(),
    prioritize(page: number) {
      target = page;
    },
    focus(start: number, end: number, page = start) {
      first = start;
      last = end;
      target = page;
    },
    add(page: number, paint: PaintJob["paint"]) {
      const job = { page, paint };
      pending.add(job);
      // Let all sheets in this commit register before selecting the first.
      if (pending.size === 1 && !running) queueMicrotask(next);
      return () => {
        pending.delete(job);
        release(job);
      };
    },
  };
}

// At fit width a two-page spread can pass by more quickly than PDF.js can
// decode it. Use up to three spare sheets for landscape pages. Keep recent
// neighbors on reversal, and spend the rest looking ahead. Never shrink
// the normal pinch window or change the document order.
export function bufferSpreads(
  frames: Frame[],
  start: number,
  end: number,
  previous: { start: number; end: number },
  fit: number,
  dpr: number,
  retained?: ReadonlyMap<number, number>,
) {
  let remaining = 8_000_000;
  for (let i = 0; i < 3 && end - start < 8; i++) {
    const keep = previous.start < start && start < previous.end;
    const frame = frames[keep ? start - 1 : end];
    if (!frame || frame.height >= frame.width) break;
    const width = Math.min(fit, frame.width);
    const height = width * (frame.height / frame.width);
    // A retained sheet may have been drawn at a different width or DPR.
    remaining -= retained?.get(frame.page) ?? basePixels(width, height, dpr);
    if (remaining < 0) break;
    if (keep) start--;
    else end++;
  }
  return { start, end };
}
