import {
  useCallback,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { ThreadFiles } from "@/v2/primitives/markdown/ThreadFile";
import type { ScrollAnchorState } from "@/v2/behaviors/scroll-anchor";
import { findPattern } from "@/v2/behaviors/document-find";
import { currentTextMatch, highlightTextMatch } from "@/v2/effects/use-document-find";
import { extractTurnSearchText, type SessionTurn } from "@/v2/behaviors/stream-store";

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

/** A first view, a history prepend and an inbox or clock refresh are not
 * output. A queued prompt can follow the assistant that is still writing. */
export function useStreamAppend(
  turns: readonly SessionTurn[],
  loading: boolean,
  generation: number | undefined,
  viewport: unknown,
  onAppend: (appended: boolean) => void,
) {
  const notify = useEffectEvent(onAppend);
  const tail = turns.findLast((t) => t.role === "assistant");
  const text = useMemo(() => (tail ? extractTurnSearchText(tail) : ""), [tail]);
  const drawn = useRef<{ generation?: number; id?: string; text: string } | null>(null);
  useLayoutEffect(() => {
    const last = drawn.current;
    drawn.current = loading ? null : { generation, id: tail?.id, text };
    notify(
      Boolean(
        !loading &&
        last &&
        last.generation === generation &&
        tail &&
        text &&
        (last.id !== tail.id || last.text !== text),
      ),
    );
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- recheck the distance after a seek or resize.
  }, [tail, text, loading, generation, viewport]);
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

/** Find can ask for a turn outside the virtual window. Mount that window
 * first. Highlight on redraw, but only a new search or step moves the reader. */
export function useScrollToMatch(
  viewport: RefObject<HTMLDivElement | null>,
  turn: SessionTurn | undefined,
  drawn: boolean,
  block: string | undefined,
  query: string,
  target: ScrollAnchorState["findTarget"],
  seek: (id: string) => void,
) {
  const mount = useEffectEvent(seek);
  const aligned = useRef<ScrollAnchorState["findTarget"]>(undefined);
  // The checkout can turn inline code into a button, replacing a range.
  const files = useContext(ThreadFiles);
  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !turn || !target) return;
    const jump = target !== aligned.current;
    if (!drawn) {
      if (jump) mount(turn.id);
      return;
    }
    const row = box.querySelector<HTMLElement>(`[data-turn-measure-id="${CSS.escape(turn.id)}"]`);
    if (!row) return;
    const part =
      block && row.querySelector<HTMLElement>(`[data-turn-block-id="${CSS.escape(block)}"]`);
    const root = part || row;
    const pattern = findPattern(query.trim());
    const match = pattern instanceof RegExp && currentTextMatch(root, pattern);
    if (jump) {
      aligned.current = target;
      // A tool's output has its own scrollbar. Bring the line into that
      // small window before positioning it in the transcript.
      const output =
        match &&
        match.startContainer.parentElement?.closest<HTMLElement>('[data-slot="tool-detail"]');
      if (match && output) {
        output.scrollBy({
          behavior: "instant",
          top:
            match.getBoundingClientRect().top -
            output.getBoundingClientRect().top -
            output.clientHeight / 2,
        });
      }
      const rect = (match || root).getBoundingClientRect();
      box.scrollBy({
        behavior: "instant",
        top:
          rect.top -
          box.getBoundingClientRect().top -
          Math.max(8, (box.clientHeight - rect.height) * 0.4),
      });
    }
    if (match) return highlightTextMatch(match);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- file resolution can replace the highlighted text node.
  }, [viewport, turn, drawn, block, query, target, files]);
}
