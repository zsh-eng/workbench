import { useEffect, useState } from "react";

/**
 * A number that runs from 0 to 1 in `durationMs`, at mount and again for
 * each new `run`. Animation frames drive it, so an effect starts and stops
 * the loop.
 */
export function usePlayhead(durationMs: number, run: number): number {
  const [progress, setProgress] = useState(1);

  useEffect(() => {
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - start) / durationMs));
      setProgress(t);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `run` is the trigger: a new one plays again.
  }, [durationMs, run]);

  return progress;
}
