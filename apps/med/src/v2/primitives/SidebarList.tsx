import * as stylex from "@stylexjs/stylex";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  selectSidebarSections,
  type SidebarItem,
  type SidebarListAction,
  type SidebarListState,
} from "@/v2/behaviors/sidebar-list";
import { focusAndSelectOnMount, focusOnMount } from "@/v2/effects/focus";
import { useDocumentEvent } from "@/v2/effects/use-event";
import { useLatest } from "@/v2/effects/use-latest";
import { useUnmount } from "@/v2/effects/use-unmount";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { motion, text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

export interface SidebarMutationCallbacks {
  onPinChange?(item: SidebarItem, pinned: boolean, at?: number): void;
  onUnreadChange?(item: SidebarItem, unread: boolean): void;
  onRename?(item: SidebarItem, title: string): void;
  onArchive?(item: SidebarItem): void;
  onDelete?(item: SidebarItem): void;
}

interface SidebarListProps extends SidebarMutationCallbacks {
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

interface OpenMenuState {
  readonly itemId: string;
  readonly x: number;
  readonly y: number;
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
    return <span title="Agent working" {...stylex.props(styles.status, motion.pulse)} />;
  }
  if (item.activity === "needs-input") {
    return (
      <span
        title="Waiting for your reply"
        {...stylex.props(styles.status, styles.statusNeedsInput)}
      />
    );
  }
  if (item.unread) {
    return <span title="Unread updates" {...stylex.props(styles.status)} />;
  }
  return null;
}

/**
 * 1:1 original Med SessionMenu: narrow floating menu with single-key shortcuts
 * (`P` Pin, `U` Unread, `R` Rename, `A` Archive, `D` Delete).
 */
function SessionRowMenu({
  item,
  x,
  y,
  onClose,
  onPin,
  onUnread,
  onStartRename,
  onArchive,
  onDelete,
}: {
  item: SidebarItem;
  x: number;
  y: number;
  onClose: () => void;
  onPin: () => void;
  onUnread: () => void;
  onStartRename: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const entries = [
    {
      key: "P",
      label: item.pinned ? "Unpin" : "Pin",
      run: () => onPin(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "U",
      label: item.unread ? "Mark as read" : "Mark as unread",
      run: () => onUnread(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "R",
      label: "Rename",
      run: () => onStartRename(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "A",
      label: "Archive",
      run: () => onArchive(),
      danger: false,
      rule: true,
      closeOnRun: true,
    },
    {
      key: "D",
      label: confirmDelete ? "Confirm delete" : "Delete",
      run: () => {
        if (!confirmDelete) {
          setConfirmDelete(true);
          return;
        }
        onDelete();
      },
      danger: true,
      rule: false,
      closeOnRun: confirmDelete,
    },
  ];

  // A press outside the menu closes it.
  useDocumentEvent(
    "pointerdown",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-slot="session-menu"]')) return;
      // Let clicking the same row's `...` trigger toggle the menu closed instead of double-cycling.
      if (target?.closest(`[data-menu-trigger="${CSS.escape(item.id)}"]`)) return;
      onClose();
    },
    { capture: true },
  );
  // Escape closes the menu; an entry's letter runs it.
  useDocumentEvent(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const hit = entries.find((entry) => entry.key === event.key.toUpperCase());
      if (hit) {
        event.preventDefault();
        event.stopPropagation();
        hit.run();
        if (hit.closeOnRun) onClose();
      }
    },
    { capture: true },
  );

  const left = typeof window !== "undefined" ? Math.min(x, window.innerWidth - 196) : x;
  const top = typeof window !== "undefined" ? Math.min(y, window.innerHeight - 180) : y;

  return (
    <div
      ref={focusOnMount}
      role="menu"
      tabIndex={-1}
      data-slot="session-menu"
      aria-label={`${item.title} actions`}
      {...stylex.props(styles.menu, styles.menuAt(Math.max(8, left), Math.max(8, top)))}
    >
      {entries.map((entry) => (
        <div key={entry.label}>
          {entry.rule && <div role="separator" {...stylex.props(styles.menuRule)} />}
          <Button
            variant="ghost"
            role="menuitem"
            onClick={() => {
              entry.run();
              if (entry.closeOnRun) onClose();
            }}
            xstyle={[styles.menuItem, entry.danger && styles.menuItemDanger]}
          >
            <span>{entry.label}</span>
            <kbd {...stylex.props(styles.menuKey)}>{entry.key}</kbd>
          </Button>
        </div>
      ))}
    </div>
  );
}

/**
 * 1:1 original Med SidebarList:
 * - Flat Pinned + Recent sections (no folder/project grouping, no grip dots).
 * - Pointer lift-up drag-and-drop with empty landing slot, FLIP glide, and settle.
 * - Hover/context `...` SessionMenu with single-key shortcuts (`P`, `U`, `R`, `A`, `D`)
 *   and inline row renaming.
 */
export function SidebarList({
  state,
  dispatch,
  onSelect,
  onPinChange,
  onUnreadChange,
  onRename,
  onArchive,
  onDelete,
}: SidebarListProps) {
  const sections = useMemo(() => selectSidebarSections(state), [state]);
  const [filterOpen, setFilterOpen] = useState(Boolean(state.filter));
  const [drag, setDrag] = useState<LiftDrag | null>(null);
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const listRef = useRef<HTMLDivElement>(null);
  const pinnedBoxRef = useRef<HTMLDivElement>(null);
  const recentBoxRef = useRef<HTMLDivElement>(null);
  const liftedRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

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

  const draggingItem = drag ? state.items.find((i) => i.id === drag.id) : undefined;
  const menuItem = openMenu ? state.items.find((i) => i.id === openMenu.itemId) : undefined;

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
  const itemsRef = useLatest(state.items);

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
    if (renamingId === item.id) return;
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
        setOpenMenu(null);
        showDrag({ id: item.id, left: rect.left, width: rect.width, target: home });
        updateLiftedPosition();
        moved.preventDefault();
        return;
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

  const commitRename = (item: SidebarItem) => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== item.title) {
      dispatch({ type: "rename", id: item.id, title: trimmed });
      onRename?.(item, trimmed);
    }
    setRenamingId(null);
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
      const targetItem = state.items.find((i) => i.id === state.selectedId);
      if (targetItem) {
        dispatch({ type: "toggle-pin", id: targetItem.id });
        onPinChange?.(targetItem, !targetItem.pinned);
      }
    } else if (event.key === "/" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setFilterOpen(true);
    }
  };

  const previewShelf = (list: readonly SidebarItem[], shelf: Shelf): readonly SidebarItem[] => {
    if (!drag || !draggingItem) return list;
    const others = list.filter((i) => i.id !== drag.id);
    if (drag.target.shelf !== shelf) return others;
    const clamped = Math.max(0, Math.min(drag.target.at, others.length));
    return [...others.slice(0, clamped), draggingItem, ...others.slice(clamped)];
  };

  const pinnedShown = previewShelf(sections.pinned, "pinned");
  const recentShown = previewShelf(sections.flat, "unpinned");

  const openMenuAtButton = (item: SidebarItem, event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setOpenMenu((prev) =>
      prev?.itemId === item.id
        ? null
        : { itemId: item.id, x: rect.right - 180, y: rect.bottom + 4 },
    );
  };

  const renderRow = (item: SidebarItem) => {
    const isSelected = state.selectedId === item.id;
    const isSlot = drag?.id === item.id;
    const isEditing = renamingId === item.id;
    const isMenuOpen = openMenu?.itemId === item.id;

    if (isSlot) {
      return (
        <div
          key={item.id}
          data-sidebar-row={item.id}
          data-slot="sidebar-slot"
          {...stylex.props(styles.slot)}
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
        {...stylex.props(
          styles.row,
          isSelected && styles.rowSelected,
          isEditing && styles.rowEditing,
          stylex.defaultMarker(),
        )}
        onPointerDown={(event) => handleRowPointerDown(item, event)}
        onContextMenu={(event) => {
          event.preventDefault();
          setOpenMenu({ itemId: item.id, x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            dispatch({ type: "select", id: item.id });
            onSelect?.(item);
          }
        }}
        onClick={() => {
          if (draggedClickSuppressRef.current || isEditing) return;
          dispatch({ type: "select", id: item.id });
          onSelect?.(item);
        }}
      >
        {isEditing ? (
          <input
            ref={focusAndSelectOnMount}
            type="text"
            maxLength={120}
            aria-label={`Rename ${item.title}`}
            value={renameDraft}
            onChange={(event) => setRenameDraft(event.target.value)}
            onBlur={() => commitRename(item)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") commitRename(item);
              if (event.key === "Escape") setRenamingId(null);
            }}
            {...stylex.props(styles.field, styles.renameField)}
          />
        ) : (
          <>
            <span {...stylex.props(styles.title, styles.rowTitle, text.truncate)}>
              {item.title}
            </span>

            <span {...stylex.props(styles.rowMeta, isMenuOpen && styles.rowMetaHidden)}>
              <StatusIndicator item={item} />
            </span>

            <div {...stylex.props(styles.rowActions, isMenuOpen && styles.rowActionsShown)}>
              <IconButton
                tabIndex={-1}
                data-slot="row-more-btn"
                data-menu-trigger={item.id}
                aria-label={`${item.title} actions`}
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                xstyle={styles.rowMore}
                onClick={(event) => openMenuAtButton(item, event)}
              >
                <V2Icon name="more" size={14} />
              </IconButton>
            </div>
          </>
        )}
      </div>
    );
  };

  const hasPinnedShelf = pinnedShown.length > 0 || drag !== null;

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Threads"
      tabIndex={state.selectedId ? -1 : 0}
      onKeyDown={handleKeyDown}
      {...stylex.props(styles.list, drag && styles.listDragging)}
    >
      {filterOpen && (
        <div {...stylex.props(styles.filter)}>
          <V2Icon name="search" size={13} xstyle={styles.filterIcon} />
          <input
            ref={focusOnMount}
            type="text"
            value={state.filter}
            onChange={(event) => dispatch({ type: "set-filter", query: event.target.value })}
            placeholder="Filter…"
            aria-label="Filter threads"
            {...stylex.props(styles.field, styles.filterField)}
          />
          <IconButton
            aria-label="Close filter"
            xstyle={styles.filterClose}
            onClick={() => {
              dispatch({ type: "set-filter", query: "" });
              setFilterOpen(false);
              listRef.current?.focus();
            }}
          >
            <V2Icon name="x" size={12} />
          </IconButton>
        </div>
      )}

      {/* Pinned shelf */}
      {hasPinnedShelf && (
        <div ref={pinnedBoxRef} role="group" aria-label="Pinned">
          <div data-glide="" aria-hidden="true" {...stylex.props(styles.sectionLabel)}>
            Pinned
          </div>
          {pinnedShown.length === 0 ? (
            <div data-glide="" {...stylex.props(styles.pinTarget)}>
              Drop to pin
            </div>
          ) : (
            <div {...stylex.props(styles.shelf)}>{pinnedShown.map(renderRow)}</div>
          )}
        </div>
      )}

      {/* Recent shelf */}
      <div ref={recentBoxRef} role="group" aria-label="Recent">
        <div data-glide="" aria-hidden="true" {...stylex.props(styles.sectionLabel)}>
          Recent
        </div>
        <div {...stylex.props(styles.shelf)}>{recentShown.map(renderRow)}</div>
      </div>

      {/* Lifted floating card tracking the pointer 1:1 */}
      {drag && draggingItem && (
        <div
          ref={liftedRef}
          data-slot="sidebar-lifted"
          {...stylex.props(styles.lifted, styles.liftedAt(drag.left, drag.width))}
        >
          <span {...stylex.props(styles.title, text.truncate)}>{draggingItem.title}</span>
          <StatusIndicator item={draggingItem} />
        </div>
      )}

      {/* 1:1 SessionMenu popover */}
      {openMenu && menuItem && (
        <SessionRowMenu
          key={menuItem.id}
          item={menuItem}
          x={openMenu.x}
          y={openMenu.y}
          onClose={() => setOpenMenu(null)}
          onPin={() => {
            dispatch({ type: "toggle-pin", id: menuItem.id });
            onPinChange?.(menuItem, !menuItem.pinned);
          }}
          onUnread={() => {
            dispatch({ type: "toggle-unread", id: menuItem.id });
            onUnreadChange?.(menuItem, !menuItem.unread);
          }}
          onStartRename={() => {
            setRenameDraft(menuItem.title);
            setRenamingId(menuItem.id);
          }}
          onArchive={() => {
            dispatch({ type: "archive", id: menuItem.id });
            onArchive?.(menuItem);
          }}
          onDelete={() => {
            dispatch({ type: "delete", id: menuItem.id });
            onDelete?.(menuItem);
          }}
        />
      )}
    </div>
  );
}

