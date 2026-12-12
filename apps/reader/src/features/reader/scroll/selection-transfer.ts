import {
  CONTENT_ANCHOR_BLOCK_ID_ATTR,
  CONTENT_ANCHOR_END_ATTR,
  CONTENT_ANCHOR_START_ATTR,
} from "@/lib/pagination-v2/content-anchor-dom";
import { resolveBoundaryFragmentElement } from "@/lib/pagination-v2/engine/selection-anchors";

/**
 * One selection endpoint, named by the rendered fragment that holds it.
 *
 * Pages and the scroll column render the same line fragments, each tagged
 * with its block and its start and end content offsets. That triple names a
 * fragment in either surface, so a selection made on a page can be selected
 * again in the column.
 */
export interface SelectionPoint {
  blockId: string;
  fragmentStart: string;
  fragmentEnd: string;
  /** Characters into the fragment's text. */
  textOffset: number;
}

export interface SelectionLocators {
  anchor: SelectionPoint;
  focus: SelectionPoint;
}

function capturePoint(
  container: Element,
  node: Node | null,
  offset: number,
  fallbackBias: "forward" | "backward",
): SelectionPoint | null {
  if (!node) return null;
  const resolved = resolveBoundaryFragmentElement(node, offset, fallbackBias);
  if (!resolved || !container.contains(resolved.fragmentElement)) return null;
  const fragment = resolved.fragmentElement;
  const block = fragment.closest(`[${CONTENT_ANCHOR_BLOCK_ID_ATTR}]`);
  const blockId = block?.getAttribute(CONTENT_ANCHOR_BLOCK_ID_ATTR);
  const fragmentStart = fragment.getAttribute(CONTENT_ANCHOR_START_ATTR);
  const fragmentEnd = fragment.getAttribute(CONTENT_ANCHOR_END_ATTR);
  if (!blockId || !fragmentStart || !fragmentEnd) return null;
  return {
    blockId,
    fragmentStart,
    fragmentEnd,
    textOffset: resolved.localTextOffset,
  };
}

/** Reads a selection inside `container` as fragment locators. */
export function captureSelection(
  container: Element,
  selection: Selection | null,
): SelectionLocators | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  if (
    !selection.anchorNode ||
    !selection.focusNode ||
    !container.contains(selection.anchorNode) ||
    !container.contains(selection.focusNode)
  ) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const anchorIsStart =
    selection.anchorNode === range.startContainer &&
    selection.anchorOffset === range.startOffset;
  const anchor = capturePoint(
    container,
    selection.anchorNode,
    selection.anchorOffset,
    anchorIsStart ? "forward" : "backward",
  );
  const focus = capturePoint(
    container,
    selection.focusNode,
    selection.focusOffset,
    anchorIsStart ? "backward" : "forward",
  );
  return anchor && focus ? { anchor, focus } : null;
}

function resolvePoint(
  container: Element,
  point: SelectionPoint,
): { node: Node; offset: number } | null {
  const selector =
    `[${CONTENT_ANCHOR_BLOCK_ID_ATTR}="${CSS.escape(point.blockId)}"] ` +
    `[${CONTENT_ANCHOR_START_ATTR}="${CSS.escape(point.fragmentStart)}"]` +
    `[${CONTENT_ANCHOR_END_ATTR}="${CSS.escape(point.fragmentEnd)}"]`;
  const fragment = container.querySelector(selector);
  if (!fragment) return null;

  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  let remaining = point.textOffset;
  let last: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    last = text;
    if (remaining <= text.length) return { node: text, offset: remaining };
    remaining -= text.length;
  }
  return last ? { node: last, offset: last.length } : null;
}

/** Selects the same text in `container`. Returns whether it could. */
export function restoreSelection(
  container: Element,
  locators: SelectionLocators,
): boolean {
  const anchor = resolvePoint(container, locators.anchor);
  const focus = resolvePoint(container, locators.focus);
  const selection = window.getSelection();
  if (!anchor || !focus || !selection) return false;
  selection.removeAllRanges();
  selection.setBaseAndExtent(
    anchor.node,
    anchor.offset,
    focus.node,
    focus.offset,
  );
  return !selection.isCollapsed;
}
