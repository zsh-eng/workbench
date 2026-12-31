import type { Span } from "./types";

const substitutions: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "″": '"',
  "‐": "-",
  "‑": "-",
  "–": "-",
  "—": "-",
  "−": "-",
  ß: "ss",
  ø: "o",
  æ: "ae",
  œ: "oe",
  ς: "σ",
};
const cache = new Map<string, string>();
function unicode(c: string) {
  let value = cache.get(c);
  if (value === undefined) {
    value = c
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\p{M}\u00ad\u200b-\u200d\u2060\ufeff]/gu, "")
      .replace(/[‘’′“”″‐‑–—−ßøæœς]/gu, (cp) => substitutions[cp]!);
    if (cache.size < 8192) cache.set(c, value);
  }
  return value;
}

/** Compare literal text across case, whitespace, accents and common print forms. */
export function fold(source: string) {
  return source
    .replace(/\P{ASCII}/gu, unicode)
    .toLowerCase()
    .replace(/\s{2,}|[^\S ]/gu, " ");
}

/** Reconstruct offsets only for the top hits, instead of retaining an offset
 * table for the whole vault. A ligature can span multiple folded characters. */
export function sourceSpan(source: string, at: number, length: number): Span {
  if (!length) return { from: 0, to: 0 };
  let pos = 0,
    from = 0,
    blank = false;
  for (let i = 0; i < source.length;) {
    const cp = source.codePointAt(i)!;
    const size = cp > 0xffff ? 2 : 1;
    const piece = cp < 128 ? source[i]! : unicode(source.slice(i, i + size));
    for (let j = 0; j < piece.length; j++) {
      const space = cp < 128 ? cp === 32 || (cp >= 9 && cp <= 13) : /\s/u.test(piece[j]!);
      if (blank && space) continue;
      blank = space;
      if (pos === at) from = i;
      if (++pos === at + length) {
        let to = i + size;
        while (to < source.length) {
          const next = String.fromCodePoint(source.codePointAt(to)!);
          if (!/\p{M}/u.test(next)) break;
          to += next.length;
        }
        return { from, to };
      }
    }
    i += size;
  }
  return { from, to: source.length };
}

export function lineCounter(source: string) {
  let index = 0;
  let line = 1;
  return (offset: number) => {
    for (; index < offset; index++) {
      const c = source.charCodeAt(index);
      if (c === 10 || (c === 13 && source.charCodeAt(index + 1) !== 10)) line++;
    }
    return line;
  };
}

export function excerpt(source: string, match: Span, needles: string[], surface: "name" | "body") {
  let start = Math.max(0, match.from - 54);
  let end = Math.min(source.length, Math.max(match.to + 82, start + 170));
  if (start && /[\udc00-\udfff]/.test(source[start]!)) start--;
  if (end < source.length && /[\udc00-\udfff]/.test(source[end]!)) end++;
  const window = source.slice(start, end).trimStart();
  const snippet = (start ? "…" : "") + window.trimEnd() + (end < source.length ? "…" : "");
  const normalized = fold(snippet);
  const ranges: Span[] = [];
  // Reserve the actual editor target, even if a second term uses up all
  // 32 marks. The snippet can contain an earlier, unrelated file title.
  const origin = end - window.length - (start ? 1 : 0);
  const first = surface === "body" ? match.from - origin : 0;
  if (surface === "body") ranges.push({ from: first, to: match.to - origin });
  for (const term of needles) {
    let cursor = 0;
    while (ranges.length < 32 && term) {
      const found = normalized.indexOf(term, cursor);
      if (found < 0) break;
      const span = sourceSpan(snippet, found, term.length);
      if (span.from >= first) ranges.push(span);
      cursor = found + term.length;
    }
  }
  ranges.sort((a, b) => a.from - b.from);
  const highlights: Span[] = [];
  for (const range of ranges) {
    const last = highlights.at(-1);
    if (last && last.to >= range.from) last.to = Math.max(last.to, range.to);
    else highlights.push(range);
  }
  return { snippet, highlights };
}
