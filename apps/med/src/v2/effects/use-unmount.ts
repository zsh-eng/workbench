import { useEffect, useEffectEvent } from "react";

/**
 * Stops work that the component started outside React (a timer, an
 * animation, a listener that a gesture added) when the component leaves.
 * `stop` must be safe to call when nothing runs.
 */
export function useUnmount(stop: () => void) {
  const onUnmount = useEffectEvent(stop);
  useEffect(() => () => onUnmount(), []);
}
