import type { PageViewport } from "pdfjs-dist";
import type { NormalizedRect } from "textglide";
import type { Box } from "../model";

export function pdfBox(v: PageViewport, r: NormalizedRect): Box {
  const [x1, y1] = v.convertToPdfPoint(r.x * v.width, r.y * v.height);
  const [x2, y2] = v.convertToPdfPoint((r.x + r.width) * v.width, (r.y + r.height) * v.height);
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}
export function screenBox(v: PageViewport, [x1, y1, x2, y2]: Box): NormalizedRect {
  const [a, b] = v.convertToViewportPoint(x1, y1);
  const [c, d] = v.convertToViewportPoint(x2, y2);
  return {
    x: Math.min(a, c) / v.width,
    y: Math.min(b, d) / v.height,
    width: Math.abs(a - c) / v.width,
    height: Math.abs(b - d) / v.height,
  };
}
export function styleBox(r: NormalizedRect) {
  return {
    left: r.x * 100 + "%",
    top: r.y * 100 + "%",
    width: r.width * 100 + "%",
    height: r.height * 100 + "%",
  };
}
export type Frame = { page: number; top: number; height: number; width: number };
export function layout(
  count: number,
  width: number,
  ratio: number,
  ratios: Map<number, number>,
  gap: number,
) {
  let top = gap;
  const frames: Frame[] = [];
  for (let page = 1; page <= count; page++) {
    const height = width * (ratios.get(page) ?? ratio);
    frames.push({ page, width, height, top });
    top += height + gap;
  }
  return { frames, height: top };
}
export function at(frames: Frame[], y: number) {
  let low = 0,
    high = frames.length;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (y < frames[mid].top) high = mid;
    else low = mid;
  }
  return frames[low];
}

/** Some imported sticky notes sit entirely outside the crop box. Keep the
 * original PDF anchor, but draw a reachable pin on the nearest page edge. */
export function pin(rect: NormalizedRect, width: number, height: number): NormalizedRect {
  const w = Math.min(1, Math.max(18 / width, Math.min(28 / width, rect.width)));
  const h = (w * width) / height;
  const x = Math.min(1 - w, Math.max(0, rect.x + (rect.width - w) / 2));
  const y = Math.min(1 - h, Math.max(0, rect.y + (rect.height - h) / 2));
  return { x, y, width: w, height: h };
}
