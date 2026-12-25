import { useLayoutEffect, useRef, type PointerEvent } from "react";

// The moving row follows the pointer. Preview the gap with transforms so the
// reading order stays untouched until release, including on pointercancel.
export function useQueueDrag(
  ids: string[],
  arrange: (from: number, to: number) => void,
) {
  const list = useRef<HTMLOListElement>(null);
  const cancel = useRef<() => void>(undefined);
  const order = JSON.stringify(ids);
  useLayoutEffect(() => () => cancel.current?.(), [order]);
  const suppress = useRef(false);

  function start(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      cancel.current ||
      !list.current
    )
      return;
    suppress.current = false;
    const handle: HTMLButtonElement = event.currentTarget;
    const pointer = event.pointerId;
    const rows = Array.from(list.current.children) as HTMLElement[];
    const row = rows[from]!;
    const boxes = rows.map((el) => el.getBoundingClientRect());
    const source = boxes[from]!;
    const rail = list.current.closest("aside")!;
    const floating = getComputedStyle(rail).position === "sticky";
    const bounds = floating
      ? rail.getBoundingClientRect()
      : { top: 0, bottom: innerHeight - 64 };
    const scroller = floating ? rail : window;
    const offset = () => (floating ? rail.scrollTop : window.scrollY);
    const origin = event.clientY + offset();
    let y = event.clientY,
      to = from,
      frame = 0;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    handle.setPointerCapture(pointer);
    function paint() {
      frame = 0;
      if (!suppress.current) return;
      const shift = y + offset() - origin;
      const edgeY = (shift > 0 ? source.bottom : source.top) + shift;
      to = from;
      for (const [i, box] of boxes.entries()) {
        if (shift < 0 && i < from && edgeY < box.top + box.height / 2) {
          to = i;
          break;
        }
        if (shift > 0 && i > from && edgeY > box.top + box.height / 2) to = i;
      }
      rows.forEach((el, i) => {
        const dy =
          i === from
            ? shift
            : i >= to && i < from
              ? source.height
              : i <= to && i > from
                ? -source.height
                : 0;
        el.style.translate = "0 " + dy + "px";
      });
      const edge =
        y < bounds.top + 46
          ? y - bounds.top - 46
          : y > bounds.bottom - 46
            ? y - bounds.bottom + 46
            : 0;
      if (edge) {
        const before = offset();
        scroller.scrollBy(
          0,
          Math.sign(edge) * Math.min(12, Math.ceil(Math.abs(edge) / 4)),
        );
        if (before !== offset()) frame = requestAnimationFrame(paint);
      }
    }
    function move(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointer) return;
      y = e.clientY;
      if (!suppress.current && Math.abs(y + offset() - origin) < 5) return;
      suppress.current = true;
      row.setAttribute("data-dragging", "");
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function finish(commit = false) {
      controller.abort();
      cancel.current = undefined;
      cancelAnimationFrame(frame);
      row.removeAttribute("data-dragging");
      if (handle.hasPointerCapture(pointer))
        handle.releasePointerCapture(pointer);
      const rect = row.getBoundingClientRect();
      rows.forEach((el) => {
        el.style.translate = "";
        if (commit && to !== from) {
          el.getAnimations()
            .filter(
              (a) =>
                a instanceof CSSTransition &&
                a.transitionProperty === "translate",
            )
            .forEach((a) => a.cancel());
        }
      });
      if (commit && from !== to) {
        const target = boxes[to]!;
        const top =
          (to < from ? target.top : target.bottom - source.height) -
          (event.clientY + offset() - origin);
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          row.animate(
            [
              { translate: "0 " + (rect.top - top) + "px" },
              { translate: "none" },
            ],
            { duration: 165, easing: "ease-out" },
          );
        arrange(from, to);
      }
    }
    cancel.current = () => finish();
    handle.addEventListener("pointermove", move, options);
    handle.addEventListener(
      "pointerup",
      (e) => {
        if (pointer !== e.pointerId) return;
        if (frame) {
          cancelAnimationFrame(frame);
          paint();
        }
        finish(true);
      },
      options,
    );
    for (const type of ["pointercancel", "lostpointercapture"] as const)
      handle.addEventListener(
        type,
        (e) => {
          if (pointer === e.pointerId) finish();
        },
        options,
      );
    window.addEventListener("blur", cancel.current, options);
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") finish();
      },
      options,
    );
  }
  return { list, start, suppress };
}
