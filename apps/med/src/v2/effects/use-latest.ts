import { useLayoutEffect, useRef } from "react";

/**
 * A ref with the value of the latest commit, for a listener that lives
 * outside React and outlasts a render: the document listeners of a drag.
 * A hook's own effect uses `useEffectEvent` instead.
 */
export function useLatest<Value>(value: Value) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
