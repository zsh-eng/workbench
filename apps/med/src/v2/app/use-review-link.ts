import { useEffect, useEffectEvent } from "react";
import type { Thread } from "@/shared/threads";
import { browserFetch } from "@/web/data/live";
import { openThread } from "@/web/data/tabs";

/**
 * The host resolves both review IDs and session IDs to their canonical tab.
 * The stream or the open response can arrive first. Only a new navigation
 * can supersede this request, not another update to the list (e.g. a read mark).
 */
export function useReviewLinkFallback(
  id: string | null,
  onOpened: (thread: Thread) => void,
  onFailure: (message: string) => void,
) {
  const opened = useEffectEvent(onOpened);
  const report = useEffectEvent(onFailure);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void openThread(id, true, browserFetch).then(
      (thread) => {
        if (cancelled) return;
        if (thread.superagent) report("This thread is not available in this window.");
        else opened(thread);
      },
      (error: unknown) => {
        if (!cancelled) report(error instanceof Error ? error.message : "Could not open review.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id]);
}
