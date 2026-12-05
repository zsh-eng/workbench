import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  selectSidebarSections,
  type SidebarItem,
  type SidebarListAction,
  type SidebarListState,
} from "../behaviors/sidebar-list";
import { V2Icon } from "../theme/icons";

interface SidebarListProps {
  state: SidebarListState;
  dispatch: (action: SidebarListAction) => void;
  onSelect?: (item: SidebarItem) => void;
}

type Shelf = "pinned" | "unpinned";

interface DropTarget {
  readonly shelf: Shelf;
  readonly at: number;
}

interface LiftDrag {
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

/** At most one discreet 7px dot per row, matching SessionSidebar.tsx. */
function StatusIndicator({ item }: { item: SidebarItem }) {
  if (item.activity === "working") {
    return (
      <span
        className="v2-pulse"
        title="Agent working"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: "var(--v2-accent)",
          flexShrink: 0,
        }}
      />
    );
  }
  if (item.activity === "needs-input") {
    return (
      <span
        title="Waiting for your reply"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: "var(--v2-accent)",
          boxShadow: "0 0 0 2.5px var(--v2-accent-soft)",
          flexShrink: 0,
        }}
      />
    );
  }
  if (item.unread) {
    return (
      <span
        title="Unread updates"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: "var(--v2-accent)",
          flexShrink: 0,
        }}
      />
    );
  }
  return null;
}

/**
 * 1:1 original Med SidebarList:
 * - Flat Pinned + Recent sections (no folder/project grouping, no grip dots).
 * - Pointer lift-up drag-and-drop: grabbed row lifts into a floating card under
 *   the pointer while an empty landing slot opens in the list and neighboring rows
 *   FLIP-glide smoothly out of the way, then settles into place on release.
 */
