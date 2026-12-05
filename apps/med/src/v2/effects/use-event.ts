import { useEffect, useEffectEvent } from "react";

interface EventOptions {
  /** Hear the event before the elements under the target do. */
  capture?: boolean;
}

/**
 * Hears `type` events of the window while the component is mounted: a
 * shortcut of the whole window, for example. The subscription is made once;
 * `handler` always sees the values of the latest render.
 */
export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  handler: (event: WindowEventMap[Type]) => void,
  { capture = false }: EventOptions = {},
) {
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    const listener = (event: WindowEventMap[Type]) => onEvent(event);
    window.addEventListener(type, listener, capture);
    return () => window.removeEventListener(type, listener, capture);
  }, [type, capture]);
}

/**
 * Hears `type` events of the document while the component is mounted: a
 * press outside an open menu, for example. See `useWindowEvent`.
 */
export function useDocumentEvent<Type extends keyof DocumentEventMap>(
  type: Type,
  handler: (event: DocumentEventMap[Type]) => void,
  { capture = false }: EventOptions = {},
) {
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    const listener = (event: DocumentEventMap[Type]) => onEvent(event);
    document.addEventListener(type, listener, capture);
    return () => document.removeEventListener(type, listener, capture);
  }, [type, capture]);
}
