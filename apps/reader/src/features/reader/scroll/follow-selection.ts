import type { DomPoint } from "./column-text-points";
import { restoreSelection, type SelectionLocators } from "./selection-transfer";

/** The pointer stays captured by the cue while the column mounts beneath it. */
export interface SelectionDrag {
  x: number;
  y: number;
  originY: number;
  state: "down" | "released" | "cancelled";
}

/** Follow word ends on the next page. Measure once, then move in
 * column coordinates, so scrolling under a still finger also selects. */
export function followSelection({
  pointer,
  scroller,
  scrollTo,
  content,
  original,
  steps,
  lineHeight,
  select,
  finish,
}: {
  pointer: SelectionDrag;
  scroller: HTMLElement;
  scrollTo: (top: number) => void;
  content: HTMLElement;
  original: SelectionLocators;
  steps: readonly { point: DomPoint }[];
  lineHeight: number;
  select: (i: number) => void;
  finish: (endpointY: number | null) => void;
}) {
  const initial = scroller.scrollTop;
  const probe = document.createRange();
  const ends = steps.flatMap(({ point }, index) => {
    probe.setStart(point.node, point.offset);
    probe.collapse(true);
    const rect = probe.getClientRects()[0];
    return rect ? [{ index, x: rect.left, y: rect.top + rect.height / 2 }] : [];
  });
  const first = ends[0],
    last = ends.at(-1);
  if (!first || !last) {
    finish(null);
    return { stop() {} };
  }
  const bottom = scroller.getBoundingClientRect().bottom;
  const limit = Math.max(0, last.y - first.y + lineHeight);
  let distance = 0;
  let frame = 0;
  let previous = performance.now();
  let shown = -1;
  const advance = (now: number) => {
    const dt = Math.min(40, now - previous) / 1000;
    previous = now;
    const dy = pointer.y - pointer.originY;
    const held = pointer.state === "down";
    // Move left or right to refine, hold near the
    // bottom for more lines, or pull back through the original boundary.
    const edge = Math.min(bottom - 36, pointer.originY + 21);
    const speed = Math.min(1, Math.max(0, (pointer.y - edge) / 30));
    if (held)
      distance = Math.min(limit, distance + dt * lineHeight * 5 * speed);
    const y = first.y + distance + Math.min(lineHeight * 0.4, dy - 16);
    if (
      pointer.state === "cancelled" ||
      dy < -5 ||
      y < first.y - lineHeight * 0.6
    ) {
      if (shown !== -1 || pointer.state === "cancelled") {
        restoreSelection(content, original);
        shown = -1;
      }
      distance = 0;
      scrollTo(initial);
    } else {
      scrollTo(initial + distance);
      let nearest = first;
      let best = Infinity;
      for (const end of ends) {
        const score =
          Math.round(Math.abs(end.y - y) / lineHeight) * window.innerWidth +
          Math.abs(end.x - pointer.x);
        if (score < best) {
          best = score;
          nearest = end;
        }
      }
      if (nearest.index !== shown) {
        shown = nearest.index;
        select(shown);
      }
    }
    if (held) frame = requestAnimationFrame(advance);
    else {
      const end = ends.find((point) => point.index === shown);
      finish(end ? end.y + initial - scroller.scrollTop : null);
    }
  };
  frame = requestAnimationFrame(advance);
  return { stop: () => cancelAnimationFrame(frame) };
}
