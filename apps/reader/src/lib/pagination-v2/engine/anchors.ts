// Anchor helpers for the pagination engine: resolve between content anchors,
// pages, and fragment targets without owning any engine state directly.
import {
  textSlicesOf,
  type Block,
  type Page,
  type PageSlice,
  type PreparedBlock,
  type PreparedTextBlock,
  type TextBlock,
  type TextCursorOffset,
} from "../shared/types";
import type { ContentAnchor } from "../types";
import {
  blockOffsetToCursor,
  findPreparedTextBlock,
  resolveAnchorToBlockOffset,
} from "./highlight-selection";

function compareOffsets(a: TextCursorOffset, b: TextCursorOffset): number {
  if (a.itemIndex !== b.itemIndex) return a.itemIndex < b.itemIndex ? -1 : 1;
  if (a.segmentIndex !== b.segmentIndex) {
    return a.segmentIndex < b.segmentIndex ? -1 : 1;
  }
  if (a.graphemeIndex !== b.graphemeIndex) {
    return a.graphemeIndex < b.graphemeIndex ? -1 : 1;
  }
  return 0;
}

function resolveFirstTextAnchor(
  chapterIndex: number,
  block: PreparedTextBlock,
): ContentAnchor | null {
  // "Start of block" means the first prepared text item, which is the same
  // ownership boundary the parser used when normalizing fragment targets.
  for (let itemIndex = 0; itemIndex < block.items.length; itemIndex++) {
    const item = block.items[itemIndex];
    if (!item) continue;

    return {
      type: "text",
      chapterIndex,
      blockId: block.id,
      offset: {
        itemIndex,
        segmentIndex: 0,
        graphemeIndex: 0,
      },
    };
  }

  return null;
}

function resolveTextItemTargetAnchor(
  chapterIndex: number,
  block: PreparedTextBlock,
  targetId: string,
): ContentAnchor | null {
  // Item-owned targets are already attached to the nearest renderable text
  // run during parse, so resolving them is just "jump to the start of that
  // prepared text item".
  for (let itemIndex = 0; itemIndex < block.items.length; itemIndex++) {
    const item = block.items[itemIndex];
    if (item?.targetIds?.includes(targetId)) {
      return {
        type: "text",
        chapterIndex,
        blockId: block.id,
        offset: {
          itemIndex,
          segmentIndex: 0,
          graphemeIndex: 0,
        },
      };
    }
  }

  return null;
}

/** Lazily indexed blockId -> sorted local page indices per chapter Pages array. */
const blockPagesCache = new WeakMap<Page[], Map<string, number[]>>();

function getBlockPagesIndex(pages: Page[]): Map<string, number[]> {
  let index = blockPagesCache.get(pages);
  if (index) return index;

  index = new Map<string, number[]>();
  const record = (blockId: string, pageIndex: number) => {
    const list = index!.get(blockId);
    if (!list) {
      index!.set(blockId, [pageIndex]);
    } else if (list[list.length - 1] !== pageIndex) {
      list.push(pageIndex);
    }
  };

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page) continue;
    for (const slice of page.slices) {
      record(slice.blockId, i);
      if (slice.type === "table") {
        for (const row of slice.rows) {
          if (row.repeated) continue;
          for (const cell of row.cells) {
            record(cell.slice.blockId, i);
          }
        }
      }
    }
  }

  blockPagesCache.set(pages, index);
  return index;
}

/** A missing block falls back to the start of a chapter for ordinary
 * navigation. A checkpoint can use its chapter percentage instead. */
export function hasAnchorBlock(pagesByChapter: (Page[] | null)[], anchor: ContentAnchor) {
  const pages = pagesByChapter[anchor.chapterIndex];
  return !!pages && getBlockPagesIndex(pages).has(anchor.blockId);
}

