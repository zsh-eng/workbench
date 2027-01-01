import type { PageLine, PreparedInlineItem } from "./types";

/**
 * Work back from the end so a newly shortened line can in turn receive
 * a word. Only move a whole word at ordinary spaces within a single run.
 * Neither line disappears, and the same fragments still own both ends
 * of each link, highlight and inline style.
 */
export function balanceRag(
  items: PreparedInlineItem[],
  lines: PageLine[],
  widths: number[],
  measure: number,
) {
  for (let i = lines.length - 1; i > 0; i--) {
    const last = i === lines.length - 1;
    const above = widths[i - 1]!;
    const below = widths[i]!;
    if (last ? below >= measure * 0.3 : above - below < measure * 0.1) continue;

    const upper = lines[i - 1]!;
    const lower = lines[i]!;
    const left = upper.fragments.at(-1)!;
    const right = lower.fragments[0]!;
    const end = left.anchorEnd;
    const start = right.anchorStart;
    if (
      !end ||
      !start ||
      !left.anchorStart ||
      start.itemIndex !== end.itemIndex ||
      start.segmentIndex !== end.segmentIndex ||
      end.graphemeIndex ||
      start.graphemeIndex
    )
      continue;

    const item = items[end.itemIndex]!;
    if (item.isCode || item.inlineRole) continue;
    const { kinds, widths: advances, segments } = item.prepared;
    const boundary = end.segmentIndex - 1;
    if (kinds[boundary] !== "space") continue;

    // Keep the last line noticeably shorter than the body. Elsewhere,
    // accept a change only if it softens a visible step in the right edge.
    let space = boundary;
    let shorter = above;
    let longer = below;
    while (last ? longer < measure * 0.22 || space === boundary : shorter > longer) {
      let word = space - 1;
      let wordWidth = 0;
      while (word > left.anchorStart.segmentIndex && kinds[word] === "text") {
        wordWidth += advances[word]!;
        word--;
      }
      if (kinds[word] !== "space" || !wordWidth) break;
      const a = shorter - wordWidth - advances[word]!;
      const b = longer + wordWidth + advances[space]!;
      if (a < 0.73 * measure || b > measure) break;
      if (!last && Math.abs(b - a) >= shorter - longer - measure * 0.025) break;
      shorter = a;
      longer = b;
      space = word;
    }
    if (space === boundary) continue;

    const moved = segments.slice(space + 1, end.segmentIndex).join("");
    if (!left.text.endsWith(moved) || left.text.length <= moved.length) continue;
    const offset = { ...end, segmentIndex: space + 1 };
    left.text = left.text.slice(0, -moved.length);
    right.text = moved + right.text;
    left.anchorEnd = upper.endOffset = offset;
    right.anchorStart = lower.startOffset = offset;
    widths[i - 1] = shorter;
    widths[i] = longer;
  }
}
