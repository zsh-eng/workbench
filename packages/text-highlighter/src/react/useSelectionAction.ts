import { useCallback, useEffect, useRef } from "react";
import {
  createSelectionActionCapture,
  getSelectedRange,
  type SelectionActionCapture,
} from "../selection-action";

/**
 * React hook wrapping `createSelectionActionCapture`.
 *
 * Returns a stable `take()` callback that yields the live selection captured
 * at capture-phase `pointerdown` inside `toolsSelector`, or reads the live
 * selection directly when an action runs without a pointer press.
 */
export function useSelectionAction<T>(
  toolsSelector: string,
  read: (range: Range | null) => T | null,
  enabled = true,
): () => T | null {
  const readRef = useRef(read);
  const captureRef = useRef<SelectionActionCapture<T> | null>(null);

  useEffect(() => {
    readRef.current = read;
  });

  useEffect(() => {
    if (!enabled) return;
    const capture = createSelectionActionCapture({
      toolsSelector,
      read: (range) => readRef.current(range),
    });
    captureRef.current = capture;
    return () => {
      capture.destroy();
      if (captureRef.current === capture) {
        captureRef.current = null;
      }
    };
  }, [toolsSelector, enabled]);

  return useCallback(() => {
    if (captureRef.current) return captureRef.current.take();
    return readRef.current(getSelectedRange());
  }, []);
}