export function resolveAnchorToPage(
  pagesByChapter: (Page[] | null)[],
  anchor: ContentAnchor,
): { chapterIndex: number; localPageIndex: number } | null {
  const pages = pagesByChapter[anchor.chapterIndex];
  if (!pages) return null;

  const { blockId } = anchor;
  const candidatePages = getBlockPagesIndex(pages).get(blockId);
  if (!candidatePages || candidatePages.length === 0) {
    return { chapterIndex: anchor.chapterIndex, localPageIndex: 0 };
  }

  if (anchor.type === "block") {
    return {
      chapterIndex: anchor.chapterIndex,
      localPageIndex: candidatePages[0]!,
    };
  }

  const { offset: anchorOffset } = anchor;
  const firstBlockPage = candidatePages[0]!;
  let nearestPrecedingPage: number | null = null;
  let nearestPrecedingEnd: TextCursorOffset | null = null;

  for (let c = 0; c < candidatePages.length; c++) {
    const i = candidatePages[c]!;
    const page = pages[i];
    if (!page) continue;
    // Table cells are text slices inside the table's slice.
    for (const slice of textSlicesOf(page.slices)) {
      if (slice.blockId !== blockId) continue;
      for (const line of slice.lines) {
        const { startOffset, endOffset } = line;
        if (!startOffset || !endOffset) continue;

        const startCmp = compareOffsets(startOffset, anchorOffset);
        const endCmp = compareOffsets(anchorOffset, endOffset);
        if (startCmp <= 0 && endCmp < 0) {
          return { chapterIndex: anchor.chapterIndex, localPageIndex: i };
        }

        if (compareOffsets(endOffset, anchorOffset) <= 0) {
          if (!nearestPrecedingEnd || compareOffsets(endOffset, nearestPrecedingEnd) > 0) {
            nearestPrecedingEnd = endOffset;
            nearestPrecedingPage = i;
          }
        }
      }
    }
  }

  if (nearestPrecedingPage !== null) {
    return {
      chapterIndex: anchor.chapterIndex,
      localPageIndex: nearestPrecedingPage,
    };
  }
  return {
    chapterIndex: anchor.chapterIndex,
    localPageIndex: firstBlockPage,
  };
}

/** A grid cell's or caption's id: the table's id and the cell's number. */
const TABLE_PART_ID = /^(.+)-(?:c(\d+)|caption)$/;

/** Each chapter's blocks by id; the engine replaces a chapter's array. */
const blocksById = new WeakMap<readonly Block[], Map<string, Block>>();

function indexBlocks(blocks: readonly Block[]): Map<string, Block> {
  let byId = blocksById.get(blocks);
  if (!byId) {
    byId = new Map(blocks.map((block) => [block.id, block]));
    blocksById.set(blocks, byId);
  }
  return byId;
}

/**
 * A reading place saved while its chapter read tables the other way
 * (docs/0005-tables.md), as a place in the chapter's blocks now. Grid and
 * Paragraph give a table the same id. A place in grid cell `${id}-c${n}`
 * goes to that cell's start in the paragraph; a place in the paragraph goes
 * to the cell that holds it. Other anchors stay as they are.
 */
export function readTableAnchor(
  anchor: ContentAnchor,
  blocks: Block[] | null,
  prepared: PreparedBlock[] | null,
  prepareParagraph: (paragraph: TextBlock) => PreparedTextBlock | null,
): ContentAnchor {
  if (!blocks || !prepared) return anchor;
  const { chapterIndex } = anchor;
  const byId = indexBlocks(blocks);
  const block = byId.get(anchor.blockId);

  if (!block) {
    const part = TABLE_PART_ID.exec(anchor.blockId);
    const paragraph = part ? byId.get(part[1]!) : undefined;
    if (!part || paragraph?.type !== "text" || !paragraph.tableCellStarts) return anchor;
    // A caption starts the table's text.
    const start = part[2] ? paragraph.tableCellStarts[Number(part[2])] : 0;
    const preparedParagraph = findPreparedTextBlock(prepared, paragraph.id);
    const offset =
      start !== undefined && preparedParagraph
        ? blockOffsetToCursor(paragraph, preparedParagraph, start)
        : null;
    return offset ? { type: "text", chapterIndex, blockId: paragraph.id, offset } : anchor;
  }

  if (block.type !== "table" || anchor.type !== "text" || !block.paragraph) return anchor;
  const { paragraph } = block;
  const tableStart: ContentAnchor = {
    type: "block",
    chapterIndex,
    blockId: block.id,
  };
  const preparedParagraph = prepareParagraph(paragraph);
  const offset = preparedParagraph
    ? resolveAnchorToBlockOffset(paragraph, preparedParagraph, anchor.offset)
    : null;
  if (offset === null) return tableStart;
  // The last cell with text that starts at or before the place.
  const starts = paragraph.tableCellStarts ?? [];
  for (let n = starts.length - 1; n >= 0; n--) {
    const cell = byId.get(`${block.id}-c${n}`);
    if (cell?.type !== "text" || starts[n]! > offset) continue;
    const preparedCell = findPreparedTextBlock(prepared, cell.id);
    const cursor = preparedCell
      ? blockOffsetToCursor(cell, preparedCell, offset - starts[n]!)
      : null;
    return cursor ? { type: "text", chapterIndex, blockId: cell.id, offset: cursor } : tableStart;
  }
  return tableStart;
}

