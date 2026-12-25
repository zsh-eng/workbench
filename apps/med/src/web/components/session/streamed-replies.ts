// What the thread shows of the replies that stream, until the transcript has
// them. A reply shows in whole blocks: a paragraph after its blank line, a
// heading after its line, a code block after its closing fence. Text never
// lands mid-word, and each block arrives once, so SessionMarkdown fades it
// in. A reply whose text ended shows all of it.
//
// A reply that the host stops streaming stays until the transcript has it.
// The host drops it when the agent's next message starts or the turn ends, a
// moment before the transcript's copy comes: the thread would get shorter for
// that moment, and the browser would move the reader's place, to the end or
// far above it.
import { useEffect, useState } from "react";
import type { SessionItem } from "../../data/session-store";

/** A reply from the host: the text that has streamed, and whether it ended. */
export interface Streaming {
  id: string;
  text: string;
  ended?: boolean;
}

/** A reply that the thread shows after the transcript's items; `settled`
 * when its text is whole, as the transcript's copy will be. */
export interface StreamedReply {
  id: string;
  at: number;
  text: string;
  settled: boolean;
}

const FENCE_OPEN = /^(?:[ \t]*(?:>|[-*+]|\d+[.)])[ \t]*)*[ \t]*(?:(`{3,})(?!.*`)|(~{3,}))/;
const FENCE_CLOSE = /^(?:[ \t]*>[ \t]?)*[ \t]*(`{3,}|~{3,})[ \t]*$/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const MATH_DOLLAR_OPEN = /^\s*\$\$\s*$/;
const MATH_BRACKET_OPEN = /^\s*\\\[\s*$/;
const MATH_BRACKET_CLOSE = /(?<!\\)(?:\\\\)*\\\]\s*$/;

/** The start of `text` that ends with a finished block, without the blank
 * line after it; empty while the first block is still arriving. */
export function finishedBlocks(text: string) {
  let end = 0;
  // The marker of the code block that is open, such as "```".
  let fence = "";
  let math: "$$" | "\\[" | "" = "";
  for (let at = 0; ;) {
    const next = text.indexOf("\n", at);
    // The last line is still arriving.
    if (next < 0) break;
    const line = text.slice(at, next).replace(/\r$/, "");
    at = next + 1;
    if (fence) {
      const close = FENCE_CLOSE.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) {
        fence = "";
        end = at;
      }
    } else if (math) {
      if (
        (math === "$$" && MATH_DOLLAR_OPEN.test(line)) ||
        (math === "\\[" && MATH_BRACKET_CLOSE.test(line))
      ) {
        math = "";
        end = at;
      }
    } else {
      const open = FENCE_OPEN.exec(line);
      if (open) fence = (open[1] ?? open[2])!;
      else if (MATH_DOLLAR_OPEN.test(line)) math = "$$";
      else if (MATH_BRACKET_OPEN.test(line)) math = "\\[";
      else if (!line.trim() || HEADING.test(line)) end = at;
    }
  }
  return text.slice(0, end).trimEnd();
}

/** How many of the latest items a streamed reply's copy can be among. */
const RECENT = 12;
/** A burst of tools can separate a reply from the latest item. */
const ID_WINDOW = 48;
/** How long a reply that stopped streaming waits for the transcript's copy. */
const KEEP_MS = 10_000;

/** Some hosts give the stream and its saved copy different IDs. Prefer exact
 * IDs. A text match must belong to this turn and to just one stream. */
function savedCopy(
  items: SessionItem[],
  id: string,
  reply: Kept,
  kept: ReadonlyMap<string, Kept>,
  owners: ReadonlyMap<string, string>,
): string | undefined {
  for (let at = Math.max(0, items.length - ID_WINDOW); at < items.length; at++) {
    const item = items[at]!;
    if (item.kind === "agent" && item.id === id) return id;
  }
  const text = reply.text.trim();
  const anchor =
    reply.afterId === undefined ? -1 : items.findLastIndex((item) => item.id === reply.afterId);
  let from = anchor + 1;
  if (anchor < 0) {
    // A stream can connect before history loads. Do not mistake a similar
    // answer to an earlier prompt for the current one.
    from = Math.max(0, items.length - RECENT);
    for (let at = items.length - 1; at >= from; at--) {
      const item = items[at]!;
      if (item.kind === "user" && !item.queued) {
        from = at + 1;
        break;
      }
    }
  }
  for (let at = from; at < items.length; at++) {
    const item = items[at]!;
    if (item.kind !== "agent" || kept.has(item.id)) continue;
    const owner = owners.get(item.id);
    if (owner !== undefined && owner !== id) continue;
    if (item.text.trim().startsWith(text)) return item.id;
  }
  return undefined;
}

