import { useMemo, type DragEvent, type KeyboardEvent } from "react";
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
}

function ActivityDot({ item }: { item: SidebarItem }) {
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
          background: "var(--v2-warning)",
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
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: "var(--v2-accent)",
          flexShrink: 0,
        }}
      />
    );
  }
  return <span style={{ width: 6, flexShrink: 0 }} />;
}

export function SidebarList({ state, dispatch, onSelect, compact = false }: SidebarListProps) {
  const sections = useMemo(() => selectSidebarSections(state), [state]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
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
          style={{ color: "var(--v2-faint)", display: "inline-flex", cursor: "grab" }}
          aria-hidden="true"
        >
          <V2Icon name="grip" size={12} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              fontWeight: item.unread || isSelected ? 550 : 450,
            }}
          >
            {item.title}
          </div>
          {!compact && (item.branch || item.diffStat) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginTop: 1,
                fontSize: 11,
                color: "var(--v2-faint)",
              }}
            >
              {item.branch && (
                <span
                  className="v2-mono"
                  style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {item.branch}
                </span>
              )}
              {item.diffStat && (
                <span className="v2-mono" style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
                  <span style={{ color: "var(--v2-green)" }}>+{item.diffStat.added}</span>
                  <span style={{ color: "var(--v2-red)" }}>−{item.diffStat.removed}</span>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="v2-row-actions">
          <button
            type="button"
            className="v2-icon-btn v2-pin-btn"
            aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            title={item.pinned ? "Unpin" : "Pin"}
            style={{
              width: 20,
              height: 20,
              color: item.pinned ? "var(--v2-accent)" : "var(--v2-faint)",
            }}
            onClick={(event) => {
              event.stopPropagation();
              dispatch({ type: "toggle-pin", id: item.id });
            }}
          >
            <V2Icon name="pin" size={12} filled={item.pinned} />
          </button>
        </div>
        <ActivityDot item={item} />
      </div>
    );
  };

  return (
    <div
      role="listbox"
      aria-label="Threads"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        outline: "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            gap: 6,
            height: 28,
            padding: "0 8px",
            borderRadius: "var(--v2-radius-sm)",
            border: "1px solid var(--v2-line)",
            background: "var(--v2-canvas)",
          }}
        >
          <V2Icon name="search" size={13} style={{ color: "var(--v2-faint)" }} />
          <input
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
              fontSize: 12,
              outline: "none",
            }}
          />
        </div>
        <button
          type="button"
          className="v2-icon-btn"
          data-active={state.groupByRepo ? "true" : "false"}
          title={state.groupByRepo ? "Grouped by repository" : "Flat list"}
          aria-label="Toggle group by repository"
          onClick={() => dispatch({ type: "set-group-by-repo", enabled: !state.groupByRepo })}
        >
          <V2Icon name="folder" size={14} />
        </button>
      </div>

      {/* Pinned drop zone */}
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
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "2px 6px 4px",
            fontSize: 11,
            fontWeight: 550,
            color: "var(--v2-faint)",
            letterSpacing: "0.02em",
          }}
        >
          <span>Pinned</span>
          <span className="v2-num">{sections.pinned.length}</span>
        </div>
        {sections.pinned.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
            {sections.pinned.map((item) => renderRow(item, "pinned"))}
          </div>
        ) : (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: "var(--v2-radius-sm)",
              border: "1px dashed var(--v2-line)",
              fontSize: 11.5,
              color: "var(--v2-faint)",
            }}
          >
            Drag a thread here or click pin
          </div>
        )}
      </div>

      {/* Unpinned threads (grouped by repo or flat) */}
      {state.groupByRepo ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {sections.groups.map((group) => (
            <div key={group.repoId}>
              <div
                style={{
                  padding: "2px 6px 4px",
                  fontSize: 11,
                  fontWeight: 550,
                  color: "var(--v2-faint)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>{group.repoName}</span>
                <span className="v2-num">{group.items.length}</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {group.items.map((item) => renderRow(item, "unpinned"))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div>
          <div
            style={{
              padding: "2px 6px 4px",
              fontSize: 11,
              fontWeight: 550,
              color: "var(--v2-faint)",
            }}
          >
            Recent
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
            {sections.flat.map((item) => renderRow(item, "unpinned"))}
          </div>
        </div>
      )}
    </div>
  );
}
