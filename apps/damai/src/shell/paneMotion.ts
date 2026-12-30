import { EditorView } from "@codemirror/view";
import { useLayoutEffect, useRef } from "react";
import type { Controller } from "./controller";
import type { Box, Rect } from "./layout";
import type { SettingsValue } from "./workspace";

type Scene = {
  boxes: Box[];
  focused: string;
  w: number;
  h: number;
  dragging: boolean;
  single: boolean;
  overlay: boolean;
};
type Frame = Scene & { inset: Map<string, number>; settings: SettingsValue };
type Flights = Map<HTMLElement, Animation>;

function find(frame: Frame, id: string) {
  return frame.boxes.find(({ pane }) => pane.id === id)?.rect;
}

function moved(a: Rect, b: Rect) {
  return a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h;
}

// Start inside the side that opened. Splitting a row should leave the
// horizontal position of the note untouched, and vice versa.
function entrance(box: Rect, origin: Rect) {
  const x = box.x + box.w / 2 - origin.x - origin.w / 2;
  const y = box.y + box.h / 2 - origin.y - origin.h / 2;
  const offset = (d: number, span: number) =>
    Math.round(Math.sign(d) * Math.min(Math.abs(d), span * 0.3, 144));
  return { x: offset(x, box.w), y: offset(y, box.h) };
}

// The browser lays out the final boxes once. Only the empty focus frame
// changes scale. Controls, hit areas and the editor's glyphs keep their size.
type Start = { x: number; y: number; sx?: number; sy?: number; opacity?: number };
function glide(
  flights: Flights,
  node: HTMLElement,
  duration: number,
  start: Start,
  endOpacity = 1,
) {
  let { x, y, opacity = 1, sx = 1, sy = 1 } = start;
  const current = flights.get(node);
  if (current) {
    // A repeat can arrive mid-flight. Resume at the last painted position.
    const style = getComputedStyle(node);
    const at = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
    x += at.e;
    y += at.f;
    sx *= at.a;
    sy *= at.d;
    opacity = Number(style.opacity);
    current.cancel();
    flights.delete(node);
  }
  if (!(x || y || sx !== 1 || sy !== 1 || opacity !== endOpacity)) return;
  const scale = sx === 1 && sy === 1 ? "" : " scale(" + sx + "," + sy + ")";
  const active = node.animate(
    [
      { transform: "translate(" + x + "px," + y + "px)" + scale, opacity },
      { transform: "none", opacity: endOpacity },
    ],
    { id: "damai-pane", duration, easing: "cubic-bezier(.14,.84,.18,1)" },
  );
  flights.set(node, active);
  active.onfinish = active.oncancel = () => {
    if (flights.get(node) === active) flights.delete(node);
  };
}
function stop(flights: Flights) {
  for (const a of flights.values()) a.cancel();
  flights.clear();
}

function visibleCaret(view: EditorView, heightLost: number) {
  if (!view.hasFocus || view.state.selection.main.head === 0) return false;
  const caret = view.scrollDOM.querySelector<HTMLElement>(".cm-cursor-primary");
  if (!caret) return false;
  const y = caret.offsetTop - view.scrollDOM.scrollTop;
  // React has committed the new pane size. Its old caret layer still belongs
  // to the previous viewport until CodeMirror makes its next measurement.
  return y + caret.offsetHeight > 0 && y < view.scrollDOM.clientHeight + heightLost;
}

// Let CodeMirror batch cursor reads with its own measurement pass. Scrolling
// the note away from its caret before a drag should preserve the reading spot.
function retainCaret(view: EditorView) {
  view.requestMeasure({
    key: retainCaret,
    read(view) {
      const cursor = view.coordsAtPos(view.state.selection.main.head);
      if (!cursor) return 0;
      const viewport = view.scrollDOM.getBoundingClientRect();
      if (cursor.top < viewport.top) return cursor.top - viewport.top - 8;
      if (cursor.bottom > viewport.bottom) return cursor.bottom - viewport.bottom + 8;
      return 0;
    },
    write(delta, view) {
      if (delta) view.scrollDOM.scrollTop += delta;
    },
  });
}

