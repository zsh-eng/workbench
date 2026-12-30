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
  const [state, dispatch] = useReducer(sidebarListReducer, items, (first) => {
    // A reload of this browser entry returns to its open conversation. The
    // first host list validates the ID, as it would after a thread closed.
    const previous: unknown = history.state?.medThread;
    const keep =
      typeof previous === "string" &&
      (!first.length || first.some((item) => item.id === previous && !item.archived));
    return createSidebarListState(first, keep ? previous : null);
  });
  const [synced, setSynced] = useState(items);
  if (synced !== items) {
    setSynced(items);
    dispatch({ type: "replace-items", items });
  }
  return [state, dispatch] as const;
}
