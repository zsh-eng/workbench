import { HOLD_PLACE } from "@/v2/theme/diagram";
import { messageStep } from "@/v2/behaviors/turn-work";
import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  isNearBottom,
  rememberPosition,
  type ReadingPosition,
  type ReadingPositions,
} from "@/v2/behaviors/scroll-anchor";
import type { SessionTurn } from "@/v2/behaviors/stream-store";

// Separate from isNearBottom: even a few pixels above the end can be
// somewhere the reader deliberately stopped.
function atEnd(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
}

function firstVisible(box: HTMLElement) {
  const { top, bottom } = box.getBoundingClientRect();
  for (const node of box.querySelectorAll<HTMLElement>("[data-turn-measure-id]")) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom > top && rect.top < bottom)
      return { node, id: node.dataset.turnMeasureId!, top: rect.top - top };
  }
}

/** A long reply can span several screens. Anchor a character on the
 * first visible line so wrapping several paragraphs above it is harmless.
 * A range never touches the user's selection. */
function readingLine(box: HTMLElement, node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  if (rect.height <= box.clientHeight) return;
  const top = box.getBoundingClientRect().top;
  const x = rect.left + 36,
    y = top + 6;
  const caret = document.caretPositionFromPoint?.(x, y);
  const fallback = !caret ? document.caretRangeFromPoint?.(x, y) : null;
  const text = caret?.offsetNode ?? fallback?.startContainer;
  if (!(text instanceof Text) || !text.length || !node.contains(text)) return;
  const start = Math.min(text.length - 1, caret?.offset ?? fallback?.startOffset ?? 0);
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, start + 1);
  const line = range.getBoundingClientRect();
  if (line.bottom <= top || line.top > y + 24) return;
  return { range, top: line.top - top };
}

function indexOfPosition(
  turns: readonly SessionTurn[],
  position: Exclude<ReadingPosition, "latest">,
) {
  const index = turns.findIndex((t) => t.id === position.id);
  if (index >= 0 || !position.block) return index;
  // An earlier page can add work to a partial turn, changing the turn ID.
  return turns.findIndex((t) => t.blocks.some((b) => b.id === position.block));
}

/** Seek by turn, not pixels. Draw only the destination window, then align the
 * real row before paint. A seek is consumed once, never on a streaming update. */
