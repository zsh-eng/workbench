import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import {
  selectSidebarSections,
  type DropPlacement,
  type SidebarItem,
  type SidebarListAction,
  type SidebarListState,
} from "../behaviors/sidebar-list";
import { V2Icon } from "../theme/icons";

interface SidebarListProps {
  state: SidebarListState;
  dispatch: (action: SidebarListAction) => void;
  onSelect?: (item: SidebarItem) => void;
  compact?: boolean;
  /** Optional quiet title for the list header (e.g. "Sessions"). */
  heading?: string;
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

export function SidebarList({
  state,
  dispatch,
  onSelect,
  compact = false,
  heading = "Threads",
}: SidebarListProps) {
  const sections = useMemo(() => selectSidebarSections(state), [state]);
  const [filterOpen, setFilterOpen] = useState(Boolean(state.filter));
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (filterOpen) filterRef.current?.focus();
  }, [filterOpen]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      if (event.key === "Escape") {
        dispatch({ type: "set-filter", query: "" });
        setFilterOpen(false);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      dispatch({ type: "move-selection", delta: 1 });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      dispatch({ type: "move-selection", delta: -1 });
    } else if (event.key === "p" && state.selectedId && !event.metaKey && !event.ctrlKey) {
      dispatch({ type: "toggle-pin", id: state.selectedId });
    } else if (event.key === "/" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setFilterOpen(true);
    }
  };

  const renderRow = (item: SidebarItem, targetSection: "pinned" | "unpinned") => {
    const isSelected = state.selectedId === item.id;
    const isDragging = state.drag?.draggedId === item.id;
    const dropPlacement =
      state.drag && state.drag.overId === item.id && state.drag.draggedId !== item.id
        ? state.drag.placement
        : undefined;

    const onDragStart = (event: DragEvent<HTMLDivElement>) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", item.id);
      dispatch({ type: "drag-start", id: item.id });
    };

    const onDragOver = (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      const placement: DropPlacement =
        event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      dispatch({ type: "drag-over", overId: item.id, placement, targetSection });
    };

    const onDrop = (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      dispatch({ type: "drag-end", commit: true });
    };

    return (
      <div
        key={item.id}
        role="option"
        tabIndex={0}
        aria-selected={isSelected}
        draggable
        data-slot="sidebar-row"
        data-selected={isSelected ? "true" : "false"}
        data-pinned={item.pinned ? "true" : "false"}
        data-dragging={isDragging ? "true" : "false"}
        data-drop={dropPlacement}
        className="v2-sidebar-row"
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={() => dispatch({ type: "drag-end", commit: false })}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            dispatch({ type: "select", id: item.id });
            onSelect?.(item);
          }
        }}
        onClick={() => {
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
            color: isSelected ? "var(--v2-text)" : "var(--v2-text)",
          }}
        >
          {item.title}
        </span>

        {/* Discreet right-hand status: yields smoothly to hover actions */}
        <span className="v2-row-meta">
          {!compact && item.diffStat && item.activity === "idle" && !item.unread && (
            <span
              className="v2-mono"
              style={{ fontSize: 11, color: "var(--v2-faint)", whiteSpace: "nowrap" }}
            >
              +{item.diffStat.added}
            </span>
          )}
          <StatusIndicator item={item} />
        </span>

        {/* Hover/focus-revealed pin button taking the dot's place */}
        <div className="v2-row-actions">
          <button
            type="button"
            className="v2-icon-btn v2-pin-btn"
            aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            title={item.pinned ? "Unpin (P)" : "Pin (P)"}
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
    padding: "12px 10px 4px",
    fontSize: 12,
    fontWeight: 500,
    color: "var(--v2-muted)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  } as const;

  return (
    <div
      role="listbox"
      aria-label={heading}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 2,
        outline: "none",
      }}
    >
      {/* Discreet top bar: quiet title + filter & group icons */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          padding: "2px 4px 4px 10px",
          minHeight: 28,
        }}
      >
        {filterOpen ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <V2Icon name="search" size={13} style={{ color: "var(--v2-faint)" }} />
            <input
              ref={filterRef}
              type="text"
              value={state.filter}
              onChange={(event) => dispatch({ type: "set-filter", query: event.target.value })}
              placeholder="Filter threads…"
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
              }}
            >
              <V2Icon name="x" size={12} />
            </button>
          </div>
        ) : (
          <>
            <span style={{ fontSize: 12.5, fontWeight: 550, color: "var(--v2-muted)" }}>
              {heading}
            </span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
              <button
                type="button"
                className="v2-icon-btn"
                title="Filter threads (/)"
                aria-label="Filter threads"
                style={{ width: 24, height: 24 }}
                onClick={() => setFilterOpen(true)}
              >
                <V2Icon name="search" size={13} />
              </button>
              <button
                type="button"
                className="v2-icon-btn"
                data-active={state.groupByRepo ? "true" : "false"}
                title={state.groupByRepo ? "Grouped by repository" : "Flat list"}
                aria-label="Toggle group by repository"
                style={{ width: 24, height: 24 }}
                onClick={() => dispatch({ type: "set-group-by-repo", enabled: !state.groupByRepo })}
              >
                <V2Icon name="folder" size={13} />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Pinned section (drops into Pinned) */}
      {(sections.pinned.length > 0 || state.drag) && (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (sections.pinned.length === 0) {
              dispatch({
                type: "drag-over",
                overId: null,
                placement: "after",
                targetSection: "pinned",
              });
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            dispatch({ type: "drag-end", commit: true });
          }}
        >
          <div style={{ ...sectionLabelStyle, paddingTop: 6 }}>
            <span>Pinned</span>
          </div>
          {sections.pinned.length === 0 ? (
            <div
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
              Drop here to pin
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {sections.pinned.map((item) => renderRow(item, "pinned"))}
            </div>
          )}
        </div>
      )}

      {/* Unpinned rows (grouped by repo or flat Recent) */}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (sections.flat.length === 0) {
            dispatch({
              type: "drag-over",
              overId: null,
              placement: "after",
              targetSection: "unpinned",
            });
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          dispatch({ type: "drag-end", commit: true });
        }}
      >
        {state.groupByRepo ? (
          sections.groups.map((group) => (
            <div key={group.repoId}>
              <div style={sectionLabelStyle}>
                <span>{group.repoName}</span>
                <span className="v2-num" style={{ fontSize: 11.5, color: "var(--v2-faint)" }}>
                  {group.items.length}
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {group.items.map((item) => renderRow(item, "unpinned"))}
              </div>
            </div>
          ))
        ) : (
          <div>
            <div style={sectionLabelStyle}>
              <span>Recent</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {sections.flat.map((item) => renderRow(item, "unpinned"))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
