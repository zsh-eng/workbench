import { useLayoutEffect, useRef } from "react";

// Only measure the visible rows on the phone, once with the sheet up and
// once on dismissal. No layout subscription on each card in a long library.
function visibleBooks(list: HTMLUListElement) {
  const boxes = new Map<Element, DOMRect>();
  if (list.getBoundingClientRect().top < -window.innerHeight) return boxes;
  for (const item of list.children) {
    const box = item.getBoundingClientRect();
    if (box.top >= window.innerHeight) break;
    if (box.bottom > 0) boxes.set(item, box);
  }
  return boxes;
}

export function useShelfInsertion(holdingBook: boolean) {
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<Map<Element, DOMRect> | null>(null);
  useLayoutEffect(() => {
    const shelf = list.current;
    const previous = before.current;
    before.current = null;
    if (!shelf || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (holdingBook) {
      before.current = visibleBooks(shelf);
      return;
    }
    if (!previous?.size) return;

    const timing = { duration: 320, easing: "cubic-bezier(.2,.8,.22,1)" };
    for (const [item, box] of visibleBooks(shelf)) {
      const old = previous.get(item);
      if (old && old.x === box.x && old.y === box.y) continue;
      // A book wrapping onto the next row should not fly across its neighbours.
      if (!old || (old.x !== box.x && old.y !== box.y)) {
        item.animate(
          [
            { opacity: 0, transform: "translateY(8px)" },
            { opacity: 1, transform: "none" },
          ],
          { ...timing, delay: 115, fill: "backwards" },
        );
      } else {
        item.animate(
          [
            { transform: `translate(${old.x - box.x}px,${old.y - box.y}px)` },
            { transform: "none" },
          ],
          timing,
        );
      }
    }
  }, [holdingBook]);
  return list;
}
