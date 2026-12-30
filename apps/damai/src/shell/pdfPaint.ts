import type { PDFPageProxy } from "pdfjs-dist";
import * as stylex from "@stylexjs/stylex";

const s = stylex.create({ page: { width: "100%", height: "100%", display: "block" } });

// CSS responds to each split drag immediately. Paint into a detached canvas
// once the new size settles so the previous frame never flashes white.
export function paintPage(host: HTMLElement, page: PDFPageProxy, failed: () => void) {
  const viewport = page.getViewport({ scale: 1 });
  let timer = 0;
  let task: ReturnType<PDFPageProxy["render"]> | undefined;
  let frame: HTMLCanvasElement | undefined;

  const paint = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    // Bound memory for large scans and browser zoom. Two frames can overlap.
    const density = Math.min(
      Math.max(1.25, devicePixelRatio),
      3,
      Math.sqrt(5_000_000 / (width * height)),
      8192 / width,
      8192 / height,
    );
    const w = Math.max(1, Math.round(width * density));
    const h = Math.max(1, Math.round(height * density));
    if (frame?.width === w && frame.height === h) return;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    Object.assign(canvas, stylex.props(s.page));
    try {
      const current = page.render({
        canvas,
        viewport,
        transform: [w / viewport.width, 0, 0, h / viewport.height, 0, 0],
      });
      task = current;
      void current.promise.then(
        () => {
          if (task !== current) return;
          task = undefined;
          host.replaceChildren(canvas);
          if (frame) frame.width = 0;
          frame = canvas;
        },
        () => {
          if (task === current && !frame) failed();
        },
      );
    } catch {
      if (!frame) failed();
    }
  };
  const resize = () => {
    clearTimeout(timer);
    task?.cancel();
    task = undefined;
    timer = window.setTimeout(paint, frame ? 110 : 0);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  window.addEventListener("resize", resize);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", resize);
    clearTimeout(timer);
    task?.cancel();
    task = undefined;
    if (frame) frame.width = 0;
  };
}
