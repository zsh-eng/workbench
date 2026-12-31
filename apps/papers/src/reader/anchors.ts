import type { Mark } from "../model";
import { getTextOffset } from "@zsh-eng/text-highlighter";
export type Interval = { start: number; end: number };

// Map normalized characters back to the source UTF-16 offsets. Match ligatures,
// soft hyphens and line breaks without rewriting the saved or displayed quote.
export function fold(value: string) {
  const offsets: number[] = [];
  let text = "";
  for (let i = 0; i < value.length;) {
    const point = String.fromCodePoint(value.codePointAt(i)!);
    const s = point
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]/gu, "");
    for (let j = 0; j < s.length; j++) offsets.push(i);
    text += s;
    i += point.length;
  }
  offsets.push(value.length);
  return { text, offsets };
}
function sourceRange(value: string, offsets: number[], at: number, length: number): Interval {
  const start = offsets[at],
    last = offsets[at + length - 1];
  return { start, end: last + String.fromCodePoint(value.codePointAt(last)!).length };
}
export function locate(value: string) {
  let folded: ReturnType<typeof fold> | undefined;
  return ({ quote, article }: Pick<Mark, "quote" | "article">): Interval | undefined => {
    if (!quote.trim()) return;
    if (article && article.start >= 0 && article.end <= value.length) {
      const saved = value.slice(article.start, article.end);
      if (saved === quote) return article;
      // Legacy Papers stripped outer whitespace from selectedText but
      // retained the original DOM offsets. Those offsets can disambiguate
      // short quotations that appear several times.
      if (saved.trim() === quote.trim()) {
        const start = article.start + saved.indexOf(quote.trim());
        return { start, end: start + quote.trim().length };
      }
    }
    const index = value.indexOf(quote);
    if (index >= 0) {
      const another = value.indexOf(quote, index + 1);
      if (another === -1 && (quote.trim().length >= 8 || article))
        return { start: index, end: index + quote.length };
      if (article && (article.before || article.after)) {
        const context = (article.before ?? "") + quote + (article.after ?? "");
        const at = value.indexOf(context);
        if (at >= 0 && value.lastIndexOf(context) === at) {
          const start = at + (article.before?.length ?? 0);
          return { start, end: start + quote.length };
        }
      }
      return;
    }
    const q = fold(quote).text;
    if (q.length < 12) return;
    folded ??= fold(value);
    const at = folded.text.indexOf(q);
    if (at < 0 || folded.text.lastIndexOf(q) !== at) return;
    return sourceRange(value, folded.offsets, at, q.length);
  };
}

function phrase(quote: string, before: string, after: string) {
  // A space or sentence-ending period alone cannot reliably identify a passage.
  const useful = (before + after).replace(/[^\p{L}\p{N}]/gu, "").length >= 3;
  return { quote, context: useful ? before + quote + after : "", prefix: before.length };
}

function occurrence(text: string, { quote, context, prefix }: ReturnType<typeof phrase>) {
  const first = text.indexOf(quote);
  if (first < 0) return;
  const around = context ? text.indexOf(context) : -1;
  const contextual = around >= 0;
  const at = contextual ? around : first;
  // Count a second occurrence even when it overlaps the first.
  const tied = text.indexOf(contextual ? context : quote, at + 1) >= 0;
  return { start: contextual ? at + prefix : at, tied, contextual };
}

// Article offsets never address a PDF page. Compare the best evidence across
// all occurrences, including duplicates on a single page. A tie can be broken
// only by a stronger match, never by a later page with one occurrence.
export async function locatePdf(
  { quote, article }: Pick<Mark, "quote" | "article">,
  pages: number,
  read: (page: number) => Promise<string>,
  active: () => boolean,
) {
  if (quote.trim().length < 8 || !/[\p{L}\p{N}]/u.test(quote)) return;
  const before = article?.before ?? "";
  const after = article?.after ?? "";
  const exact = phrase(quote, before, after);
  const normalized = phrase(fold(quote).text, fold(before).text, fold(after).text);
  const canFold = normalized.quote.length >= 12;
  const strongest = exact.context ? 4 : canFold && normalized.context ? 3 : 2;
  let best = 0;
  let unique: { page: number; offsets: Interval } | undefined;
  for (let page = 1; page <= pages; page++) {
    if (!active()) return;
    const value = await read(page);
    if (!active()) return;
    let hit = occurrence(value, exact);
    let mapped: ReturnType<typeof fold> | undefined;
    // A bare literal in an abstract must not hide the same phrase with
    // the saved context in the body, even when they share a PDF page.
    const needContext = normalized.context && best <= 3 && !hit?.contextual;
    if (canFold && (needContext || (!hit && best <= 1))) {
      const folded = fold(value);
      const candidate = occurrence(folded.text, normalized);
      if (candidate && (!hit || candidate.contextual)) {
        mapped = folded;
        hit = candidate;
      }
    }
    if (!hit) continue;
    // Complete context first. Prefer literal text within each class.
    const rank = (hit.contextual ? 2 : 0) + (mapped ? 1 : 2);
    if (rank < best) continue;
    if (hit.tied || rank === best) {
      if (rank === strongest) return;
      unique = undefined;
    } else {
      const offsets = mapped
        ? sourceRange(value, mapped.offsets, hit.start, normalized.quote.length)
        : { start: hit.start, end: hit.start + quote.length };
      unique = { page, offsets };
    }
    best = rank;
  }
  return unique;
}

