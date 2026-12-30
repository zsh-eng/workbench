/**
 * Layer C behavior for SessionThread: explicit scroll preservation + backward-first find.
 *
 * Core rule: streaming content NEVER auto-scrolls or pins the viewport to the bottom.
 * The viewport stays exactly where the reader left it; off-screen arrivals only
 * increment `unseenBelow` so a quiet "Jump to latest" pill can appear.
 */

/** Offsets are relative to the viewport, so earlier pages can change height. */
export type ReadingPosition =
  | "latest"
  | { id: string; top: number; block?: string; blockTop?: number };
export type ReadingPositions = Map<string, ReadingPosition>;

export function rememberPosition(
  positions: ReadingPositions,
  thread: string,
  value: ReadingPosition,
) {
  positions.delete(thread);
  positions.set(thread, value);
  if (positions.size > 64) positions.delete(positions.keys().next().value!);
}

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface ThreadMatch {
  readonly turnId: string;
  readonly index: number;
}

export interface ScrollAnchorState {
  /** Whether the reader is currently within `BOTTOM_THRESHOLD_PX` of the bottom. */
  readonly atBottom: boolean;
  /** Number of new stream updates appended below while not at bottom. */
  readonly unseenBelow: number;
  /** Last explicitly preserved scrollTop (never forced down by stream appends). */
  readonly lastScrollTop: number;
  /** Backward-first search state (searches from the latest turn upward by default). */
  readonly findOpen: boolean;
  readonly findQuery: string;
  /** Each explicit Find gesture has its own destination, including Enter
   * on a single match. New output can renumber it but cannot select it. */
  readonly findTarget?: { readonly turnId: string };
}

export const BOTTOM_THRESHOLD_PX = 36;

export function isNearBottom(metrics: ScrollMetrics): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= BOTTOM_THRESHOLD_PX;
}

export function createScrollAnchorState(): ScrollAnchorState {
  return {
    atBottom: true,
    unseenBelow: 0,
    lastScrollTop: 0,
    findOpen: false,
    findQuery: "",
  };
}

export type ScrollAnchorAction =
  | { type: "user-scroll"; metrics: ScrollMetrics }
  | { type: "stream-appended"; metrics: ScrollMetrics }
  | { type: "jump-to-bottom"; scrollTop: number }
  | { type: "open-find" }
  | { type: "close-find" }
  | { type: "set-find-query"; query: string; first?: string }
  | { type: "step-match"; direction: "older" | "newer"; matches: readonly ThreadMatch[] };

/**
 * Pure reducer. Notice `stream-appended` NEVER requests a scroll jump — it only
 * updates `atBottom` and increments `unseenBelow` when the reader is above the tail.
 */
export function scrollAnchorReducer(
  state: ScrollAnchorState,
  action: ScrollAnchorAction,
): ScrollAnchorState {
  switch (action.type) {
    case "user-scroll": {
      const atBottom = isNearBottom(action.metrics);
      return {
        ...state,
        atBottom,
        lastScrollTop: action.metrics.scrollTop,
        unseenBelow: atBottom ? 0 : state.unseenBelow,
      };
    }
    case "stream-appended": {
      const atBottom = isNearBottom(action.metrics);
      return {
        ...state,
        atBottom,
        unseenBelow: atBottom ? 0 : state.unseenBelow + 1,
      };
    }
    case "jump-to-bottom":
      return {
        ...state,
        atBottom: true,
        unseenBelow: 0,
        lastScrollTop: action.scrollTop,
      };
    case "open-find":
      return { ...state, findOpen: true };
    case "close-find":
      return { ...state, findOpen: false, findQuery: "", findTarget: undefined };
    case "set-find-query":
      return {
        ...state,
        findQuery: action.query,
        findTarget: action.first ? { turnId: action.first } : undefined,
      };
    case "step-match": {
      const { matches, direction } = action;
      if (!matches.length) return state;
      const current = matches.findIndex((m) => m.turnId === state.findTarget?.turnId);
      // A result may have arrived since a search with no matches. Enter
      // chooses it explicitly. Shift+Enter starts at the opposite end.
      const delta = direction === "older" ? 1 : -1;
      const next =
        ((current < 0 && delta < 0 ? 0 : current) + delta + matches.length) % matches.length;
      return { ...state, findTarget: { turnId: matches[next]!.turnId } };
    }
  }
}

/**
 * Finds turns matching `query` ordered from the bottom (newest) upward so
 * pressing Enter in Find steps backward through the conversation by default.
 */
export function findMatchesBackward(
  items: readonly { readonly id: string; readonly text: string }[],
  query: string,
): readonly ThreadMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: ThreadMatch[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.text.toLowerCase().includes(needle)) {
      matches.push({ turnId: item.id, index: i });
    }
  }
  return matches;
}

/** Pure virtual window calculation layered on top of rendered item heights. */
export function computeVirtualWindow(
  heights: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscanPx = 320,
): { startIndex: number; endIndex: number; topSpacer: number; bottomSpacer: number } {
  if (!heights.length) return { startIndex: 0, endIndex: -1, topSpacer: 0, bottomSpacer: 0 };
  const minY = Math.max(0, scrollTop - overscanPx);
  const maxY = scrollTop + viewportHeight + overscanPx;
  let y = 0;
  let startIndex = 0;
  let endIndex = heights.length - 1;
  let topSpacer = 0;
  let bottomSpacer = 0;
  let foundStart = false;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i]!;
    const nextY = y + h;
    if (!foundStart && nextY >= minY) {
      startIndex = i;
      topSpacer = y;
      foundStart = true;
    }
    if (foundStart && y > maxY) {
      endIndex = i - 1;
      break;
    }
    y = nextY;
  }
  if (!foundStart) {
    startIndex = Math.max(0, heights.length - 1);
    endIndex = startIndex;
    topSpacer = Math.max(0, y - (heights[startIndex] ?? 0));
  }
  let totalHeight = 0;
  for (const h of heights) totalHeight += h;
  let visibleHeight = 0;
  for (let i = startIndex; i <= endIndex; i++) visibleHeight += heights[i] ?? 0;
  bottomSpacer = Math.max(0, totalHeight - topSpacer - visibleHeight);
  return { startIndex, endIndex, topSpacer, bottomSpacer };
}
