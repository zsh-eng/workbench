/** A paragraph's slice, or a table cell's text, which is its own paragraph. */
const TEXT_SLICE_SELECTOR =
  "p[data-reader-block-id], .reader-table-cell-text[data-reader-block-id]";

function getSlices(page: Element): HTMLElement[] {
  return [
    ...page.querySelectorAll<HTMLElement>(":scope > [data-reader-page-slice]"),
  ];
}

function isSameParagraph(
  slice: HTMLElement | undefined,
  blockId: string,
): slice is HTMLElement {
  return (
    !!slice?.matches(TEXT_SLICE_SELECTOR) &&
    slice.dataset.readerBlockId === blockId
  );
}

/**
 * The pieces of the paragraph at `node` that the spread shows. A paragraph
 * that runs over a page break is the last slice of one page and the first
 * of the next.
 */
export function findParagraphSlices(node: Node): HTMLElement[] {
  const element = node instanceof Element ? node : node.parentElement;
  const slice = element?.closest<HTMLElement>(TEXT_SLICE_SELECTOR);
  const spread = slice?.closest("[data-reader-spread-layer]");
  const blockId = slice?.dataset.readerBlockId;
  if (!slice || !spread || !blockId) return [];

  const pages = [...spread.querySelectorAll("[data-reader-page-content]")].map(
    getSlices,
  );
  const pageIndex = pages.findIndex((slices) => slices.includes(slice));
  if (pageIndex < 0) return [slice];

  const paragraph = [slice];
  for (let index = pageIndex; index > 0; index--) {
    const previous = pages[index - 1]!.at(-1);
    if (
      pages[index]![0] !== paragraph[0] ||
      !isSameParagraph(previous, blockId)
    )
      break;
    paragraph.unshift(previous);
  }
  for (let index = pageIndex; index < pages.length - 1; index++) {
    const next = pages[index + 1]![0];
    if (
      pages[index]!.at(-1) !== paragraph.at(-1) ||
      !isSameParagraph(next, blockId)
    )
      break;
    paragraph.push(next);
  }
  return paragraph;
}

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.data.trim()) nodes.push(node);
  }
  return nodes;
}

/**
 * Selects the whole paragraph around the selection, across inline markup and
 * a page break the spread shows. The page draws each line with a line break,
 * so a browser's own triple-click selects just one line.
 */
export function selectParagraph(selection: Selection): boolean {
  const anchor = selection.anchorNode;
  const slices = anchor ? findParagraphSlices(anchor) : [];
  const first = slices[0] ? textNodes(slices[0])[0] : undefined;
  const last = slices.at(-1) ? textNodes(slices.at(-1)!).at(-1) : undefined;
  if (!first || !last) return false;

  const range = document.createRange();
  range.setStart(first, 0);
  range.setEnd(last, last.length);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

const WORD_CHAR = String.raw`[\p{L}\p{M}\p{N}'’]`;
const WORD_START = new RegExp(`^${WORD_CHAR}+`, "u");
const WORD_BEFORE_HYPHEN = new RegExp(`${WORD_CHAR}+-$`, "u");
/** What a line holds after a point inside the word its hyphen breaks. */
const REST_OF_BROKEN_WORD = new RegExp(`^${WORD_CHAR}*-?$`, "u");
/** What a line holds before a point inside the word it finishes. */
const START_OF_FINISHED_WORD = new RegExp(`^${WORD_CHAR}*$`, "u");
const IS_WORD_CHAR = new RegExp(`^${WORD_CHAR}$`, "u");

type Point = [Node, number];

/** The paragraph's lines in reading order, across a page break the spread shows. */
function paragraphLines(node: Node): HTMLElement[] {
  return findParagraphSlices(node).flatMap((slice) => [
    ...slice.querySelectorAll<HTMLElement>("[data-reader-line]"),
  ]);
}

/** The line's text from its start to a point in it, or from the point on. */
function lineText(
  line: HTMLElement,
  node: Node,
  offset: number,
  side: "before" | "after",
): string {
  const range = document.createRange();
  if (side === "before") {
    range.setStart(line, 0);
    range.setEnd(node, offset);
  } else {
    range.setStart(node, offset);
    range.setEnd(line, line.childNodes.length);
  }
  return range.toString();
}

/** The point `index` characters into the line's text. */
function pointAt(
  line: HTMLElement,
  index: number,
  bias: "start" | "end",
): Point | null {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let passed = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const reaches =
      bias === "start"
        ? index < passed + text.length
        : index <= passed + text.length;
    if (reaches) return [text, index - passed];
    passed += text.length;
  }
  return null;
}

