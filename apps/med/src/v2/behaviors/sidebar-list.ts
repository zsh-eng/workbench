/**
 * Pure headless behavior for a flat pinnable, lift-and-drop sidebar list.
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
  readonly externalWriter?: "codex" | "claude" | "agy";
  readonly agent?: "claude" | "codex" | "pi";
  readonly updatedAt: number;
  readonly archived?: boolean;
}

export type DropPlacement = "before" | "after";

export interface SidebarListState {
  readonly items: readonly SidebarItem[];
  readonly selectedId: string | null;
  /**
   * A selected thread that the list does not have yet (a new thread, a fork):
   * the selection waits for its row. It counts only while it is the selection.
   */
  readonly awaitedId: string | null;
  readonly filter: string;
}

export type SidebarListAction =
  | {
      type: "replace-items";
      items: readonly SidebarItem[];
      selectedId?: string | null;
    }
  /** `awaited`: the list does not have the thread yet. Without it, an id that the list lacks changes nothing. */
  | { type: "select"; id: string; awaited?: boolean }
  | { type: "toggle-pin"; id: string }
  | { type: "toggle-unread"; id: string; unread?: boolean }
  | { type: "rename"; id: string; title: string }
  | { type: "archive"; id: string }
  | { type: "archive-many"; ids: readonly string[] }
  | { type: "unarchive"; id: string }
  | { type: "delete"; id: string }
  | { type: "set-filter"; query: string }
  | {
      type: "reorder";
      draggedId: string;
      overId: string | null;
      placement: DropPlacement;
      targetSection: "pinned" | "unpinned";
    };

export interface SidebarSections {
  readonly pinned: readonly SidebarItem[];
  readonly flat: readonly SidebarItem[];
  readonly archived: readonly SidebarItem[];
  readonly visibleOrder: readonly string[];
}

export function createSidebarListState(
  items: readonly SidebarItem[],
  selectedId?: string | null,
): SidebarListState {
  return {
    items: [...items],
    selectedId: selectedId ?? items.find((item) => !item.archived)?.id ?? null,
    awaitedId: null,
    filter: "",
  };
}

export function selectSidebarSections(state: SidebarListState): SidebarSections {
  const q = state.filter.trim().toLowerCase();
  const matches = (item: SidebarItem) => {
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.repoName.toLowerCase().includes(q) ||
      (item.branch?.toLowerCase().includes(q) ?? false)
    );
  };
  const visible = state.items.filter((item) => !item.archived && matches(item));
  const archived = state.items.filter((item) => Boolean(item.archived) && matches(item));
  const pinned = visible.filter((item) => item.pinned);
  const unpinned = visible.filter((item) => !item.pinned);
  const visibleOrder = [...pinned, ...unpinned].map((item) => item.id);
  return { pinned, flat: unpinned, archived, visibleOrder };
}

/** Recent threads that Archive all takes: sessions at work and those needing input stay. */
export function archivableRecent(items: readonly SidebarItem[]): readonly SidebarItem[] {
  return items.filter(
    (item) =>
      !item.archived &&
      !item.pinned &&
      item.activity !== "working" &&
      item.activity !== "needs-input",
  );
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
    case "replace-items": {
      const nextItems = [...action.items];
      const requested = action.selectedId !== undefined ? action.selectedId : state.selectedId;
      const inList = (id: string) => nextItems.some((item) => item.id === id && !item.archived);
      // A selection that waits for its row must not move to another thread.
      const awaited = requested !== null && requested === state.awaitedId;
      const validSelection =
        requested && (awaited || inList(requested))
          ? requested
          : (nextItems.find((item) => !item.archived)?.id ?? null);
      return {
        ...state,
        items: nextItems,
        selectedId: validSelection,
        // The wait ends when the row is there, or when the selection went to another thread.
        awaitedId: awaited && !inList(requested) ? requested : null,
      };
    }
    case "select": {
      // An open-tabs event can beat the POST response. A row that is already
      // open must not become a pending selection again.
      const present = state.items.some((item) => item.id === action.id && !item.archived);
      // A thread that is gone must not take the selection: no thread would show.
      if (!action.awaited && !present) {
        return state.awaitedId === null ? state : { ...state, awaitedId: null };
      }
      return {
        ...state,
        selectedId: action.id,
        awaitedId: action.awaited && !present ? action.id : null,
        items: state.items.map((item) =>
          item.id === action.id && item.unread ? { ...item, unread: false } : item,
        ),
      };
    }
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
    case "toggle-unread":
      return {
        ...state,
        items: state.items.map((item) =>
          item.id === action.id
            ? { ...item, unread: action.unread !== undefined ? action.unread : !item.unread }
            : item,
        ),
      };
    case "rename": {
      const title = action.title.trim();
      if (!title) return state;
      return {
        ...state,
        items: state.items.map((item) => (item.id === action.id ? { ...item, title } : item)),
      };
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
    case "archive-many": {
      if (action.ids.length === 0) return state;
      const gone = new Set(action.ids);
      const items = state.items.map((item) =>
        gone.has(item.id) ? { ...item, archived: true, pinned: false } : item,
      );
      const nextState = { ...state, items };
      if (!state.selectedId || !gone.has(state.selectedId)) return nextState;
      const { visibleOrder } = selectSidebarSections(nextState);
      return { ...nextState, selectedId: visibleOrder[0] ?? null };
    }
    case "unarchive":
      return {
        ...state,
        items: state.items.map((item) =>
          item.id === action.id ? { ...item, archived: false } : item,
        ),
      };
    case "delete": {
      const items = state.items.filter((item) => item.id !== action.id);
      const nextState = { ...state, items };
      if (state.selectedId !== action.id) return nextState;
      const { visibleOrder } = selectSidebarSections(nextState);
      return { ...nextState, selectedId: visibleOrder[0] ?? null };
    }
    case "set-filter":
      return { ...state, filter: action.query };
    case "reorder":
      return {
        ...state,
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
