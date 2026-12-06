import { useEffect, useState } from "react";
import { threadsToSidebarItems } from "@/v2/app/daemon-adapter";
import type { SidebarView } from "@/v2/app/types";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { browserFetch } from "@/web/data/live";
import { readHistory } from "@/web/data/tabs";

/**
 * Archived threads, read each time the Archived view opens, and at no other
 * time: the view is closed while the user archives a thread from the list.
 */
export function useArchived(sidebarView: SidebarView) {
  const [archivedItems, setArchivedItems] = useState<SidebarItem[]>([]);
  const open = sidebarView === "archived";

  useEffect(() => {
    if (!open) return;
    let live = true;
    readHistory(browserFetch)
      .then((history) => {
        if (live) setArchivedItems(threadsToSidebarItems(history));
      })
      .catch(() => {
        /* Offline: keep the list that the view has. */
      });
    return () => {
      live = false;
    };
  }, [open]);

  return { archivedItems, setArchivedItems };
}

export type Archived = ReturnType<typeof useArchived>;
