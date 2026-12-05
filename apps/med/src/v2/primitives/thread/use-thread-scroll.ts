import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

// The effects of the thread view. Each one syncs the scroll box, which React
// does not own, with a change that React drew. Nothing here derives state.

/**
 * Keeps a row at its place while a change of `layout` moves the thread
 * around it (a fold that opens or closes). `hold(row)` reads the row's top
 * before the change; after the change is laid out, and before the paint, the
 * scroll box moves by the difference. When the thread is too short for that
 * scroll, the column keeps the room (`heldHeight`) and the next pass scrolls.
 */
export function useHeldRow(scrollRef: RefObject<HTMLElement | null>, layout: unknown) {
  const held = useRef<{ node: HTMLElement; top: number } | null>(null);
  const [heldHeight, setHeldHeight] = useState(0);

  useLayoutEffect(() => {
    const hold = held.current;
    const el = scrollRef.current;
    if (!hold) return;
    if (!el || !hold.node.isConnected) {
      held.current = null;
      return;
    }
    const moved = hold.node.getBoundingClientRect().top - hold.top;
    if (Math.abs(moved) < 0.5) {
      held.current = null;
      return;
    }
    const top = el.scrollTop + moved;
    if (top > el.scrollHeight - el.clientHeight + 0.5) {
      // Not enough thread under the row: keep the room, then scroll in the next pass.
      const needed = Math.ceil(top + el.clientHeight);
      if (needed > heldHeight) {
        setHeldHeight(needed);
        return;
      }
    }
    el.scrollTop = top;
    held.current = null;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `layout` is the trigger: the row can move when it changes.
  }, [layout, heldHeight, scrollRef]);

  const hold = useCallback((row: HTMLElement) => {
    held.current = { node: row, top: row.getBoundingClientRect().top };
  }, []);
  return { hold, heldHeight, setHeldHeight };
}

/**
 * Runs `onAppend` after the stream's new content (a new `seq`) is in the
 * document, so that it can read the scroll box with that content in it.
 */
export function useStreamAppend(seq: number, onAppend: () => void) {
  const notify = useEffectEvent(onAppend);
  const drawn = useRef(seq);
  useEffect(() => {
    if (seq === drawn.current) return;
    drawn.current = seq;
    notify();
  }, [seq]);
}

/**
 * Runs `measure` before the paint when the thread starts or stops
 * virtualizing: the window of drawn turns then starts from the scroll box's
 * real position, and no frame is blank.
 */
export function useMeasureOnSwitch(virtualized: boolean, measure: () => void) {
  const measureNow = useEffectEvent(measure);
  useLayoutEffect(() => {
    measureNow();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `virtualized` is the trigger.
  }, [virtualized]);
}

/**
 * Scrolls to Find's current match after its turn is drawn. `match` names the
 * match (null for none); only a new match scrolls, so stream chunks and new
 * heights never move the view.
 */
export function useScrollToMatch(match: string | null, scroll: () => void) {
  const scrollNow = useEffectEvent(scroll);
  useEffect(() => {
    if (match !== null) scrollNow();
  }, [match]);
}