export function resolveAnchorToGlobalPage(
  pagesByChapter: (Page[] | null)[],
  chapterPageOffsets: number[],
  anchor: ContentAnchor,
): number | null {
  const resolved = resolveAnchorToPage(pagesByChapter, anchor);
  if (!resolved) return null;

  const offset = chapterPageOffsets[resolved.chapterIndex] ?? 0;
  return offset + resolved.localPageIndex + 1;
}

export function pickAnchorForPage(
  pagesByChapter: (Page[] | null)[],
  chapterIndex: number,
  localPageIndex: number,
): ContentAnchor {
  const pages = pagesByChapter[chapterIndex];
  const page = pages?.[localPageIndex];

  if (!page || page.slices.length === 0) {
    return { type: "block", chapterIndex, blockId: "" };
  }

  // Spacers are not meaningful anchors: a spacer's blockId is often shared
  // with the image that follows it (both come from the same block in the
  // source), so anchoring to a spacer causes resolveAnchorToPage to find
  // the wrong page when two slices share the same blockId. A table offers
  // its cells with text on this page; a repeated header belongs to the page
  // where the table starts.
  const anchorableSlices = page.slices.flatMap((slice): PageSlice[] => {
    if (slice.type === "spacer") return [];
    if (slice.type !== "table") return [slice];
    const cells = textSlicesOf([slice]).filter((cell) => cell.lines.length > 0);
    return cells.length > 0 ? cells : [slice];
  });
  const slices = anchorableSlices.length > 0 ? anchorableSlices : page.slices;

  const midSlice = slices[Math.floor(slices.length / 2)];
  if (!midSlice) {
    return { type: "block", chapterIndex, blockId: page.slices[0]!.blockId };
  }

  if (midSlice.type !== "text") {
    return { type: "block", chapterIndex, blockId: midSlice.blockId };
  }

  const midLine = midSlice.lines[Math.floor(midSlice.lines.length / 2)];
  if (midLine?.startOffset) {
    return {
      type: "text",
      chapterIndex,
      blockId: midSlice.blockId,
      offset: { ...midLine.startOffset },
    };
  }

  return { type: "block", chapterIndex, blockId: midSlice.blockId };
}

export function resolveTargetToAnchor(
  preparedByChapter: (PreparedBlock[] | null)[],
  chapterIndex: number,
  targetId: string,
): ContentAnchor | null {
  const prepared = preparedByChapter[chapterIndex];
  if (!prepared) return null;

  // Targets are normalized during parse: by the time they reach the engine,
  // a fragment id belongs either to a block or to a concrete text item.
  // That lets navigation resolve directly to an existing block/text anchor
  // without synthesizing extra zero-width positions at runtime.
  for (const block of prepared) {
    const matchesBlockTarget = block.targetIds?.includes(targetId) ?? false;
    if (matchesBlockTarget) {
      if (block.type === "text") {
        // Block-owned text targets land at the first renderable text item in
        // the block so pagination can reuse the normal text-offset anchor path.
        return resolveFirstTextAnchor(chapterIndex, block);
      }

      if (block.type !== "page-break") {
        return { type: "block", chapterIndex, blockId: block.id };
      }
      continue;
    }

    if (block.type === "text") {
      const textItemTargetAnchor = resolveTextItemTargetAnchor(chapterIndex, block, targetId);
      if (textItemTargetAnchor) return textItemTargetAnchor;
    }
  }

  return null;
}

/** Resolve the first rendered segment of a highlight after text preparation. */
export function resolveHighlightToAnchor(
  prepared: PreparedBlock[],
  chapterIndex: number,
  highlightId: string,
): ContentAnchor | null {
  for (const block of prepared) {
    if (block.type !== "text") continue;
    const itemIndex = block.items.findIndex((item) =>
      item.highlightMarks?.some((mark) => mark.id === highlightId),
    );
    if (itemIndex < 0) continue;
    return {
      type: "text",
      chapterIndex,
      blockId: block.id,
      offset: { itemIndex, segmentIndex: 0, graphemeIndex: 0 },
    };
  }
  return null;
}
