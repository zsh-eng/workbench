import { useLayoutEffect, useRef } from "react";
import {
  DEFAULT_HAND,
  GRAIN_WIDTH,
  GRAIN_HEIGHT,
  PEN_MOTION,
  grainTile,
  hashJitter,
  inkGradient,
  prefersReducedMotion,
  scheduleStrokes,
  seedOf,
  strokeShape,
} from "@zsh-eng/text-highlighter/pen";
import type { NormalizedRect } from "textglide";
import { ink, type Mark } from "../model";

type Shape = { mark: Mark; rects: NormalizedRect[] };

// Join adjacent words, never two columns just because they share a baseline.
// Keep the stored PDF rectangles intact for export and hit testing.
export function inkLines(rects: NormalizedRect[], width: number, height: number) {
  const rows: NormalizedRect[] = [];
  for (const r of rects) {
    const last = rows.at(-1);
    if (last) {
      const dy = Math.abs(last.y + last.height / 2 - (r.y + r.height / 2));
      const gap = Math.max(last.x - r.x - r.width, r.x - last.x - last.width) * width;
      if (
        dy < 0.45 * Math.min(last.height, r.height) &&
        gap < 0.75 * Math.max(r.height, last.height) * height
      ) {
        const x = Math.min(last.x, r.x),
          y = Math.min(last.y, r.y);
        last.width = Math.max(last.x + last.width, r.x + r.width) - x;
        last.height = Math.max(last.y + last.height, r.y + r.height) - y;
        last.x = x;
        last.y = y;
        continue;
      }
    }
    rows.push({ ...r });
  }
  return rows;
}

// A PDF is fixed print. Draw in one coordinate system so the same seed,
// chisel angle and grain stay registered at any zoom. PDF selection boxes
// already include ascenders and descenders, unlike a browser's text ranges.
const sheet = 816;
const hand = { ...DEFAULT_HAND, verticalPad: 0, edgeWave: 0.78, tilt: 0.1, pressure: 0.55 };

function paint({ mark, rects }: Shape, height: number) {
  const group = document.createElement("div");
  group.className = "pen-mark";
  group.dataset.mark = mark.id;
  const kind = mark.kind === "underline" ? "underline" : "highlight";
  group.dataset.kind = kind;
  const strokes = inkLines(rects, sheet, height).map((r, i) => {
    const seed = seedOf(mark.id + ":" + i);
    const shape = strokeShape(
      { left: r.x * sheet, top: r.y * height, width: r.width * sheet, height: r.height * height },
      seed,
      "chisel",
      kind,
      hand,
    );
    const line = document.createElement("div");
    const felt = document.createElement("div");
    Object.assign(line.style, {
      left: shape.left + "px",
      top: shape.top + "px",
      width: shape.width + "px",
      height: shape.height + "px",
    });
    Object.assign(felt.style, {
      clipPath: shape.clipPath,
      backgroundImage: "var(--grain), " + inkGradient(shape.pool, "var(--ink)"),
      backgroundPosition: Math.round(hashJitter(seed) * GRAIN_WIDTH) + "px 0, 0 0",
      backgroundSize: GRAIN_WIDTH + "px " + GRAIN_HEIGHT + "px, 100% 100%",
    });
    line.append(felt);
    group.append(line);
    return { line, width: shape.width, slant: Math.min(shape.width / 3, shape.height * 0.12) };
  });
  return { group, strokes, mark, rects };
}

type Trace = ReturnType<typeof paint>;

// Move only the leading edge. The textured contour stays put from the
// first frame until removal. No second silhouette to blend or swap in.
function edge(fraction: number, slant: number) {
  const x = fraction * 100 + "%";
  const top = "calc(" + x + " + " + fraction * slant + "px)";
  const base = "calc(" + x + " - " + (1 - fraction) * slant + "px)";
  return "polygon(0 0," + top + " 0," + base + " 100%,0 100%)";
}