/** A newly observed stream may already have a saved copy followed by
 * tools or thoughts. Include the last reply, stopping at a new prompt. */
function beforeReply(items: SessionItem[]) {
  for (let at = items.length - 1; at >= Math.max(0, items.length - ID_WINDOW); at--) {
    const item = items[at]!;
    if (item.kind === "agent") return items[at - 1]?.id;
    if (item.kind === "user" && !item.queued) return item.id;
  }
  return items.at(-1)?.id;
}

interface Kept {
  text: string;
  /** When it shows: after the transcript's latest item. */
  at: number;
  /** Last item known to precede the live reply. */
  afterId?: string;
  /** The host stopped streaming it. */
  stopped?: boolean;
}

type Display = "blocks" | "partial";

interface State {
  display: Display;
  items: SessionItem[];
  streaming: Streaming | undefined;
  /** The replies that streamed, by the host's ID, oldest first. */
  kept: ReadonlyMap<string, Kept>;
  /** Recent saved IDs and the streams they replaced. */
  owners: ReadonlyMap<string, string>;
  shown: StreamedReply[];
}

/** The state for the transcript's `items` and the host's reply; `expired`
 * drops the replies that stopped and still wait. */
function advance(
  state: State | undefined,
  items: SessionItem[],
  streaming: Streaming | undefined,
  display: Display,
  expired = false,
): State {
  const live = streaming?.text.trim() ? streaming : undefined;
  const kept = new Map(state?.kept);
  const owners = new Map(state?.owners);
  // The text as it came, so the transcript's copy renders from the same cache entry.
  if (live) {
    const existing = kept.get(live.id);
    kept.set(live.id, {
      text: live.text,
      at: existing?.at ?? items.at(-1)?.at ?? 0,
      afterId: existing ? existing.afterId : beforeReply(items),
    });
  }
  const shown: StreamedReply[] = [];
  for (const [id, reply] of kept) {
    const saved = savedCopy(items, id, reply, kept, owners);
    if (saved !== undefined) {
      owners.set(saved, id);
      if (owners.size > ID_WINDOW) owners.delete(owners.keys().next().value!);
      if (id !== live?.id) kept.delete(id);
      continue;
    }
    if (id !== live?.id) {
      if (expired && reply.stopped) {
        kept.delete(id);
        continue;
      }
      if (!reply.stopped) kept.set(id, { ...reply, stopped: true });
    }
    const settled = id !== live?.id || !!live.ended;
    const text = settled || display === "partial" ? reply.text : finishedBlocks(reply.text);
    if (text) shown.push({ id: `streaming-${id}`, at: reply.at, text, settled });
  }
  const before = state?.shown ?? [];
  const same =
    shown.length === before.length &&
    shown.every(
      (reply, index) =>
        reply.id === before[index]!.id &&
        reply.text === before[index]!.text &&
        reply.settled === before[index]!.settled,
    );
  return { display, items, streaming, kept, owners, shown: same ? before : shown };
}

/**
 * The replies to show after the transcript's `items`: the one that streams
 * now (whole blocks by default), and those that stopped streaming whose copy the
 * transcript does not have yet. The same replies return the same array.
 */
export function useStreamedReplies(
  items: SessionItem[],
  streaming: Streaming | undefined,
  display: Display = "blocks",
): StreamedReply[] {
  const [state, setState] = useState(() => advance(undefined, items, streaming, display));
  // New items or a new reply adjust the state as this renders.
  const current =
    state.items === items &&
    state.display === display &&
    state.streaming?.id === streaming?.id &&
    state.streaming?.text === streaming?.text &&
    state.streaming?.ended === streaming?.ended
      ? state
      : advance(state, items, streaming, display);
  if (current !== state) setState(current);
  // A reply that waits for the transcript leaves after a while, even with
  // nothing else to show.
  const waiting = [...current.kept]
    .filter(([, reply]) => reply.stopped)
    .map(([id]) => id)
    .join(" ");
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(
      () => setState((state) => advance(state, state.items, state.streaming, state.display, true)),
      KEEP_MS,
    );
    return () => clearTimeout(timer);
  }, [waiting]);
  return current.shown;
}

/** `items` with the streamed replies after them. */
export function withStreamedReplies(items: SessionItem[], replies: StreamedReply[]) {
  if (!replies.length) return items;
  return [...items, ...replies.map((reply) => ({ kind: "agent" as const, ...reply }))];
}
