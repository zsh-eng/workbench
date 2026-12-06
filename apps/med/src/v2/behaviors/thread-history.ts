/**
 * The Back and Forward arrows: the threads that were shown, oldest first, and
 * which of them shows now. No React or DOM.
 */

export interface ThreadHistoryState {
  readonly stack: readonly string[];
  /** The place of the shown thread in `stack`; -1 before the first. */
  readonly index: number;
}

export const THREAD_HISTORY_LIMIT = 32;

export const emptyThreadHistory: ThreadHistoryState = { stack: [], index: -1 };

/** A thread shows: it goes after the current place, and the places after that go. */
export function visitThread(state: ThreadHistoryState, id: string): ThreadHistoryState {
  if (state.stack[state.index] === id) return state;
  const stack = [...state.stack.slice(0, state.index + 1), id].slice(-THREAD_HISTORY_LIMIT);
  return { stack, index: stack.length - 1 };
}

/** Takes out the threads that are gone, so that an arrow never goes to one. */
export function pruneThreadHistory(
  state: ThreadHistoryState,
  live: ReadonlySet<string>,
): ThreadHistoryState {
  const stack: string[] = [];
  let index = -1;
  state.stack.forEach((id, at) => {
    // Two places of one thread meet when the thread between them goes.
    if (live.has(id) && stack.at(-1) !== id) stack.push(id);
    if (at === state.index) index = stack.length - 1;
  });
  return stack.length === state.stack.length ? state : { stack, index };
}

/**
 * The history once `threadId` shows. `live` is the threads that an arrow can
 * go to; null while the list is unknown, and then no place goes. The result
 * is stable: the same input again gives the state back unchanged.
 */
export function syncThreadHistory(
  state: ThreadHistoryState,
  threadId: string | undefined,
  live: ReadonlySet<string> | null,
): ThreadHistoryState {
  const pruned = live ? pruneThreadHistory(state, live) : state;
  // A shown thread that is not live gets no place: the next sync would take it out again.
  if (threadId === undefined || (live && !live.has(threadId))) return pruned;
  return visitThread(pruned, threadId);
}

/** Where an arrow goes: the new history and the thread to show. Null at an end. */
export function stepThreadHistory(
  state: ThreadHistoryState,
  delta: -1 | 1,
): { state: ThreadHistoryState; target: string } | null {
  const index = state.index + delta;
  const target = index >= 0 ? state.stack[index] : undefined;
  return target === undefined ? null : { state: { stack: state.stack, index }, target };
}