export function usePaneMotion(c: Controller, scene: Scene) {
  const { boxes, w, h, focused, dragging, single, overlay } = scene;
  const flights = useRef<Flights>(new Map());
  const stage = useRef<HTMLElement>(null);
  const prior = useRef<Frame | null>(null);
  const follow = useRef(false);

  useLayoutEffect(() => {
    const root = stage.current!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const active = flights.current;
    const settle = () => stop(active);
    root.addEventListener("pointerdown", settle, true);
    motion.addEventListener("change", settle);
    return () => {
      root.removeEventListener("pointerdown", settle, true);
      motion.removeEventListener("change", settle);
      settle();
    };
  }, []);

  useLayoutEffect(() => {
    const root = stage.current!,
      old = prior.current;
    const settings = c.w.state.settings;
    const next: Frame = { ...scene, settings, inset: old?.inset ?? new Map() };
    prior.current = next;
    const current = find(next, focused);
    if (!current?.w || !current.h || !w || !h) return;
    const changed =
      !old ||
      boxes.length !== old.boxes.length ||
      boxes.some(({ pane, rect }) => {
        const before = find(old, pane.id);
        return !before || moved(before, rect);
      });
    if (old && (changed || old.dragging !== dragging) && !single && !old.single) {
      const last = c.views.get(old.focused),
        active = c.views.get(focused);
      if (!old.dragging) {
        const before = find(old, old.focused),
          after = find(next, old.focused);
        follow.current = !!(last && before && after && visibleCaret(last.view, before.h - after.h));
      }
      if (follow.current && active && last?.file === active.file) {
        const { view } = active;
        if (last.view === view) retainCaret(view);
        else if (!find(old, focused)) {
          // A fresh split may not have rendered the selected line yet.
          view.dispatch({
            effects: EditorView.scrollIntoView(view.state.selection.main.head, {
              y: "nearest",
              yMargin: 8,
            }),
          });
        }
      }
    }
    // Cache the real column edge, including the configured measure and line
    // numbers. Dragging does not need any per-frame geometry reads here.
    if (
      !single &&
      !dragging &&
      (changed ||
        old?.dragging ||
        old?.single ||
        old?.settings !== settings ||
        boxes.some(({ pane }, i) => pane.current !== old?.boxes[i]?.pane.current))
    ) {
      next.inset = new Map(
        boxes.map(({ pane }) => [pane.id, c.views.get(pane.id)?.view.contentDOM.offsetLeft ?? 0]),
      );
    }
    if (overlay || single || dragging || old?.w !== w || old.h !== h) {
      if (flights.current.size) stop(flights.current);
      return;
    }
    if (
      old.single ||
      old.dragging ||
      !old.boxes.length ||
      (!changed && old.focused === focused) ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const origin = find(old, old.focused);
    if (!origin) return;
    const entering = boxes.length > old.boxes.length;
    const duration = entering ? 155 : boxes.length < old.boxes.length ? 132 : 104;
    if (changed) {
      for (const surface of root.querySelectorAll<HTMLElement>("[data-pane-surface]")) {
        const id = surface.dataset.paneSurface!,
          to = find(next, id),
          from = find(old, id);
        if (!to) continue;
        if (!from) {
          glide(flights.current, surface, duration, { ...entrance(to, origin), opacity: 0.45 });
        } else if (moved(from, to)) {
          const dx = from.x - to.x + (old.inset.get(id) ?? 0) - (next.inset.get(id) ?? 0);
          glide(flights.current, surface, duration, { x: dx, y: from.y - to.y });
        }
      }
    }
    const frame = root.querySelector<HTMLElement>("[data-pane-frame]");
    if (!frame || !moved(origin, current)) return;
    if (entering) {
      glide(flights.current, frame, duration, { ...entrance(current, origin), opacity: 0.25 });
    } else {
      glide(
        flights.current,
        frame,
        duration,
        {
          x: origin.x - current.x,
          y: origin.y - current.y,
          sx: origin.w / current.w,
          sy: origin.h / current.h,
        },
        boxes.length === 1 ? 0 : 1,
      );
    }
  });
  return stage;
}