const styles = stylex.create({
  list: { display: "flex", flexDirection: "column", outline: "none" },
  // The lifted row changes the list's height; the scroller must not follow it.
  listDragging: { overflowAnchor: "none" },

  filter: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingTop: 4,
    paddingRight: 6,
    paddingBottom: 6,
    paddingLeft: 10,
  },
  filterIcon: { color: tokens.faint },
  // A text field with no frame: the filter, and a row's title while it is renamed.
  field: {
    flex: "1",
    minWidth: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    outline: "none",
  },
  filterField: { fontSize: 12.5 },
  renameField: { fontSize: 13 },
  filterClose: { width: 22, height: 22 },

  // A section's name, inset as far as a row's title. Its shelf is a flex
  // item of the list, so the margins stay inside the shelf.
  sectionLabel: {
    marginTop: 18,
    marginBottom: 4,
    marginInline: 10,
    fontSize: 12.5,
    fontWeight: 500,
    color: tokens.muted,
  },
  // The rows touch: a row is 32px high and the next one starts 32px down.
  shelf: { display: "flex", flexDirection: "column" },
  // Stands for the Pinned shelf while a row is dragged and nothing is pinned.
  pinTarget: {
    height: 32,
    paddingBlock: 0,
    paddingInline: 10,
    borderRadius: radius.row,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    display: "flex",
    alignItems: "center",
    fontSize: 12.5,
    color: tokens.faint,
  },

  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 10,
    height: 32,
    paddingBlock: 1,
    paddingInline: 10,
    borderRadius: radius.row,
    cursor: "default",
    userSelect: "none",
    color: tokens.text,
    fontSize: 13,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    transitionProperty: "background-color",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  rowSelected: { backgroundColor: tokens.fillStrong },
  rowEditing: {
    backgroundColor: tokens.menu,
    boxShadow: `inset 0 0 0 1px ${tokens.lineStrong}`,
  },
  // Every title has one weight: a row shows that it is unread by its dot only.
  title: { flex: "1", minWidth: 0, fontWeight: 400 },
  rowTitle: { color: tokens.text },
  // The status gives its place to the row's actions while the row is hovered
  // or holds focus, and while the row's menu is open.
  rowMeta: {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    flexShrink: 0,
    opacity: {
      default: 1,
      [stylex.when.ancestor(":hover")]: 0,
      [stylex.when.ancestor(":focus-within")]: 0,
    },
    transitionProperty: "opacity",
    transitionDuration: "110ms",
    transitionTimingFunction: ease.out,
  },
  rowMetaHidden: { opacity: 0 },
  rowActions: {
    position: "absolute",
    right: 4,
    top: "50%",
    transform: "translateY(-50%)",
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      [stylex.when.ancestor(":focus-within")]: 1,
    },
    pointerEvents: {
      default: "none",
      [stylex.when.ancestor(":hover")]: "auto",
      [stylex.when.ancestor(":focus-within")]: "auto",
    },
    transitionProperty: "opacity",
    transitionDuration: "110ms",
    transitionTimingFunction: ease.out,
  },
  rowActionsShown: { opacity: 1, pointerEvents: "auto" },
  rowMore: {
    width: 24,
    height: 24,
    backgroundColor: tokens.hover,
    color: tokens.muted,
  },
  // Its right edge is 13px from the row's.
  status: {
    width: 7,
    height: 7,
    marginRight: 3,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
    flexShrink: 0,
  },
  statusNeedsInput: { boxShadow: `0 0 0 2.5px ${tokens.accentSoft}` },

  // The place a dragged row will land in.
  slot: {
    height: 32,
    borderRadius: radius.row,
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  // The dragged row, under the pointer. Its transform is set as the pointer moves.
  lifted: {
    position: "fixed",
    top: 0,
    zIndex: 70,
    display: "flex",
    alignItems: "center",
    gap: 10,
    height: 32,
    paddingBlock: 1,
    paddingInline: 10,
    borderRadius: radius.row,
    backgroundColor: tokens.menu,
    boxShadow: `0 0 0 1px ${tokens.lineStrong}, 0 10px 24px -8px rgb(0 0 0 / 0.32)`,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    pointerEvents: "none",
    willChange: "transform",
  },
  liftedAt: (left: number, width: number) => ({ left, width }),

  menu: {
    position: "fixed",
    zIndex: 80,
    minWidth: 180,
    padding: 4,
    borderRadius: 12,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    outline: "none",
  },
  menuAt: (left: number, top: number) => ({ left, top }),
  menuRule: { height: 1, marginBlock: 4, marginInline: 6, backgroundColor: tokens.line },
  menuItem: {
    width: "100%",
    height: 28,
    paddingInline: 8,
    borderRadius: 8,
    justifyContent: "space-between",
    fontSize: 12.5,
    color: tokens.text,
  },
  menuItemDanger: { color: tokens.red },
  menuKey: { fontFamily: font.ui, fontSize: 11.5, color: tokens.faint },
});