function sweep(trace: Trace, scale: number, erase: boolean, done?: () => void) {
  const kind = erase ? "liftOff" : "drawOn";
  const rows = erase ? [...trace.strokes].reverse() : trace.strokes;
  const times = scheduleStrokes(
    rows.map((s) => s.width * scale),
    kind,
  );
  const easing = "cubic-bezier(" + PEN_MOTION[kind].easing.join(",") + ")";
  trace.group.toggleAttribute("data-lifting", erase);
  const flights = rows.map(({ line, slant }, i) => {
    // Undo can arrive halfway through a lift. Start from the visible edge.
    const old = line.getAnimations()[0];
    const { delay, duration } = times[i];
    // A delayed line may still be fully visible. Read the actual cut, even
    // when reversing an animation that itself started partway through.
    const clip = old && getComputedStyle(line).clipPath;
    const from = clip && clip !== "none" ? clip : edge(erase ? 1 : 0, slant);
    old?.cancel();
    const flight = line.animate([{ clipPath: from }, { clipPath: edge(erase ? 0 : 1, slant) }], {
      duration,
      delay,
      easing,
      fill: erase ? "both" : "backwards",
    });
    return flight.finished;
  });
  void Promise.all(flights).then(done, () => {
    /* interrupted by undo or unmount */
  });
}

export function useInkMotion(
  shapes: Shape[],
  ready: boolean,
  width: number,
  height: number,
  active?: string,
) {
  const host = useRef<HTMLDivElement>(null);
  const drawn = useRef(new Map<string, Trace>());
  const seen = useRef(false);
  useLayoutEffect(() => {
    const traces = drawn.current;
    return () => {
      for (const { group } of traces.values()) group.remove();
      traces.clear();
      seen.current = false;
    };
  }, [ready]);
  useLayoutEffect(() => {
    const layer = host.current;
    if (!ready || !layer || !width) return;
    const traces = drawn.current;
    const ids = new Set<string>();
    const scale = width / sheet;
    layer.style.transform = "scale(" + scale + ")";
    const moving = seen.current && !prefersReducedMotion();
    seen.current = true;
    for (const shape of shapes) {
      const { mark, rects } = shape;
      if (!rects.length || mark.kind === "note" || mark.kind === "area") continue;
      ids.add(mark.id);
      let row = traces.get(mark.id);
      const fresh = !row || row.group.hasAttribute("data-lifting");
      if (
        !row ||
        (row.mark.anchors !== mark.anchors &&
          (row.rects.length !== rects.length ||
            row.rects.some(
              (r, i) =>
                r.x !== rects[i].x ||
                r.y !== rects[i].y ||
                r.width !== rects[i].width ||
                r.height !== rects[i].height,
            ))) ||
        row.mark.kind !== mark.kind
      ) {
        row?.group.remove();
        if (!layer.style.getPropertyValue("--grain"))
          layer.style.setProperty("--grain", grainTile("#ffffff"));
        row = paint(shape, height / scale);
        layer.append(row.group);
        traces.set(mark.id, row);
      }
      row.group.style.setProperty("--ink", ink(mark.color));
      row.group.toggleAttribute("data-deep", mark.id === active);
      if (fresh && moving && row.strokes.length <= 96) sweep(row, scale, false);
      else if (row.group.hasAttribute("data-lifting")) {
        row.group.removeAttribute("data-lifting");
        for (const { line } of row.strokes) for (const a of line.getAnimations()) a.cancel();
      }
    }
    for (const [id, row] of traces) {
      if (ids.has(id) || row.group.hasAttribute("data-lifting")) continue;
      const remove = () => {
        row.group.remove();
        traces.delete(id);
      };
      if (moving && row.strokes.length <= 96)
        sweep(row, scale, true, () => {
          if (traces.get(id) === row && row.group.hasAttribute("data-lifting")) remove();
        });
      else remove();
    }
  }, [ready, shapes, width, height, active]);
  return host;
}
