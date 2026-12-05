/**
 * Pure headless behavior for a pinnable, drag-and-drop, repo-grouped sidebar list.
 * Zero React or DOM dependencies — drives both UI rendering and keyboard/agent actions.
 */

export type ThreadActivity = "idle" | "working" | "needs-input" | "error";

export interface SidebarItem {
  readonly id: string;
  readonly title: string;
  readonly repoId: string;
  readonly repoName: string;
  readonly branch?: string;
  readonly pinned: boolean;
  readonly unread: boolean;
  readonly activity: ThreadActivity;
  readonly diffStat?: { readonly added: number; readonly removed: number };
  readonly agent?: "claude" | "codex" | "pi";
  readonly updatedAt: number;
  readonly archived?: boolean;
}

export type DropPlacement = "before" | "after";

export interface SidebarDragState {
  readonly draggedId: string;
  readonly overId: string | null;
  readonly placement: DropPlacement;
  readonly targetSection: "pinned" | "unpinned";
}

export interface SidebarListState {
  readonly items: readonly SidebarItem[];
  readonly selectedId: string | null;
  readonly groupByRepo: boolean;
  readonly filter: string;
  readonly drag: SidebarDragState | null;
}

export type SidebarListAction =
  | { type: "select"; id: string }
  | { type: "toggle-pin"; id: string }
  | { type: "archive"; id: string }
  | { type: "set-filter"; query: string }
  | { type: "set-group-by-repo"; enabled: boolean }
  | { type: "move-selection"; delta: -1 | 1 }
  | { type: "drag-start"; id: string }
  | {
      type: "drag-over";
      overId: string | null;
      placement: DropPlacement;
      targetSection: "pinned" | "unpinned";
    }
  | { type: "drag-end"; commit: boolean }
  | {
      type: "reorder";
      draggedId: string;
      overId: string | null;
      placement: DropPlacement;
      targetSection: "pinned" | "unpinned";
    };

export interface SidebarSections {
  readonly pinned: readonly SidebarItem[];
  readonly groups: readonly {
    readonly repoId: string;
    readonly repoName: string;
    readonly items: readonly SidebarItem[];
  }[];
  readonly flat: readonly SidebarItem[];
  readonly visibleOrder: readonly string[];
}

export function createSidebarListState(
  items: readonly SidebarItem[],
  selectedId?: string | null,
): SidebarListState {
  return {
    items: [...items],
    selectedId: selectedId ?? items.find((item) => !item.archived)?.id ?? null,
    groupByRepo: false,
    filter: "",
    drag: null,
  };
}

export function selectSidebarSections(state: SidebarListState): SidebarSections {
  const q = state.filter.trim().toLowerCase();
  const visible = state.items.filter((item) => {
    if (item.archived) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.repoName.toLowerCase().includes(q) ||
      (item.branch?.toLowerCase().includes(q) ?? false)
    );
  });
  const pinned = visible.filter((item) => item.pinned);
  const unpinned = visible.filter((item) => !item.pinned);
  const groupMap = new Map<string, { repoId: string; repoName: string; items: SidebarItem[] }>();
  for (const item of unpinned) {
    let group = groupMap.get(item.repoId);
    if (!group) {
      group = { repoId: item.repoId, repoName: item.repoName, items: [] };
      groupMap.set(item.repoId, group);
    }
    group.items.push(item);
  }
  const groups = [...groupMap.values()];
  const visibleOrder = state.groupByRepo
    ? [...pinned.map((i) => i.id), ...groups.flatMap((g) => g.items.map((i) => i.id))]
    : [...pinned.map((i) => i.id), ...unpinned.map((i) => i.id)];
  return { pinned, groups, flat: unpinned, visibleOrder };
}

