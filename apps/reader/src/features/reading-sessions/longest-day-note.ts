/**
 * Where the Sessions chart's "Your longest day" note goes. The hand points
 * at the longest bar from beside it, a little below its top, on a side
 * where the other bars leave room for the hand and the words. Where bars
 * as tall stand on both sides, the hand moves above the bar and turns to
 * point down at its top. The hand and the words never cover a bar or leave
 * the chart; with no such place, there is no note.
 *
 * Lengths are CSS pixels from the top left of the bars, y down.
 */

/**
 * PenMark's manicule in its viewBox ("36 108 352 200"), measured from its
 * path with the nib's offsets and a 7-unit round stroke. The drawing points
 * right; the fingertip is the ink's right end.
 */
const MANICULE = {
  left: 36,
  top: 108,
  width: 352,
  tip: { x: 375.8, y: 168.2 },
  /** The ink's box, upright. */
  ink: { left: 48.1, top: 124.6, bottom: 291.1 },
  /**
   * The ink's reach from the tip when turned TURN° clockwise: behind and up
   * are the hand, ahead and down only the finger's round end.
   */
  turned: { behind: 326.9, ahead: 3.2, up: 227.6, down: 5.7 },
} as const;

/** The turn, in degrees, when the hand points down at the bar. */
const TURN = 40;
/** From the fingertip to the bar's side. */
const GAP = 4;
/** The fingertip below the bar's top, so it points at the bar. */
const DROP = 6;
/** The fingertip above the bar's top, when the hand points down. */
const LIFT = 4;
/** From the hand to the words. */
const WORDS_GAP = 6;
/** The least space between the note and a bar below it. */
const CLEAR = 2;

export interface ChartColumn {
  left: number;
  right: number;
  /** The bar's top, or null on a day without reading. */
  top: number | null;
}

export interface NoteLayout {
  /** The bars' width. */
  width: number;
  /** The room above the bars that is still the chart's. */
  band: number;
  columns: ChartColumn[];
  longest: number;
  /** The hand's width. */
  hand: number;
  words: { line: number; oneLine: number; twoLines: number };
}

export interface NotePlacement {
  turned: boolean;
  /** The hand's box before its transform, and the transform. */
  hand: {
    left: number;
    top: number;
    width: number;
    transformOrigin: string;
    transform: string | undefined;
  };
  words: {
    lines: 1 | 2;
    top: number;
    /** From the bars' left edge, or from their right edge for words that end at the hand. */
    left?: number;
    right?: number;
  };
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** In the chart, and clear of every bar below it. */
function fits(box: Box, layout: NoteLayout): boolean {
  if (box.left < 0 || box.right > layout.width || box.top < -layout.band)
    return false;
  return layout.columns.every(
    (column) =>
      column.top === null ||
      column.right <= box.left ||
      column.left >= box.right ||
      box.bottom <= column.top - CLEAR,
  );
}

/**
 * One place for the note. `side` is where the hand is: on the left it
 * points right, as drawn, and on the right it is mirrored.
 */
function place(
  layout: NoteLayout,
  side: "left" | "right",
  turned: boolean,
  lines: 1 | 2,
): NotePlacement | null {
  const bar = layout.columns[layout.longest];
  if (!bar || bar.top === null) return null;
  const scale = layout.hand / MANICULE.width;
  const mirrored = side === "right";
  const tip = turned
    ? { x: (bar.left + bar.right) / 2, y: bar.top - LIFT }
    : { x: mirrored ? bar.right + GAP : bar.left - GAP, y: bar.top + DROP };
  const reach = turned
    ? MANICULE.turned
    : {
        behind: MANICULE.tip.x - MANICULE.ink.left,
        ahead: 0,
        up: MANICULE.tip.y - MANICULE.ink.top,
        down: MANICULE.ink.bottom - MANICULE.tip.y,
      };
  const ink: Box = {
    left: tip.x - (mirrored ? reach.ahead : reach.behind) * scale,
    right: tip.x + (mirrored ? reach.behind : reach.ahead) * scale,
    top: tip.y - reach.up * scale,
    bottom: tip.y + reach.down * scale,
  };
  if (!fits(ink, layout)) return null;

  // The words sit level with the hand, on its far side. Over taller bars
  // they rise, while they are still beside the hand.
  const width = lines === 1 ? layout.words.oneLine : layout.words.twoLines;
  const height = lines * layout.words.line;
  const left = mirrored ? ink.right + WORDS_GAP : ink.left - WORDS_GAP - width;
  const right = left + width;
  let bottom = (ink.top + ink.bottom + height) / 2;
  for (const column of layout.columns)
    if (column.top !== null && column.right > left && column.left < right)
      bottom = Math.min(bottom, column.top - CLEAR);
  if (bottom < ink.top + layout.words.line / 2) return null;
  if (!fits({ left, right, top: bottom - height, bottom }, layout)) return null;

  // The tip stays put as the hand turns or mirrors.
  const origin = {
    x: (MANICULE.tip.x - MANICULE.left) * scale,
    y: (MANICULE.tip.y - MANICULE.top) * scale,
  };
  const transform = [mirrored && "scaleX(-1)", turned && `rotate(${TURN}deg)`]
    .filter(Boolean)
    .join(" ");
  return {
    turned,
    hand: {
      left: tip.x - origin.x,
      top: tip.y - origin.y,
      width: layout.hand,
      transformOrigin: `${origin.x}px ${origin.y}px`,
      transform: transform || undefined,
    },
    words: {
      lines,
      top: bottom - height,
      ...(mirrored ? { left } : { right: layout.width - right }),
    },
  };
}

/**
 * Beside the bar first, then above it, turned. The side with more room
 * comes first, and one line of words before two.
 */
export function placeLongestDayNote(layout: NoteLayout): NotePlacement | null {
  const bar = layout.columns[layout.longest];
  if (!bar) return null;
  const roomier =
    bar.left > layout.width - bar.right
      ? (["left", "right"] as const)
      : (["right", "left"] as const);
  for (const turned of [false, true])
    for (const lines of [1, 2] as const)
      for (const side of roomier) {
        const placement = place(layout, side, turned, lines);
        if (placement) return placement;
      }
  return null;
}
