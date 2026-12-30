import { canonicalURL } from "@workbench/arctic-links";
import { textOf, rangeAt, quoteOf, type Quote } from "@workbench/arctic-web/anchor";

export function address(href: string) {
  const u = new URL(href);
  // Keep identity-bearing fields and their exact spelling, order and duplicates.
  const query = u.search
    .slice(1)
    .split("&")
    .filter((field) => !/^utm_(source|medium|content|term|campaign)=/.test(field));
  u.search = query.join("&");
  return canonicalURL(u.href);
}
const bare = (s: string) => s.replace(/[\s\u00ad]/g, "");
export function match(text: string, quote: Quote) {
  const target = bare(quote.exact);
  if (!target) return null;
  const before = bare(quote.prefix).slice(-16),
    after = bare(quote.suffix).slice(0, 16);
  const flat = bare(text);
  let best = -1,
    selected = -1;
  for (let i = flat.indexOf(target); i >= 0; i = flat.indexOf(target, i + 1)) {
    const score =
      Number(!!before && flat.slice(Math.max(0, i - before.length), i) === before) +
      Number(!!after && flat.startsWith(after, i + target.length));
    if (score > best) {
      selected = i;
      best = score;
    } else if (score === best) selected = -1;
  }
  if (selected < 0 || (!best && target.length < 16)) return null;
  let start = 0,
    count = 0;
  for (let i = 0; i < text.length; i++) {
    if (!bare(text[i]!)) continue;
    if (count === selected) start = i;
    if (++count === selected + target.length) return { start, end: i + 1 };
  }
  return null;
}
export function projectQuote(root: Element, quote: Quote) {
  const content = textOf(root);
  const index = match(content.text, quote);
  if (!index) return null;
  const range = rangeAt(root, content, index.start, index.end);
  return range && quoteOf(root, range);
}

// Only the first heading, and only before prose. Publishers often add
// a site name to the tab title. Keep subtitles and all subsequent sections.
export function duplicateHeading(title: string, heading: string) {
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const label = normalize(heading);
  const full = normalize(title);
  return (
    !!label &&
    (label === full ||
      full.split(/:\s+|\s+[|–—-]\s+/).at(-1) === label ||
      (full.startsWith(label) && /^ [|–—-] [^|–—]+$/.test(full.slice(label.length))))
  );
}
