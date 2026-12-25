import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import type { SidebarItem, SidebarListAction, SidebarSections } from "@/v2/behaviors/sidebar-list";
import { useLatest } from "@/v2/effects/use-latest";
import { useUnmount } from "@/v2/effects/use-unmount";

export type Shelf = "pinned" | "unpinned";

interface DropTarget {
  readonly shelf: Shelf;
  readonly at: number;
}

export interface LiftDrag {
  readonly id: string;
  readonly left: number;
  readonly width: number;
  readonly target: DropTarget;
}

const DRAG_START_PX = 4;
const GLIDE_ANIM: KeyframeAnimationOptions = {
  duration: 180,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
};
const SETTLE_ANIM: KeyframeAnimationOptions = {
  duration: 160,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  fill: "forwards",
};

const glides = new WeakMap<Element, Animation>();

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * FLIP glide ported 1:1 from SessionSidebar.tsx:
 * Measures visible row positions before `change()`, flushes the layout update,
 * and smoothly glides every displaced row from its previous on-screen Y to its
 * new position without jump-back.
 */
function glide(container: HTMLElement | null, change: () => void) {
  const elements = () => [
    ...(container?.querySelectorAll<HTMLElement>("[data-sidebar-row], [data-glide]") ?? []),
  ];
  const before = new Map(elements().map((el) => [el, el.getBoundingClientRect().top]));
  change();
  if (prefersReducedMotion()) return;
  const moved = elements().flatMap((el) => {
    const from = before.get(el);
    return from !== undefined && Math.abs(el.getBoundingClientRect().top - from) >= 0.5
      ? [{ el, from }]
      : [];
  });
  for (const { el } of moved) glides.get(el)?.cancel();
  const after = moved.map(({ el }) => el.getBoundingClientRect().top);
  moved.forEach(({ el, from }, index) => {
    glides.set(
      el,
      el.animate(
        [{ transform: `translateY(${from - after[index]!}px)` }, { transform: "none" }],
        GLIDE_ANIM,
      ),
    );
  });
}

function sameTarget(a: DropTarget, b: DropTarget): boolean {
  return a.shelf === b.shelf && a.at === b.at;
}

/**
 * The pointer lift-up drag of the sidebar rows: the lifted card follows the
 * pointer, an empty slot shows where the row will land, the other rows glide,
 * and the card settles into the slot on release. The document listeners are
 * added when a press starts and removed when it ends.
 */