export function matches(value: string, query: string, limit = 5000) {
  const needle = query
    .trim()
    .replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  if (!needle) return [];
  const result: Interval[] = [];
  for (const match of value.matchAll(new RegExp(needle, "giu"))) {
    result.push({ start: match.index, end: match.index + match[0].length });
    if (result.length === limit) break;
  }
  return result;
}
export function selected(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  const start = getTextOffset(root, range.startContainer, range.startOffset);
  const end = getTextOffset(root, range.endContainer, range.endOffset);
  const text = root.textContent ?? "";
  const quote = text.slice(start, end);
  if (!quote.trim()) return;
  const rect = range.getBoundingClientRect();
  return {
    quote,
    article: {
      start,
      end,
      before: text.slice(Math.max(0, start - 44), start),
      after: text.slice(end, end + 44),
    },
    anchors: [],
    x: rect.x + rect.width / 2,
    y: rect.y,
    clear: () => selection.removeAllRanges(),
  };
}
// Matches are ordered and non-overlapping. Advance one text walker through
// the whole document instead of walking back from the beginning for each hit.
export function results(root: HTMLElement, query: string) {
  if (!query.trim()) return [];
  const intervals = matches(root.textContent ?? "", query);
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  let offset = 0;
  const ranges: Range[] = [];
  for (const { start, end } of intervals) {
    while (node && offset + node.length <= start) {
      offset += node.length;
      node = walker.nextNode() as Text | null;
    }
    if (!node) break;
    const range = root.ownerDocument.createRange();
    range.setStart(node, start - offset);
    while (node && offset + node.length < end) {
      offset += node.length;
      node = walker.nextNode() as Text | null;
    }
    if (!node) break;
    range.setEnd(node, end - offset);
    ranges.push(range);
  }
  return ranges;
}
export function showMatches(ranges: Range[], active: number) {
  if (typeof CSS === "undefined" || !CSS.highlights) return;
  CSS.highlights.set("find-result", new Highlight(...ranges));
  CSS.highlights.set("find-current", new Highlight(...(ranges[active] ? [ranges[active]] : [])));
}
export function clearMatches() {
  CSS.highlights?.delete("find-result");
  CSS.highlights?.delete("find-current");
}

/** Reuse Zotero's paragraph anchors only in their own saved web page.
 * Select one simple descendant path. Never run arbitrary selectors or
 * trust an offset whose text disagrees with the original quote. */
export function snapshotAnchor(
  root: HTMLElement,
  mark: Mark,
): { block?: HTMLElement; offsets?: Interval } | undefined {
  if (!mark.originalPosition || mark.origin?.app !== "Zotero" || mark.anchors.length) return;
  try {
    const spec = JSON.parse(mark.originalPosition);
    if (spec?.type !== "CssSelector" || typeof spec.value !== "string" || spec.value.length > 512)
      return;
    const parts: string[] = spec.value.split(/\s*>\s*/);
    if (
      parts.length > 24 ||
      !parts.every((s) => /^[a-z][a-z0-9-]*(?::nth-child\([0-9]{1,6}\))?$/i.test(s))
    )
      return;
    const nodes = root.querySelectorAll<HTMLElement>(parts.join(" > "));
    if (nodes.length !== 1) return;
    const block = nodes[0],
      range = spec.refinedBy;
    if (!mark.quote && mark.kind === "note") return { block };
    if (
      !mark.quote ||
      range?.type !== "TextPositionSelector" ||
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < 0 ||
      range.end > block.textContent.length ||
      block.textContent.slice(range.start, range.end) !== mark.quote
    )
      return;
    const base = getTextOffset(root, block, 0);
    return { offsets: { start: base + range.start, end: base + range.end } };
  } catch {
    return;
  }
}
