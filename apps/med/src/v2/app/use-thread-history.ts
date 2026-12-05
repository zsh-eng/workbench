import { useState } from "react";
import {
  emptyThreadHistory,
  stepThreadHistory,
  syncThreadHistory,
} from "@/v2/behaviors/thread-history";

/**
 * The Back and Forward arrows: the threads that were shown, the newest 32.
 * `live` is the threads in the list (null while the list is unknown): a thread
 * that left the list leaves the history. `onNavigate` shows the thread that an
 * arrow goes to.
 */
export function useThreadHistory(
  threadId: string | undefined,
  live: ReadonlySet<string> | null,
  onNavigate: (id: string) => void,
) {
  const [stored, setNav] = useState(emptyThreadHistory);
  // The history follows the shown thread in render, not in an effect: an
  // arrow already put the thread at its place, so no lock has to tell the
  // two apart, and the arrows never show a frame behind.
  const nav = syncThreadHistory(stored, threadId, live);
  if (nav !== stored) setNav(nav);

  const back = stepThreadHistory(nav, -1);
  const forward = stepThreadHistory(nav, 1);
  const go = (step: typeof back) => {
    if (!step) return;
    setNav(step.state);
    onNavigate(step.target);
  };

  return {
    canGoBack: back !== null,
    canGoForward: forward !== null,
    goBack: () => go(back),
    goForward: () => go(forward),
  };
}

export type ThreadHistory = ReturnType<typeof useThreadHistory>;
