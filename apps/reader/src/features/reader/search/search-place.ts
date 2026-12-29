import type { ChapterCanonicalText } from "@/lib/pagination-v2";
import { alignSlice, collectTextSliceElements } from "./search-marks";
import { blockRanges } from "./use-search-marks";
import type { SearchStart } from "./search-protocol";

export interface SearchPlace {
  first: SearchStart;
  last: SearchStart;
}

/** Snapshot before a sheet, keyboard, reflow or result preview can move the
 * reader. Use the same canonical coordinates as search marks. Never guess
 * past the start of a chapter when there is no visible text to align. */
export function captureSearchPlace(
  root: HTMLElement | null,
  fallback: SearchStart,
  getText: (index: number) => ChapterCanonicalText | null,
): SearchPlace {
  const empty = { first: fallback, last: { chapterIndex: fallback.chapterIndex, offset: 0 } };
  if (!root) return empty;
  const spread = root.querySelector('[data-reader-spread-layer="current"]') ?? root;
  const pages = spread.matches("[data-reader-chapter-index]")
    ? [spread as HTMLElement]
    : spread.querySelectorAll<HTMLElement>("[data-reader-chapter-index]");
  let first: SearchStart | undefined, last: SearchStart | undefined;
  for (const page of pages) {
    const chapterIndex = Number(page.dataset.readerChapterIndex);
    const text = getText(chapterIndex);
    if (!text) continue;
    const ranges = blockRanges(text);
    const slices = collectTextSliceElements([
      ...page.querySelectorAll<HTMLElement>(
        "[data-reader-page-content] > [data-reader-page-slice], [data-scroll-row-index] > [data-reader-page-slice]",
      ),
    ]);
    for (const { element, blockId } of slices) {
      const rect = element.getBoundingClientRect();
      const block = ranges.get(blockId);
      if (!block || rect.bottom <= 0 || rect.top >= innerHeight) continue;
      // For a spoiler limit, prefer the earliest possible occurrence. A page
      // opening with repeated text need not be the end of a continued block.
      const aligned = alignSlice(
        element,
        text.fullText.slice(block.start, block.end),
        block.start,
        false,
      );
      if (!aligned) continue;
      first ??= { chapterIndex, offset: aligned.start };
      let end = aligned.end;
      // A mounted scroll row can extend past the bottom of the viewport.
      if (rect.bottom > innerHeight) {
        let lo = aligned.start,
          hi = end;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          const range = aligned.rangeFor(aligned.start, mid);
          if (range && range.getBoundingClientRect().bottom <= innerHeight) lo = mid;
          else hi = mid - 1;
        }
        end = lo;
      }
      if (end > aligned.start) last = { chapterIndex, offset: end };
    }
  }
  return { first: first ?? fallback, last: last ?? empty.last };
}