export function SidebarList({ state, dispatch, onSelect }: SidebarListProps) {
  const sections = useMemo(() => selectSidebarSections(state), [state]);
  const [filterOpen, setFilterOpen] = useState(Boolean(state.filter));
  const [drag, setDrag] = useState<LiftDrag | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const pinnedBoxRef = useRef<HTMLDivElement>(null);
  const recentBoxRef = useRef<HTMLDivElement>(null);
  const liftedRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const dragRef = useRef<LiftDrag | null>(null);
  const draggedClickSuppressRef = useRef(false);
  const settlingRef = useRef<(() => void) | null>(null);
  const activeAnimRef = useRef<Animation | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const suppressResetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (filterOpen) filterRef.current?.focus();
  }, [filterOpen]);

  // Unmount teardown: cancel animations and remove document listeners WITHOUT flushSync/setState.
  useEffect(() => {
    return () => {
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
    };
  }, []);

  const draggingItem = drag ? state.items.find((i) => i.id === drag.id) : undefined;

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

  const commitDrop = (id: string, target: DropTarget) => {
    const shelfList = (target.shelf === "pinned" ? sections.pinned : sections.flat).filter(
      (i) => i.id !== id,
    );
    const overItem =
      target.at < shelfList.length ? shelfList[target.at] : shelfList[shelfList.length - 1];
    const placement = target.at < shelfList.length ? "before" : "after";
    dispatch({
      type: "reorder",
      draggedId: id,
      overId: overItem?.id ?? null,
      placement,
      targetSection: target.shelf,
    });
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
    // Ensure any previous drag session or settle animation is cleanly torn down first.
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
        // Mount lifted card and empty landing slot at home first without immediately
        // snapping into a newly-mounted empty Pinned shelf on the same frame.
        showDrag({ id: item.id, left: rect.left, width: rect.width, target: home });
        updateLiftedPosition();
        moved.preventDefault();
        return;
      }
      moved.preventDefault();
      updateLiftedPosition();
      // Gently auto-scroll the nearest scrollable parent when near its top/bottom edges.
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
      // Escape cancelled while pointer is still held: keep suppression until pointer releases.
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
        commitDrop(item.id, last.target);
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

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      if (event.key === "Escape") {
        dispatch({ type: "set-filter", query: "" });
        setFilterOpen(false);
        listRef.current?.focus();
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const order = sections.visibleOrder;
      if (order.length > 0) {
        const cur = state.selectedId ? order.indexOf(state.selectedId) : -1;
        const nextIndex =
          cur < 0
            ? delta > 0
              ? 0
              : order.length - 1
            : Math.max(0, Math.min(order.length - 1, cur + delta));
        const nextId = order[nextIndex];
        if (nextId) {
          dispatch({ type: "select", id: nextId });
          rowRefs.current[nextId]?.focus();
          const nextItem = state.items.find((i) => i.id === nextId);
          if (nextItem) onSelect?.(nextItem);
        }
      }
    } else if (event.key === "p" && state.selectedId && !event.metaKey && !event.ctrlKey) {
      dispatch({ type: "toggle-pin", id: state.selectedId });
    } else if (event.key === "/" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setFilterOpen(true);
    }
  };

  // Preview lists while lifting: dragged item occupies its landing slot in the target shelf.
  const previewShelf = (list: readonly SidebarItem[], shelf: Shelf): readonly SidebarItem[] => {
    if (!drag || !draggingItem) return list;
    const others = list.filter((i) => i.id !== drag.id);
    if (drag.target.shelf !== shelf) return others;
    const clamped = Math.max(0, Math.min(drag.target.at, others.length));
    return [...others.slice(0, clamped), draggingItem, ...others.slice(clamped)];
  };

  const pinnedShown = previewShelf(sections.pinned, "pinned");
  const recentShown = previewShelf(sections.flat, "unpinned");

  const renderRow = (item: SidebarItem) => {
    const isSelected = state.selectedId === item.id;
    const isSlot = drag?.id === item.id;

    if (isSlot) {
      return (
        <div
          key={item.id}
          data-sidebar-row={item.id}
          data-slot="sidebar-slot"
          className="v2-sidebar-slot"
        />
      );
    }

    return (
      <div
        key={item.id}
        ref={(node) => {
          rowRefs.current[item.id] = node;
        }}
        role="option"
        tabIndex={isSelected ? 0 : -1}
        aria-selected={isSelected}
        data-sidebar-row={item.id}
        data-slot="sidebar-row"
        data-selected={isSelected ? "true" : "false"}
        data-pinned={item.pinned ? "true" : "false"}
        className="v2-sidebar-row"
        onPointerDown={(event) => handleRowPointerDown(item, event)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            dispatch({ type: "select", id: item.id });
            onSelect?.(item);
          }
        }}
        onClick={() => {
          if (draggedClickSuppressRef.current) return;
          dispatch({ type: "select", id: item.id });
          onSelect?.(item);
        }}
      >
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontWeight: item.unread ? 540 : 420,
            color: "var(--v2-text)",
          }}
        >
          {item.title}
        </span>

        <span className="v2-row-meta">
          <StatusIndicator item={item} />
        </span>

        <div className="v2-row-actions">
          <button
            type="button"
            tabIndex={-1}
            className="v2-icon-btn v2-pin-btn"
            aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            title={item.pinned ? "Unpin" : "Pin"}
            style={{
              width: 24,
              height: 24,
              background: "var(--v2-hover)",
              color: item.pinned ? "var(--v2-text)" : "var(--v2-muted)",
            }}
            onClick={(event) => {
              event.stopPropagation();
              dispatch({ type: "toggle-pin", id: item.id });
            }}
          >
            <V2Icon name="pin" size={13} />
          </button>
        </div>
      </div>
    );
  };

  const sectionLabelStyle = {
    padding: "14px 10px 4px",
    fontSize: 12,
    fontWeight: 500,
    color: "var(--v2-muted)",
  } as const;

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Threads"
      tabIndex={state.selectedId ? -1 : 0}
      onKeyDown={handleKeyDown}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 2,
        outline: "none",
        overflowAnchor: drag ? "none" : undefined,
      }}
    >
      {filterOpen && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 6px 6px 10px",
          }}
        >
          <V2Icon name="search" size={13} style={{ color: "var(--v2-faint)" }} />
          <input
            ref={filterRef}
            type="text"
            value={state.filter}
            onChange={(event) => dispatch({ type: "set-filter", query: event.target.value })}
            placeholder="Filter…"
            aria-label="Filter threads"
            style={{
              flex: 1,
              minWidth: 0,
              border: 0,
              background: "transparent",
              color: "var(--v2-text)",
              fontFamily: "var(--v2-font-ui)",
              fontSize: 12.5,
              outline: "none",
            }}
          />
          <button
            type="button"
            className="v2-icon-btn"
            aria-label="Close filter"
            style={{ width: 22, height: 22 }}
            onClick={() => {
              dispatch({ type: "set-filter", query: "" });
              setFilterOpen(false);
              listRef.current?.focus();
            }}
          >
            <V2Icon name="x" size={12} />
          </button>
        </div>
      )}

      {/* Pinned shelf */}
      {(pinnedShown.length > 0 || drag !== null) && (
        <div ref={pinnedBoxRef}>
          <div data-glide="" style={{ ...sectionLabelStyle, paddingTop: 4 }}>
            Pinned
          </div>
          {pinnedShown.length === 0 ? (
            <div
              data-glide=""
              style={{
                height: 32,
                padding: "0 10px",
                borderRadius: 8,
                boxShadow: "inset 0 0 0 1px var(--v2-line)",
                display: "flex",
                alignItems: "center",
                fontSize: 12.5,
                color: "var(--v2-faint)",
              }}
            >
              Drop to pin
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {pinnedShown.map(renderRow)}
            </div>
          )}
        </div>
      )}

      {/* Recent shelf */}
      <div ref={recentBoxRef}>
        <div
          data-glide=""
          style={{
            ...sectionLabelStyle,
            paddingTop: pinnedShown.length > 0 || drag !== null ? 14 : 4,
          }}
        >
          Recent
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {recentShown.map(renderRow)}
        </div>
      </div>

      {/* Lifted floating card tracking the pointer 1:1 */}
      {drag && draggingItem && (
        <div
          ref={liftedRef}
          data-slot="sidebar-lifted"
          className="v2-sidebar-lifted"
          style={{ left: drag.left, width: drag.width }}
        >
          <span
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              fontWeight: draggingItem.unread ? 540 : 420,
            }}
          >
            {draggingItem.title}
          </span>
          <StatusIndicator item={draggingItem} />
        </div>
      )}
    </div>
  );
}
