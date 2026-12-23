import {
  alignSlice,
  collectTextSliceElements,
  type SliceText,
} from "../search/search-marks";
import type { TextBlockRange } from "./page-break-continuation";

export interface DomPoint {
  node: Node;
  offset: number;
}

export interface ChapterTextSource {
  fullText: string;
  blocks: readonly TextBlockRange[];
}

/**
 * Canonical offsets to DOM positions in a scroll column (or any container
 * of rendered slices), through the same character alignment search marks
 * use. Only mounted rows can be found.
 */
export function createColumnTextPoints(
  container: Element,
  text: ChapterTextSource,
) {
  const blockById = new Map(text.blocks.map((block) => [block.blockId, block]));
  const slices = [
    ...container.querySelectorAll<HTMLElement>(
      "[data-scroll-row-index] > [data-reader-page-slice], [data-reader-page-content] > [data-reader-page-slice]",
    ),
  ];
  const aligned: { slice: SliceText; element: Element }[] = [];
  for (const { element, blockId, startsPage } of collectTextSliceElements(
    slices,
  )) {
    const block = blockById.get(blockId);
    if (!block) continue;
    const result = alignSlice(
      element,
      text.fullText.slice(block.start, block.end),
      block.start,
      startsPage,
    );
    if (result) aligned.push({ slice: result, element });
  }

  return {
    /** A free drag can go past the sentence on the next mounted page. */
    endOfPage(pageIndex: number) {
      for (let i = aligned.length - 1; i >= 0; i--) {
        const { element, slice } = aligned[i]!;
        if (
          element
            .closest("[data-page-index]")
            ?.getAttribute("data-page-index") === String(pageIndex)
        )
          return slice.end;
      }
      return null;
    },
    /** Where the character at `offset` starts. */
    start(offset: number): DomPoint | null {
      for (const { slice } of aligned) {
        if (offset >= slice.end) continue;
        const range = slice.rangeFor(Math.max(offset, slice.start), slice.end);
        if (range)
          return { node: range.startContainer, offset: range.startOffset };
      }
      return null;
    },
    /** Where the character before `offset` ends. */
    end(offset: number): DomPoint | null {
      for (let index = aligned.length - 1; index >= 0; index--) {
        const { slice } = aligned[index]!;
        if (offset <= slice.start) continue;
        const range = slice.rangeFor(slice.start, Math.min(offset, slice.end));
        if (range) return { node: range.endContainer, offset: range.endOffset };
      }
      return null;
    },
  };
}

/** Offsets just after each word of `[from, to)`, in reading order. */
export function wordEnds(fullText: string, from: number, to: number): number[] {
  const ends: number[] = [];
  for (const match of fullText.slice(from, to).matchAll(/\S+/g)) {
    ends.push(from + (match.index ?? 0) + match[0].length);
  }
  return ends;
}