export function useReadingPosition(
  box: RefObject<HTMLDivElement | null>,
  turns: readonly SessionTurn[],
  thread: string,
  positions: ReadingPositions | undefined,
  loading: boolean,
  openFolds: Readonly<Record<string, boolean>>,
  viewport: { scrollTop: number; clientHeight: number },
  measurements: Readonly<Record<string, number>>,
  align: (el: HTMLDivElement) => void,
) {
  const [target, seek] = useState<ReadingPosition | null>(() => positions?.get(thread) ?? "latest");
  const landed = useRef<{
    turns: readonly SessionTurn[];
    top: number;
    openFolds: typeof openFolds;
  } | null>(null);
  const visible = useRef<
    | {
        row: Exclude<ReadingPosition, "latest">;
        origin: number;
        width: number;
        height: number;
        scrollTop: number;
        line: ReturnType<typeof readingLine>;
      }
    | undefined
  >(undefined);
  // Reuse the unrounded offset through a drag, including any extra
  // measurements from turns entering the virtual window above this one.
  const wrapping = useRef<{
    id: string;
    top: number;
    turns: typeof turns;
    folds: typeof openFolds;
    line: ReturnType<typeof readingLine>;
  } | null>(null);
  const [cursor, mark] = useState<string>();
  const stepping = useRef<{ first: string; block?: string; top: number; prompts: boolean } | null>(
    null,
  );
  const first = turns[0]?.id;
  const previous = useRef(first);
  const destination = target && target !== "latest" ? indexOfPosition(turns, target) : -1;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // A late first render can finish the jump to latest. Turning an
    // already-visible diagram is deliberate. Leave it under the pointer.
    const hold = () => {
      wrapping.current = null;
      landed.current = null;
    };
    el.addEventListener(HOLD_PLACE, hold);
    return () => el.removeEventListener(HOLD_PLACE, hold);
  }, [box]);

  function clearStep() {
    stepping.current = null;
    if (cursor) mark(undefined);
  }

  function selectMessage(id: string) {
    mark(id);
    seek({ id, top: 8 });
  }

  function stepMessage(direction: 1 | -1, prompts: boolean, load?: () => void) {
    const el = box.current;
    if (!el || !first) return;
    const view = el.getBoundingClientRect();
    const selected =
      cursor &&
      el
        .querySelector<HTMLElement>(`[data-turn-measure-id="${CSS.escape(cursor)}"]`)
        ?.getBoundingClientRect();
    let from: number;
    if (selected && selected.bottom > view.top && selected.top < view.bottom) {
      from = turns.findIndex((turn) => turn.id === cursor) + direction;
    } else if (direction < 0 && atEnd(el)) {
      from = turns.length - 1;
    } else {
      const row = firstVisible(el);
      if (!row) return;
      from = turns.findIndex((turn) => turn.id === row.id);
      if (direction > 0 ? row.top <= 1 : row.top >= -1) from += direction;
    }
    const next = messageStep(turns, from, direction, prompts);
    if (next) {
      stepping.current = null;
      selectMessage(next);
    } else if (direction < 0 && load) {
      stepping.current = { first, block: turns[0]?.blocks[0]?.id, top: el.scrollTop, prompts };
      load();
    }
  }

  const remember = (el: HTMLElement) => {
    if (!el.clientHeight) return;
    landed.current = atEnd(el) ? { turns, top: el.scrollTop, openFolds } : null;
    const row = firstVisible(el);
    if (!row) return;
    const { node, id, top } = row;
    const block = id === first ? node.querySelector<HTMLElement>("[data-turn-block-id]") : null;
    const saved = {
      id,
      top,
      ...(block && {
        block: block.dataset.turnBlockId,
        blockTop: block.getBoundingClientRect().top - el.getBoundingClientRect().top,
      }),
    };
    visible.current = {
      row: saved,
      origin: el.getBoundingClientRect().top,
      width: el.clientWidth,
      height: el.clientHeight,
      line: landed.current ? undefined : readingLine(el, node),
      scrollTop: el.scrollTop,
    };
    if (positions) rememberPosition(positions, thread, isNearBottom(el) ? "latest" : saved);
  };

  const settle = useEffectEvent(() => {
    const el = box.current;
    if (!el?.clientHeight) return;
    const old = previous.current;
    previous.current = first;
    if (!target) {
      // An earlier page arrived. Preserve the row visible at completion,
      // which may differ from the one visible when the request started.
      // A backward key at the start asks for one older page. Abandon the
      // jump if the reader moved, changed focus, or chose another target.
      const pending = stepping.current;
      if (pending && old !== first) {
        stepping.current = null;
        if (
          old === pending.first &&
          document.activeElement === el &&
          Math.abs(pending.top - viewport.scrollTop) <= 1
        ) {
          const boundary = indexOfPosition(turns, { id: old, block: pending.block, top: 0 });
          const before = messageStep(turns, boundary - 1, -1, pending.prompts);
          if (before) {
            selectMessage(before);
            return;
          }
        }
      }
      const last = visible.current;
      if (old && old !== first && last && indexOfPosition(turns, last.row) >= 0) {
        // Earlier tool calls can also reveal the subagent bar above the
        // viewport. Keep the same screen position through both changes.
        const shift = last.origin - el.getBoundingClientRect().top;
        seek({
          ...last.row,
          top: last.row.top + shift,
          blockTop: last.row.blockTop === undefined ? undefined : last.row.blockTop + shift,
        });
      } else {
        // When columns appear or disappear WebKit may move scrollTop in
        // either direction, even all the way to the new end.
        const resized = Boolean(last && last.width !== el.clientWidth);
        // Only a layout change owns this correction. Scrolling, sending,
        // selecting a message or opening a fold takes precedence.
        if (
          !last ||
          landed.current ||
          (!resized && el.scrollTop !== last.scrollTop) ||
          (wrapping.current &&
            (wrapping.current.turns !== turns || wrapping.current.folds !== openFolds))
        ) {
          wrapping.current = null;
        } else {
          if (resized)
            wrapping.current ??= {
              id: last.row.id,
              top: last.row.top,
              line: last.line,
              turns,
              folds: openFolds,
            };
          const held = wrapping.current;
          if (held) {
            const node = el.querySelector<HTMLElement>(
              `[data-turn-measure-id="${CSS.escape(held.id)}"]`,
            );
            if (node) {
              const line =
                held.line && node.contains(held.line.range.startContainer) ? held.line : undefined;
              const rect = (line?.range ?? node).getBoundingClientRect();
              const shift =
                rect.top -
                el.getBoundingClientRect().top -
                (line?.top ?? Math.max(held.top, 1 - rect.height));
              if (Math.abs(shift) >= 0.5)
                el.scrollBy({ top: Math.round(shift), behavior: "instant" });
            } else wrapping.current = null;
          }
        }
        // Replacing text can briefly shrink the box. WebKit clamps
        // scrollTop to that intermediate height before the final wrap.
        settleEnd(el, resized || last?.height !== el.clientHeight);
        remember(el);
      }
      return;
    }
    wrapping.current = null;
    // The inbox and owned session can publish provisional rows before
    // the transcript. They must not consume a saved destination.
    if (loading) return;
    if (target !== "latest" && destination >= 0) {
      const row = el.querySelector<HTMLElement>(
        `[data-turn-measure-id="${CSS.escape(turns[destination]!.id)}"]`,
      );
      // Newly loaded work may insert a fold above the same reply.
      const block =
        target.block && target.id !== turns[destination]!.id
          ? row?.querySelector<HTMLElement>(`[data-turn-block-id="${CSS.escape(target.block)}"]`)
          : null;
      const anchor = block ?? row;
      if (anchor)
        el.scrollBy({
          top:
            anchor.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            (block ? (target.blockTop ?? target.top) : target.top),
          behavior: "instant",
        });
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: "instant" });
    }
    align(el);
    remember(el);
    seek(null);
  });

  useLayoutEffect(() => {
    settle();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- capture only after virtual rows are mounted and measured.
  }, [first, target, viewport, measurements, loading]);

  useLayoutEffect(() => {
    // The host can publish a fresh snapshot of the same transcript. Update
    // the identity only if we are still at the end. Never scroll on input.
    const last = landed.current;
    if (!last || last.turns === turns) return;
    const el = box.current;
    landed.current = el?.clientHeight && atEnd(el) ? { turns, top: el.scrollTop, openFolds } : null;
  }, [box, turns, openFolds]);

  function jumpToBottom() {
    const el = box.current;
    if (!el) return;
    const distance = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (distance > viewport.clientHeight || matchMedia("(prefers-reduced-motion: reduce)").matches)
      seek("latest");
    else el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }
  function settleEnd(el: HTMLDivElement, resized = false) {
    const last = landed.current;
    if (
      last &&
      last.turns === turns &&
      // An intentional fold (including one opened by Find) owns its
      // position. It is not a late measurement of the previous view.
      last.openFolds === openFolds &&
      el.clientHeight &&
      // A measured spacer can round a pixel forward. Never chase the
      // reader if they scrolled back, even within the "near bottom" zone.
      (resized || (el.scrollTop >= last.top && el.scrollTop - last.top <= 1)) &&
      !atEnd(el)
    ) {
      el.scrollTo({ top: el.scrollHeight, behavior: "instant" });
      last.top = el.scrollTop;
    }
  }
  return {
    target,
    destination,
    jumpToBottom,
    imageLoaded: settleEnd,
    scrollToTurn: (id: string) => seek({ id, top: 8 }),
    stepMessage,
    clearStep,
    cursor,
  };
}
