import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  archivableRecent,
  selectSidebarSections,
  type SidebarItem,
  type SidebarListAction,
  type SidebarListState,
} from "@/v2/behaviors/sidebar-list";
import { SidebarFilter } from "@/v2/primitives/sidebar/fields";
import { useLiftDrag, type Shelf } from "@/v2/primitives/sidebar/lift-drag";
import { SessionRowMenu } from "@/v2/primitives/sidebar/SessionRowMenu";
import { LiftedRow, SidebarRow } from "@/v2/primitives/sidebar/SidebarRow";
import { tooltip } from "@/v2/primitives/Tooltip";
import { sidebarRecentHead } from "@/v2/theme/markers.stylex";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

export interface SidebarMutationCallbacks {
  onPinChange?(item: SidebarItem, pinned: boolean, at?: number): void;
  onUnreadChange?(item: SidebarItem, unread: boolean): void;
  onRename?(item: SidebarItem, title: string): void;
  onArchive?(item: SidebarItem): void;
  onArchiveAll?(items: readonly SidebarItem[]): void;
  onDelete?(item: SidebarItem): void;
}

interface SidebarListProps extends SidebarMutationCallbacks {
  state: SidebarListState;
  drafted?: ReadonlySet<string>;
  dispatch: (action: SidebarListAction) => void;
  onSelect?: (item: SidebarItem) => void;
  /** When the list replaces the thread, browse with arrows and open with Enter. */
  activateOnArrows?: boolean;
}

