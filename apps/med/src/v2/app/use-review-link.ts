import { useEffect, useEffectEvent, useRef } from "react";
import type { Thread } from "@/shared/threads";
import { browserFetch } from "@/web/data/live";
import { openThread, readHistory } from "@/web/data/tabs";

/**
 * Resolves a `/review/<id>` deep link that is not in the currently open
 * threads list by checking archived thread history and reopening the matching
 * thread on the host. Outside system: `/api/threads/history` and `/api/threads/:id/open`.
 */
export function useReviewLinkFallback(
  pendingReviewId: string | null,
  threadsLoaded: boolean,
  liveThreads: readonly Thread[],
  onNotFound: (reviewId: string) => void,
) {
  const attempted = useRef<string | null>(null);
  const reportMissing = useEffectEvent(onNotFound);

  useEffect(() => {
    if (!pendingReviewId || !threadsLoaded) return;
    const alreadyOpen = liveThreads.some(
      (entry) =>
        entry.id === pendingReviewId ||
        entry.reviews.some((review) => review.id === pendingReviewId),
    );
    if (alreadyOpen) {
      attempted.current = null;
      return;
    }
    if (attempted.current === pendingReviewId) return;
    attempted.current = pendingReviewId;

    let cancelled = false;
    void (async () => {
      try {
        const history = await readHistory(browserFetch);
        if (cancelled) return;
        const archived = history.find(
          (entry) =>
            entry.id === pendingReviewId ||
            entry.reviews.some((review) => review.id === pendingReviewId),
        );
        if (archived) {
          await openThread(archived.id, true, browserFetch);
          return;
        }
        // Fallback: try opening by id directly in case the review id is a thread id.
        await openThread(pendingReviewId, true, browserFetch);
      } catch {
        if (!cancelled) reportMissing(pendingReviewId);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pendingReviewId, threadsLoaded, liveThreads]);
}
