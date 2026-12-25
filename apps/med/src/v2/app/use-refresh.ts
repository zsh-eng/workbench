import { useEffect, useEffectEvent, useRef } from "react";
import { refreshDelay } from "@/v2/behaviors/refresh";

type Read = (scope: string, signal: AbortSignal, accept: () => boolean) => void;

interface Run {
  scope: string;
  controller: AbortController;
  started: number;
  accepted: number;
  lastReadAt: number | null;
  timer?: ReturnType<typeof setTimeout>;
}

function schedule(run: Run, pause: number, read: Read) {
  clearTimeout(run.timer);
  run.timer = setTimeout(
    () => {
      run.lastReadAt = Date.now();
      const id = ++run.started;
      const { signal } = run.controller;
      read(run.scope, signal, () => {
        if (signal.aborted || id < run.accepted) return false;
        run.accepted = id;
        return true;
      });
    },
    refreshDelay(run.lastReadAt, Date.now(), pause),
  );
}

/**
 * Reads data again while `scope` is set: at once for a new scope, then when
 * `version` changes or the window gets focus, at most one read each `pause`.
 * `read` gets a signal that aborts when the scope changes or ends. A newer
 * version does not abort a read in flight: a stream of changes would starve it.
 * Call accept() before publishing a result. Once a newer read publishes,
 * no older result for that scope can replace it.
 */
export function useRefresh(
  scope: string | null,
  version: string | number,
  pause: number,
  read: Read,
) {
  // The read of the latest render, so that a new `read` does not start the scope again.
  const readLatest = useEffectEvent(read);
  const run = useRef<Run | null>(null);

  useEffect(() => {
    if (scope === null) return;
    const current: Run = {
      scope,
      controller: new AbortController(),
      lastReadAt: null,
      started: 0,
      accepted: 0,
    };
    run.current = current;
    const readNow: Read = (...args) => readLatest(...args);
    // Files and notes change outside Med: the user comes back from there.
    const onFocus = () => schedule(current, pause, readNow);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearTimeout(current.timer);
      current.controller.abort();
      run.current = null;
    };
  }, [scope, pause]);

  useEffect(() => {
    if (run.current) schedule(run.current, pause, (...args) => readLatest(...args));
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `scope` and `version` are the triggers: a new one asks for a read.
  }, [scope, version, pause]);
}