export function useLiftDrag({
  sections,
  items,
  dispatch,
  onPinChange,
  onLift,
}: {
  sections: SidebarSections;
  items: readonly SidebarItem[];
  dispatch: (action: SidebarListAction) => void;
  onPinChange?: (item: SidebarItem, pinned: boolean, at?: number) => void;
  onLift: () => void;
}) {
  const [drag, setDrag] = useState<LiftDrag | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const pinnedBoxRef = useRef<HTMLDivElement>(null);
  const recentBoxRef = useRef<HTMLDivElement>(null);
  const liftedRef = useRef<HTMLDivElement>(null);

  const dragRef = useRef<LiftDrag | null>(null);
  const draggedClickSuppressRef = useRef(false);
  const settlingRef = useRef<(() => void) | null>(null);
  const activeAnimRef = useRef<Animation | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const suppressResetRef = useRef<(() => void) | null>(null);

  // Unmount teardown: cancel animations and remove document listeners WITHOUT flushSync/setState.
  useUnmount(() => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    suppressResetRef.current?.();
    suppressResetRef.current = null;
    if (activeAnimRef.current) {
      activeAnimRef.current.onfinish = null;
      activeAnimRef.current.cancel();
      activeAnimRef.current = null;
    }
    settlingRef.current = null;
    dragRef.current = null;
  });

  const showDrag = (next: LiftDrag | null) => {
    dragRef.current = next;
    glide(listRef.current, () => flushSync(() => setDrag(next)));
  };

  const homeOf = (id: string): DropTarget => {
    const pinIdx = sections.pinned.findIndex((i) => i.id === id);
    if (pinIdx >= 0) return { shelf: "pinned", at: pinIdx };
    const recentIdx = sections.flat.findIndex((i) => i.id === id);
    return { shelf: "unpinned", at: Math.max(0, recentIdx) };
  };

  const targetAt = (y: number, id: string): DropTarget => {
    const indexInBox = (box: HTMLElement | null): number => {
      if (!box) return 0;
      const rows = [...box.querySelectorAll<HTMLElement>("[data-sidebar-row]")].filter(
        (row) => row.dataset.sidebarRow !== id,
      );
      return rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        const shift = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
        return rect.top - shift + rect.height / 2 < y;
      }).length;
    };
    const pinnedRect = pinnedBoxRef.current?.getBoundingClientRect();
    if (pinnedRect && y <= pinnedRect.bottom) {
      return { shelf: "pinned", at: indexInBox(pinnedBoxRef.current) };
    }
    return { shelf: "unpinned", at: indexInBox(recentBoxRef.current) };
  };

  // A drop comes from the drag's document listeners, after later renders.
  const sectionsRef = useLatest(sections);
  const itemsRef = useLatest(items);

  const commitDrop = (item: SidebarItem, target: DropTarget) => {
    const latestSections = sectionsRef.current;
    const shelfList = (
      target.shelf === "pinned" ? latestSections.pinned : latestSections.flat
    ).filter((i) => i.id !== item.id);
    const overItem =
      target.at < shelfList.length ? shelfList[target.at] : shelfList[shelfList.length - 1];
    const placement = target.at < shelfList.length ? "before" : "after";
    dispatch({
      type: "reorder",
      draggedId: item.id,
      overId: overItem?.id ?? null,
      placement,
      targetSection: target.shelf,
    });
    const nextPinned = target.shelf === "pinned";
    if (item.pinned !== nextPinned || nextPinned) {
      let globalPinIndex: number | undefined;
      if (nextPinned) {
        const allPinned = itemsRef.current.filter(
          (i) => !i.archived && i.pinned && i.id !== item.id,
        );
        if (!overItem) {
          globalPinIndex = allPinned.length;
        } else {
          const overIdx = allPinned.findIndex((i) => i.id === overItem.id);
          globalPinIndex =
            overIdx === -1 ? allPinned.length : placement === "before" ? overIdx : overIdx + 1;
        }
      }
      onPinChange?.(item, nextPinned, globalPinIndex);
    }
  };

  const settle = (id: string) => {
    const finish = () => {
      activeAnimRef.current = null;
      settlingRef.current = null;
      showDrag(null);
    };
    const hand = liftedRef.current;
    const listRect = listRef.current?.getBoundingClientRect();
    const place = listRef.current?.querySelector<HTMLElement>(
      `[data-sidebar-row="${CSS.escape(id)}"]`,
    );
    if (!hand || !listRect || !place || prefersReducedMotion()) return finish();
    const box = place.getBoundingClientRect();
    const toY = box.top - new DOMMatrixReadOnly(getComputedStyle(place).transform).m42;
    if (toY < listRect.top || toY + box.height > listRect.bottom) return finish();
    const anim = hand.animate(
      [{ transform: hand.style.transform }, { transform: `translateY(${toY}px)` }],
      SETTLE_ANIM,
    );
    activeAnimRef.current = anim;
    anim.onfinish = finish;
    settlingRef.current = () => {
      anim.onfinish = null;
      anim.cancel();
      finish();
    };
  };

  const handleRowPointerDown = (item: SidebarItem, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if ((event.target as HTMLElement | null)?.closest("button")) return;
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    settlingRef.current?.();

    const pointerId = event.pointerId;
    const rowEl = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    const rect = rowEl.getBoundingClientRect();
    const home = homeOf(item.id);
    let started = false;
    let pointerY = startY;

    const updateLiftedPosition = () => {
      if (liftedRef.current) {
        liftedRef.current.style.transform = `translateY(${pointerY - startY + rect.top}px)`;
      }
    };

    const onMove = (moved: PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      pointerY = moved.clientY;
      if (!started) {
        if (Math.hypot(moved.clientX - startX, pointerY - startY) < DRAG_START_PX) return;
        started = true;
        draggedClickSuppressRef.current = true;
        onLift();
        showDrag({ id: item.id, left: rect.left, width: rect.width, target: home });
        // The first move can also be the last one in a quick drag.
        // Resolve its target after the empty pin shelf has mounted.
      }
      moved.preventDefault();
      updateLiftedPosition();
      const scroller = listRef.current?.parentElement;
      if (scroller && scroller.scrollHeight > scroller.clientHeight) {
        const bounds = scroller.getBoundingClientRect();
        if (pointerY < bounds.top + 24) scroller.scrollTop -= 8;
        else if (pointerY > bounds.bottom - 24) scroller.scrollTop += 8;
      }
      const last = dragRef.current;
      if (!last) return;
      const nextTarget = targetAt(pointerY, item.id);
      if (!sameTarget(last.target, nextTarget)) {
        showDrag({ ...last, target: nextTarget });
      }
    };

    const armSuppressClear = (stillPressed: boolean) => {
      suppressResetRef.current?.();
      if (!stillPressed) {
        const timer = window.setTimeout(() => {
          draggedClickSuppressRef.current = false;
          suppressResetRef.current = null;
        }, 0);
        suppressResetRef.current = () => window.clearTimeout(timer);
        return;
      }
      const clearAfterRelease = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        document.removeEventListener("pointerup", clearAfterRelease, true);
        document.removeEventListener("pointercancel", clearAfterRelease, true);
        const timer = window.setTimeout(() => {
          draggedClickSuppressRef.current = false;
          suppressResetRef.current = null;
        }, 0);
        suppressResetRef.current = () => window.clearTimeout(timer);
      };
      document.addEventListener("pointerup", clearAfterRelease, true);
      document.addEventListener("pointercancel", clearAfterRelease, true);
      suppressResetRef.current = () => {
        document.removeEventListener("pointerup", clearAfterRelease, true);
        document.removeEventListener("pointercancel", clearAfterRelease, true);
      };
    };

    const stop = (commit: boolean, stillPressed = false) => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
      if (started) armSuppressClear(stillPressed);
      const last = dragRef.current;
      if (!started || !last) return;
      if (!commit) {
        showDrag({ ...last, target: home });
      } else if (!sameTarget(home, last.target)) {
        commitDrop(item, last.target);
      }
      settle(item.id);
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      stop(true, false);
    };
    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      stop(false, false);
    };
    const onEscape = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      stop(false, true);
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onEscape, true);
    cleanupListenersRef.current = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onEscape, true);
    };
  };

  /** True from the lift until just after the release, so the release's click does not select. */
  const isClickSuppressed = () => draggedClickSuppressRef.current;

  return {
    drag,
    listRef,
    pinnedBoxRef,
    recentBoxRef,
    liftedRef,
    handleRowPointerDown,
    isClickSuppressed,
  };
}
