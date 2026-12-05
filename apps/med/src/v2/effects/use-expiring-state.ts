import { useCallback, useRef, useState } from "react";
import { useUnmount } from "@/v2/effects/use-unmount";

/**
 * A value that goes back to null `ms` after it was set: a notice, or the
 * "Copied" mark of a button. The setter starts the timer, so no effect
 * watches the value; a new value starts the time again.
 */
export function useExpiringState<Value>(ms: number): [Value | null, (next: Value | null) => void] {
  const [value, setValue] = useState<Value | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const set = useCallback(
    (next: Value | null) => {
      window.clearTimeout(timer.current);
      setValue(next);
      if (next !== null) timer.current = window.setTimeout(() => setValue(null), ms);
    },
    [ms],
  );
  useUnmount(() => window.clearTimeout(timer.current));
  return [value, set];
}
