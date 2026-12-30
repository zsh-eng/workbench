import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { PullInbox, PullInboxWant } from "@/shared/pull-inbox";
import type { PullJob } from "@/shared/pull-workspace";
import { readPullInbox } from "@/web/data/pull-inbox";
import { startPull, usePullJob } from "@/web/data/pull-jobs";

// The Pull requests page's reads. The outside system is the host, which
// reads GitHub with the user's gh sign-in.

/** While the page shows, it asks for a fresh list this often. A read is two
 * GitHub searches for each GitHub host, about a point each of the 5,000 an
 * hour that GitHub's GraphQL API allows. */
const EVERY_MS = 2 * 60_000;
/** A window that shows again asks for a fresh list when its list is this old. */
const AGAIN_MS = 60_000;

/**
 * The open pull requests that involve you, for `all` of GitHub or for the
 * registered repositories: the host's last list at once, then a fresh one
 * when it is a minute old, again every two minutes while the window shows,
 * and when it shows again. One read runs at a time: `refresh`'s replaces
 * another, and a read that the page asks for is dropped while another runs.
 */
export function usePullInbox(all: boolean) {
  const [inbox, setInbox] = useState<PullInbox | null>(null);
  /** Why the last read failed, for the scope that it read. */
  const [error, setError] = useState<{ all: boolean; text: string } | null>(null);
  /** The refresh button's read runs. */
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const running = useRef<{ abort: AbortController; want: PullInboxWant } | undefined>(undefined);
  /** When the list on screen was read from GitHub, or failed to be. */
  const checked = useRef(0);
  const read = useCallback(
    (want: PullInboxWant) => {
      const current = running.current;
      if (current && !current.abort.signal.aborted && (want !== "new" || current.want === "new"))
        return Promise.resolve(false);
      current?.abort.abort();
      const abort = new AbortController();
      running.current = { abort, want };
      setRefreshing(want === "new");
      const settle = () => {
        if (running.current?.abort !== abort) return;
        running.current = undefined;
        setRefreshing(false);
      };
      return readPullInbox(all, want, abort.signal)
        .then((result) => {
          settle();
          if (abort.signal.aborted) return false;
          checked.current = Date.parse(result.failed?.at ?? result.readAt);
          setNow(Date.now());
          setInbox(result);
          setError(null);
          return true;
        })
        .catch((cause: unknown) => {
          settle();
          if (!abort.signal.aborted)
            setError({
              all,
              text: cause instanceof Error ? cause.message : "Med could not read GitHub.",
            });
          return false;
        });
    },
    [all],
  );
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible" && Date.now() - checked.current >= AGAIN_MS)
        void read("fresh");
    };
    read("kept")
      .then((answered) => answered && again())
      .catch(() => {});
    const timer = setInterval(again, EVERY_MS);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
      removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
      running.current?.abort.abort();
    };
  }, [read]);
  // The list and the failure of the scope that shows; another scope's wait
  // for its own read.
  const shown = inbox && inbox.scope === (all ? "all" : "registered") ? inbox : null;
  const failed = error?.all === all ? error.text : "";
  return { inbox: shown, error: failed, refreshing, now, refresh: () => void read("new") };
}

/**
 * A pull request that the page opens: the host checks it out in a worktree
 * and saves its review, and starts `agent` there to review it when one is
 * given. `threadOf` finds the thread that shows the review in the window's
 * list (`threadOfOpenedReview`); `onReady` gets it once the list has it.
 */
export function useOpenPull(
  threadOf: (reviewId: string, withAgent: boolean) => string | undefined,
  onReady: (threadId: string) => void,
) {
  const [quiet, startQuiet] = useExpiringState<boolean>(300);
  const [opening, setOpening] = useState<{
    url: string;
    agent: boolean;
    jobId?: string;
    error?: string;
  } | null>(null);
  const job: PullJob | "lost" | undefined = usePullJob(opening?.jobId);
  const open = (url: string, agent?: string) => {
    startQuiet(true);
    setOpening({ url, agent: !!agent });
    startPull(url, agent)
      .then((started) =>
        setOpening((last) => (last?.url === url ? { ...last, jobId: started.id } : last)),
      )
      .catch((cause: unknown) =>
        setOpening((last) =>
          last?.url === url
            ? {
                ...last,
                error: cause instanceof Error ? cause.message : "Med could not open it.",
              }
            : last,
        ),
      );
  };
  const ready = useEffectEvent(onReady);
  const doneReview = job && job !== "lost" && job.status === "done" ? job.reviewId : undefined;
  // The job's done and the thread list come on two streams: the review's
  // thread shows once the list has it.
  const thread = doneReview ? threadOf(doneReview, opening?.agent ?? false) : undefined;
  useEffect(() => {
    if (thread) ready(thread);
  }, [thread]);
  const failed =
    opening?.error ??
    (job === "lost"
      ? "Med lost the job that opened it."
      : job?.status === "failed"
        ? (job.error ?? "Med could not open it.")
        : undefined);
  const step =
    job && job !== "lost" ? job.steps.find((entry) => entry.state === "running") : undefined;
  return {
    /** The pull request that opens, what it does now, and why it failed. */
    opening:
      opening && (!quiet || failed || thread)
        ? {
            url: opening.url,
            ...(failed ? { failed } : {}),
            ...(step ? { step: step.label } : {}),
            done: !!thread,
          }
        : null,
    open,
  };
}
