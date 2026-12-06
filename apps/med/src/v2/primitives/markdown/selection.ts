// The reader's selection in a page of Markdown, as words that the file has.

/** The elements that end a line of the page's text. */
const LINE = /^(?:P|LI|TR|TD|TH|DIV|PRE|H[1-6]|BLOCKQUOTE|UL|OL|TABLE|SUMMARY|DETAILS|SECTION)$/;

/**
 * The words of a part of the page. What the page draws from something else
 * than its words (a formula, a diagram, the name of a code block's language,
 * the words in place of an image) has `data-md-skip` and is not words: the
 * file's text does not have them at that place.
 */
function wordsOf(node: Node): string {
  if (node instanceof Text) return node.data;
  if (!(node instanceof Element) && !(node instanceof DocumentFragment)) return "";
  if (node instanceof Element) {
    if (node.hasAttribute("data-md-skip")) return "";
    if (node.tagName === "BR") return "\n";
  }
  let words = "";
  for (const child of node.childNodes) words += wordsOf(child);
  return node instanceof Element && LINE.test(node.tagName) ? `${words}\n` : words;
}

/** The block of a node of the page: the element that has the block's lines in the file. */
const blockOf = (node: Node) =>
  (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-md-start]");

export interface PageSelection {
  /** The block's lines in the file, from 1. */
  start: number;
  end: number;
  /** The selected words, and the block's words before them. */
  words: string;
  before: string;
  /** The selection goes on into another block. */
  more: boolean;
}

/** The selection, when it starts in a block of the page and has words. */
export function readPageSelection(): PageSelection | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0).cloneRange();
  const block = blockOf(range.startContainer);
  if (!block) return undefined;
  // A selection of a whole paragraph ends at the start of the next block: that is this block.
  let more = false;
  if (blockOf(range.endContainer) !== block) {
    const rest = range.cloneRange();
    rest.setStartAfter(block);
    more = wordsOf(rest.cloneContents()).trim() !== "";
    range.setEnd(block, block.childNodes.length);
  }
  const words = wordsOf(range.cloneContents());
  if (!words.trim()) return undefined;
  const before = document.createRange();
  before.selectNodeContents(block);
  before.setEnd(range.startContainer, range.startOffset);
  return {
    start: Number(block.dataset.mdStart),
    end: Number(block.dataset.mdEnd),
    words,
    before: wordsOf(before.cloneContents()),
    more,
  };
}