/**
 * Where a selection that ends at `point` ends with the word it stops in
 * made whole, when the line's added hyphen breaks that word. Null when the
 * point is not in such a word.
 */
function endOfBrokenWord(point: Point): Point | null {
  const lines = paragraphLines(point[0]);
  let index = lines.findIndex((line) => line.contains(point[0]));
  if (index < 0) return null;
  // An end at the start of a line is the end of the line before.
  if (index > 0 && !lineText(lines[index]!, ...point, "before")) {
    const before = lines[--index]!;
    const lineEnd = pointAt(before, before.textContent!.length, "end");
    if (!lineEnd) return null;
    point = lineEnd;
  }
  const line = lines[index]!;
  const next = lines[index + 1];
  if (!next || !line.hasAttribute("data-reader-hyphen")) return null;
  const rest = lineText(line, ...point, "after");
  const taken = lineText(line, ...point, "before").replace(/-$/, "");
  if (!REST_OF_BROKEN_WORD.test(rest) || !IS_WORD_CHAR.test(taken.at(-1) ?? ""))
    return null;
  const tail = next.textContent?.match(WORD_START)?.[0].length ?? 0;
  return tail > 0 ? pointAt(next, tail, "end") : null;
}

/** The start's counterpart of `endOfBrokenWord`. */
function startOfBrokenWord(point: Point): Point | null {
  const lines = paragraphLines(point[0]);
  let index = lines.findIndex((line) => line.contains(point[0]));
  if (index < 0) return null;
  // A start at the end of a line is the start of the line after.
  if (index < lines.length - 1 && !lineText(lines[index]!, ...point, "after")) {
    const lineStart = pointAt(lines[++index]!, 0, "start");
    if (!lineStart) return null;
    point = lineStart;
  }
  const line = lines[index]!;
  const previous = lines[index - 1];
  if (!previous?.hasAttribute("data-reader-hyphen")) return null;
  const lead = lineText(line, ...point, "before");
  const rest = lineText(line, ...point, "after");
  if (
    !START_OF_FINISHED_WORD.test(lead) ||
    !IS_WORD_CHAR.test(rest.at(0) ?? "")
  )
    return null;
  const text = previous.textContent ?? "";
  const head = text.match(WORD_BEFORE_HYPHEN)?.[0].length ?? 0;
  return head > 0 ? pointAt(previous, text.length - head, "start") : null;
}

/**
 * Widens the selection to whole words where it stops at a hyphen the page
 * added to break a word over two lines. Each line is drawn on its own, so
 * a long-press or double-click selects only the half under the finger.
 * Returns whether it changed the selection.
 */
export function completeBrokenWords(selection: Selection): boolean {
  if (!selection.rangeCount || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const from = startOfBrokenWord([range.startContainer, range.startOffset]);
  const to = endOfBrokenWord([range.endContainer, range.endOffset]);
  if (!from && !to) return false;
  const start = from ?? [range.startContainer, range.startOffset];
  const end = to ?? [range.endContainer, range.endOffset];
  const backward =
    selection.anchorNode === range.endContainer &&
    selection.anchorOffset === range.endOffset;
  if (backward) selection.setBaseAndExtent(...end, ...start);
  else selection.setBaseAndExtent(...start, ...end);
  return true;
}
