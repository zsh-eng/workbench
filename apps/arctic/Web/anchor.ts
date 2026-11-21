/**
 * Where a passage is in an article: a quote, its exact text with 48
 * characters on each side, found again by text and context, so it survives a
 * different copy of the article. `start` is only a hint. One copy for the
 * phone's and Mac's script (annotations.ts) and the web app.
 */
export type Quote = {
  exact: string;
  prefix: string;
  suffix: string;
  start: number;
};

/** A website's scripts and styles are text nodes too; they are not article text. */
const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);

export type TextNodes = {
  nodes: { node: Text; start: number }[];
  text: string;
};

/** The root's text, as UTF-16 offsets over its text nodes, as native selection counts. */
export function textOf(root: Element): TextNodes {
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node.nodeType === Node.TEXT_NODE
          ? NodeFilter.FILTER_ACCEPT
          : SKIPPED.has((node as Element).tagName.toUpperCase())
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    },
  );
  const nodes: TextNodes["nodes"] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: text.length });
    text += node.textContent;
  }
  return { nodes, text };
}

export function rangeAt(
  root: Element,
  { nodes }: TextNodes,
  start: number,
  end: number,
): Range | null {
  const first = nodes.find((item) => item.start + item.node.length > start);
  const last = nodes.find((item) => item.start + item.node.length >= end);
  if (!first || !last) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}

/** The text offset of a range's start, counted as `textOf` counts. */
export function offsetOf({ nodes }: TextNodes, range: Range): number {
  for (const item of nodes) {
    if (item.node === range.startContainer)
      return item.start + range.startOffset;
    if (range.comparePoint(item.node, item.node.length) >= 0) return item.start;
  }
  const last = nodes.at(-1);
  return last ? last.start + last.node.length : 0;
}

const bare = (value: string) => value.replace(/\s+/g, "");

/** Where a quote is in the text, or -1 when it is missing or ambiguous. */
export function locate(text: string, quote: Quote): number {
  if (!quote.exact) return -1;
  const end = (index: number) => index + quote.exact.length;
  const inContext = (index: number) =>
    (!quote.prefix || text.slice(0, index).endsWith(quote.prefix)) &&
    (!quote.suffix || text.slice(end(index)).startsWith(quote.suffix));
  if (
    text.slice(quote.start, end(quote.start)) === quote.exact &&
    inContext(quote.start)
  )
    return quote.start;
  const matches: number[] = [];
  for (
    let index = text.indexOf(quote.exact);
    index >= 0;
    index = text.indexOf(quote.exact, index + 1)
  )
    matches.push(index);
  const contextual = matches.filter(inContext);
  if (contextual.length === 1) return contextual[0]!;
  // Reader and a website share words, not the text between blocks: a site's
  // advertisement can change one side of the context. Score each side on
  // nearby text without spaces; only a single best candidate is used.
  const before = bare(quote.prefix ?? "").slice(-16);
  const after = bare(quote.suffix ?? "").slice(0, 16);
  if (matches.length > 1 && (before || after)) {
    const scores = matches.map(
      (index) =>
        (before &&
        bare(text.slice(Math.max(0, index - 160), index)).endsWith(before)
          ? 1
          : 0) +
        (after &&
        bare(text.slice(end(index), end(index) + 160)).startsWith(after)
          ? 1
          : 0),
    );
    const best = Math.max(...scores);
    if (best > 0 && scores.indexOf(best) === scores.lastIndexOf(best))
      return matches[scores.indexOf(best)]!;
  }
  // A unique quote remains safe after nearby prose changes. An ambiguous one
  // stays in Notes rather than marking the wrong passage.
  return matches.length === 1 ? matches[0]! : -1;
}

/** The quote of a selection inside the root, or null outside it or when blank. */
export function quoteOf(root: Element, range: Range): Quote | null {
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const exact = range.toString();
  if (!exact.trim()) return null;
  const content = textOf(root);
  const start = offsetOf(content, range);
  return {
    exact,
    start,
    prefix: content.text.slice(Math.max(0, start - 48), start),
    suffix: content.text.slice(start + exact.length, start + exact.length + 48),
  };
}

/** A quote's range in the text, or null when it is missing or ambiguous. */
export function find(root: Element, content: TextNodes, quote: Quote) {
  const start = locate(content.text, quote);
  return start < 0
    ? null
    : rangeAt(root, content, start, start + quote.exact.length);
}
