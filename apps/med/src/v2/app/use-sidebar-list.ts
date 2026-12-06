import { useReducer, useState } from "react";
import {
  createSidebarListState,
  sidebarListReducer,
  type SidebarItem,
} from "@/v2/behaviors/sidebar-list";

/**
 * The sidebar's list state on the host's threads. The list follows `items`
 * in render, not in an effect, so the selection is never a frame behind the
 * threads. A thread that was selected before the host sent it keeps the
 * selection until its row is there (`select` with `awaited`).
 */
export function useSidebarList(items: readonly SidebarItem[]) {
  const [state, dispatch] = useReducer(sidebarListReducer, items, (first) =>
    createSidebarListState(first, null),
  );
  const [synced, setSynced] = useState(items);
  if (synced !== items) {
    setSynced(items);
    dispatch({ type: "replace-items", items });
  }
  return [state, dispatch] as const;
}