interface OpenMenuState {
  readonly itemId: string;
  readonly x: number;
  readonly y: number;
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
  drafted,
  dispatch,
  onSelect,
  activateOnArrows = true,
  onPinChange,
  onUnreadChange,
  onRename,
  onArchive,
  onArchiveAll,
  onDelete,
}: SidebarListProps) {
  const sections = useMemo(() => selectSidebarSections(state), [state]);
  const duplicates = useMemo(() => {
    const titles = new Set<string>();
    const repeated = new Set<string>();
    for (const item of state.items) {
      if (item.archived) continue;
      if (titles.has(item.title)) repeated.add(item.title);
      titles.add(item.title);
    }
    return repeated;
  }, [state.items]);
  const archivable = useMemo(() => archivableRecent(sections.flat), [sections.flat]);
  const [filterOpen, setFilterOpen] = useState(Boolean(state.filter));
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const {
    drag,
    listRef,
    pinnedBoxRef,
    recentBoxRef,
    liftedRef,
    handleRowPointerDown,
    isClickSuppressed,
  } = useLiftDrag({
    sections,
    items: state.items,
    dispatch,
    onPinChange,
    onLift: () => setOpenMenu(null),
  });

  const draggingItem = drag ? state.items.find((i) => i.id === drag.id) : undefined;
  const menuItem = openMenu ? state.items.find((i) => i.id === openMenu.itemId) : undefined;

  const commitRename = (item: SidebarItem) => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== item.title) {
      dispatch({ type: "rename", id: item.id, title: trimmed });
      onRename?.(item, trimmed);
    }
    setRenamingId(null);
    if (document.activeElement instanceof HTMLInputElement) returnFromRename(item.id);
  };

  const returnFromRename = (id: string) => {
    // Focusing the row before the input unmounts would commit a cancelled rename on blur.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) focusRow(id);
    });
  };
  const focusRow = (id: string | null) => {
    const row = id && rowRefs.current[id];
    (row || listRef.current)?.focus({ preventScroll: true });
  };
  const closeFilter = () => {
    dispatch({ type: "set-filter", query: "" });
    setFilterOpen(false);
    focusRow(state.selectedId);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      composing(event.nativeEvent) ||
      openMenu ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-sidebar-row]")?.dataset.sidebarRow;
    const current = row || state.selectedId;
    const order = sections.visibleOrder;
    const filtering = target instanceof HTMLInputElement;
    const key = event.key;
    if (key === "Escape" && filterOpen) {
      event.preventDefault();
      closeFilter();
      return;
    }
    if (filtering) {
      if (key === "Enter" && order[0]) {
        event.preventDefault();
        const first = state.items.find((item) => item.id === order[0]);
        if (first) {
          closeFilter();
          focusRow(first.id);
          dispatch({ type: "select", id: first.id });
          onSelect?.(first);
        }
        return;
      }
      // Home, End and printable keys belong to the text field.
      if (key !== "ArrowDown" && key !== "ArrowUp") return;
    }
    if (current && (key === "ContextMenu" || (event.shiftKey && key === "F10"))) {
      const rect = rowRefs.current[current]?.getBoundingClientRect();
      if (!rect) return;
      event.preventDefault();
      setOpenMenu({ itemId: current, x: rect.right - 180, y: rect.bottom + 4 });
      return;
    }
    if (event.shiftKey) return;
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") {
      event.preventDefault();
      const cur = !filtering && current ? order.indexOf(current) : -1;
      const last = order.length - 1;
      const nextIndex =
        key === "Home"
          ? 0
          : key === "End"
            ? last
            : key === "ArrowDown"
              ? Math.min(last, cur + 1)
              : cur < 0
                ? last
                : Math.max(0, cur - 1);
      const nextId = order[nextIndex];
      if (!nextId) return;
      rowRefs.current[nextId]?.focus();
      if (!activateOnArrows) return;
      dispatch({ type: "select", id: nextId });
      const nextItem = state.items.find((i) => i.id === nextId);
      if (nextItem) onSelect?.(nextItem);
    } else if (key === "p" && current && !event.repeat) {
      const targetItem = state.items.find((i) => i.id === current);
      if (targetItem) {
        event.preventDefault();
        dispatch({ type: "toggle-pin", id: targetItem.id });
        onPinChange?.(targetItem, !targetItem.pinned);
      }
    } else if (key === "/") {
      event.preventDefault();
      if (filterOpen) listRef.current?.querySelector("input")?.focus();
      else setFilterOpen(true);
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
    const isEditing = renamingId === item.id;
    const detail = duplicates.has(item.title) ? item.branch || item.repoName : undefined;
    const unsent = drafted?.has(item.id) && state.selectedId !== item.id;
    return (
      <SidebarRow
        key={item.id}
        item={item}
        detail={unsent ? (detail ? `${detail} · Draft` : "Draft") : detail}
        slot={drag?.id === item.id}
        selected={state.selectedId === item.id}
        editing={isEditing}
        menuOpen={openMenu?.itemId === item.id}
        rowRef={(node) => {
          rowRefs.current[item.id] = node;
        }}
        renameDraft={renameDraft}
        onRenameDraftChange={setRenameDraft}
        onRenameCommit={() => commitRename(item)}
        onRenameCancel={() => {
          setRenamingId(null);
          returnFromRename(item.id);
        }}
        onPointerDown={(event) => {
          if (isEditing) return;
          handleRowPointerDown(item, event);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          setOpenMenu({ itemId: item.id, x: event.clientX, y: event.clientY });
        }}
        onClick={() => {
          if (isClickSuppressed() || isEditing) return;
          dispatch({ type: "select", id: item.id });
          onSelect?.(item);
        }}
        onActivate={() => {
          dispatch({ type: "select", id: item.id });
          onSelect?.(item);
        }}
        onMenuButton={(event) => openMenuAtButton(item, event)}
      />
    );
  };

  const hasPinnedShelf = pinnedShown.length > 0 || drag !== null;

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Threads"
      data-slot="thread-list"
      tabIndex={state.selectedId ? -1 : 0}
      onKeyDown={handleKeyDown}
      {...stylex.props(styles.list, drag && styles.listDragging)}
    >
      {filterOpen && (
        <SidebarFilter
          value={state.filter}
          onChange={(query) => dispatch({ type: "set-filter", query })}
          onClose={closeFilter}
        />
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
        <div
          data-glide=""
          {...stylex.props(styles.sectionHead, styles.sectionLabel, sidebarRecentHead)}
        >
          <span aria-hidden="true">Recent</span>
          {archivable.length > 0 && drag === null && (
            <button
              type="button"
              data-slot="archive-all-btn"
              {...tooltip("Sessions at work and those that need you stay.")}
              onClick={() => {
                dispatch({ type: "archive-many", ids: archivable.map((item) => item.id) });
                onArchiveAll?.(archivable);
              }}
              {...stylex.props(styles.headAction)}
            >
              Archive all
            </button>
          )}
        </div>
        <div {...stylex.props(styles.shelf)}>{recentShown.map(renderRow)}</div>
      </div>

      {/* Lifted floating card tracking the pointer 1:1 */}
      {drag && draggingItem && (
        <LiftedRow ref={liftedRef} item={draggingItem} left={drag.left} width={drag.width} />
      )}

      {/* 1:1 SessionMenu popover */}
      {openMenu && menuItem && (
        <SessionRowMenu
          key={menuItem.id}
          item={menuItem}
          x={openMenu.x}
          y={openMenu.y}
          onClose={() => {
            setOpenMenu(null);
            focusRow(menuItem.id);
          }}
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
  list: {
    display: "flex",
    flexDirection: "column",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -2,
  },
  // The lifted row changes the list's height; the scroller must not follow it.
  listDragging: { overflowAnchor: "none" },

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
  sectionHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headAction: {
    paddingBlock: 0,
    paddingInline: 4,
    marginInlineEnd: -4,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: "transparent",
    color: { default: tokens.faint, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 11.5,
    fontWeight: 450,
    cursor: "pointer",
    opacity: {
      default: 0,
      ":focus-visible": 1,
      "@media (hover: none)": 1,
      [stylex.when.ancestor(":hover", sidebarRecentHead)]: 1,
    },
    transitionProperty: "opacity, color",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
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
});