function applyReorder(
  items: readonly SidebarItem[],
  draggedId: string,
  overId: string | null,
  placement: DropPlacement,
  targetSection: "pinned" | "unpinned",
): readonly SidebarItem[] {
  const sourceIndex = items.findIndex((item) => item.id === draggedId);
  if (sourceIndex === -1) return items;
  const source = items[sourceIndex]!;
  const targetPinned = targetSection === "pinned";
  if (overId === draggedId && source.pinned === targetPinned) return items;
  const updatedItem: SidebarItem = {
    ...source,
    pinned: targetPinned,
  };
  const without = items.filter((item) => item.id !== draggedId);
  if (!overId || overId === draggedId) {
    if (source.pinned === targetPinned) return items;
    if (targetPinned) {
      const lastPinned = without.reduce((acc, item, idx) => (item.pinned ? idx : acc), -1);
      const next = [...without];
      next.splice(lastPinned + 1, 0, updatedItem);
      return next;
    }
    return [...without, updatedItem];
  }
  const targetIndex = without.findIndex((item) => item.id === overId);
  if (targetIndex === -1) return [...without, updatedItem];
  const insertAt = placement === "before" ? targetIndex : targetIndex + 1;
  const next = [...without];
  next.splice(insertAt, 0, updatedItem);
  return next;
}

export function sidebarListReducer(
  state: SidebarListState,
  action: SidebarListAction,
): SidebarListState {
  switch (action.type) {
    case "select":
      return {
        ...state,
        selectedId: action.id,
        items: state.items.map((item) =>
          item.id === action.id && item.unread ? { ...item, unread: false } : item,
        ),
      };
    case "toggle-pin": {
      const target = state.items.find((item) => item.id === action.id);
      if (!target) return state;
      const toggled: SidebarItem = { ...target, pinned: !target.pinned };
      const rest = state.items.filter((item) => item.id !== action.id);
      if (toggled.pinned) {
        const lastPinned = rest.reduce((acc, item, idx) => (item.pinned ? idx : acc), -1);
        rest.splice(lastPinned + 1, 0, toggled);
        return { ...state, items: rest };
      }
      const firstUnpinned = rest.findIndex((item) => !item.pinned);
      if (firstUnpinned === -1) return { ...state, items: [...rest, toggled] };
      rest.splice(firstUnpinned, 0, toggled);
      return { ...state, items: rest };
    }
    case "archive": {
      const items = state.items.map((item) =>
        item.id === action.id ? { ...item, archived: true, pinned: false } : item,
      );
      const nextState = { ...state, items };
      if (state.selectedId !== action.id) return nextState;
      const { visibleOrder } = selectSidebarSections(nextState);
      return { ...nextState, selectedId: visibleOrder[0] ?? null };
    }
    case "set-filter":
      return { ...state, filter: action.query };
    case "set-group-by-repo":
      return { ...state, groupByRepo: action.enabled };
    case "move-selection": {
      const { visibleOrder } = selectSidebarSections(state);
      if (!visibleOrder.length) return state;
      const currentIndex = state.selectedId ? visibleOrder.indexOf(state.selectedId) : -1;
      const nextIndex =
        currentIndex === -1
          ? action.delta > 0
            ? 0
            : visibleOrder.length - 1
          : Math.max(0, Math.min(visibleOrder.length - 1, currentIndex + action.delta));
      return { ...state, selectedId: visibleOrder[nextIndex]! };
    }
    case "drag-start": {
      const item = state.items.find((entry) => entry.id === action.id);
      if (!item) return state;
      return {
        ...state,
        drag: {
          draggedId: action.id,
          overId: null,
          placement: "before",
          targetSection: item.pinned ? "pinned" : "unpinned",
        },
      };
    }
    case "drag-over":
      if (!state.drag) return state;
      return {
        ...state,
        drag: {
          ...state.drag,
          overId: action.overId,
          placement: action.placement,
          targetSection: action.targetSection,
        },
      };
    case "drag-end": {
      if (!state.drag) return state;
      if (!action.commit) return { ...state, drag: null };
      const { draggedId, overId, placement, targetSection } = state.drag;
      return {
        ...state,
        drag: null,
        items: applyReorder(state.items, draggedId, overId, placement, targetSection),
      };
    }
    case "reorder":
      return {
        ...state,
        drag: null,
        items: applyReorder(
          state.items,
          action.draggedId,
          action.overId,
          action.placement,
          action.targetSection,
        ),
      };
  }
}
