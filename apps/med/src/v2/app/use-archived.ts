import { useEffect, useRef, useState } from "react";
import type { Thread } from "@/shared/threads";
import { threadsToSidebarItems } from "@/v2/app/daemon-adapter";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { browserFetch } from "@/web/data/live";
import { deleteThread, openThread, readHistory } from "@/web/data/tabs";

/** Read the host's history only while the Archived page is mounted. */
export function useArchived(threads: readonly Thread[], onOpenThread: (id: string) => void) {
  // Membership changes when this window or another one archives or restores a thread.
  const membership = JSON.stringify(threads.map((t) => t.id).sort());
  const [items, setItems] = useState<SidebarItem[]>();
  const mounted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    mounted.current = true;
    let live = true;
    void readHistory(browserFetch).then(
      (history) => {
        if (!live) return;
        setError("");
        setItems(threadsToSidebarItems(history));
      },
      () => {
        if (!live) return;
        setItems(undefined);
        setError("Could not read archived threads.");
      },
    );
    return () => {
      mounted.current = false;
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refresh only when thread membership changes.
  }, [membership]);
  const act = async (item: SidebarItem, action: "restore" | "delete") => {
    setBusy(true);
    setError("");
    try {
      if (action === "restore") {
        const restored = await openThread(item.id, true, browserFetch);
        if (mounted.current) onOpenThread(restored.id);
      } else {
        await deleteThread(item.id, browserFetch);
        setItems((prev) => prev?.filter((row) => row.id !== item.id));
      }
    } catch {
      setError(`Could not ${action} this thread.`);
    } finally {
      setBusy(false);
    }
  };
  return { items, busy, error, act };
}
