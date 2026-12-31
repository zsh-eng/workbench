import { useEffect, useEffectEvent, useState } from "react";
import type { Thread } from "@/shared/threads";
import { HttpError } from "@/web/data/api";
import { browserFetch } from "@/web/data/live";
import { openThread } from "@/web/data/tabs";

/**
 * The host resolves both review IDs and session IDs to their canonical tab.
 * The stream or the open response can arrive first. Only a new navigation
 * can supersede this request, not another update to the list (e.g. a read mark).
 */
export function useReviewLinkFallback(id: string | null, onOpened: (thread: Thread) => void) {
  const opened = useEffectEvent(onOpened);
  // A failed lookup still owns the address. Only an explicit navigation
  // may replace it with a thread (which would immediately mark it read).
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  if (failed && failed.id !== id) setFailed(null);
  useEffect(() => {
    if (!id || failed) return;
    const report = (message: string) => setFailed({ id, message });
    let cancelled = false;
    void openThread(id, true, browserFetch).then(
      (thread) => {
        if (cancelled) return;
        if (thread.superagent) report("This thread is not available in this window.");
        else opened(thread);
      },
      (error: unknown) => {
        if (cancelled) return;
        report(
          error instanceof HttpError && error.status === 404
            ? "This link doesn’t match a review on this Med server."
            : "Med couldn’t open this review.",
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, failed]);
  return failed ? { message: failed.message, retry: () => setFailed(null) } : null;
}
