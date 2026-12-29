import type { SearchOptions } from "./types";

const punctuation: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "′": "'",
  ʼ: "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "″": '"',
  "«": '"',
  "»": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "―": "-",
  "−": "-",
};

const accents = /[\u0300-\u036f]/g;
const exceptional = /[\s\u00ad\u200b\u2060]+|\P{ASCII}/gu;
const needsNormalization = /[^\x20-\x7e]|  /;
const whitespace = /[\s\u00ad\u200b\u2060]/u;
const visibleSpace = /[^\u00ad\u200b\u2060\ufeff]/u;
const foldedCharacters = new Map<string, string>();

function normalize(part: string) {
  if (whitespace.test(part)) return visibleSpace.test(part) ? " " : "";
  let value = foldedCharacters.get(part);
  if (value === undefined) {
    value = punctuation[part] ?? part.normalize("NFKD").replace(accents, "");
    if (foldedCharacters.size < 4096) foldedCharacters.set(part, value);
  }
  return value;
}

export interface Folded {
  text: string;
  // Pairs of (folded position, source position) only where the delta changes.
  changes?: Uint32Array;
}

export function fold(source: string, sensitive = false): Folded {
  if (!needsNormalization.test(source)) return { text: sensitive ? source : source.toLowerCase() };
  let delta = 0;
  let changes: number[] | undefined;
  const text = source.replace(exceptional, (part: string, at: number) => {
    if (part === " ") return part;
    const replacement = normalize(part);
    // Even equal UTF-16 widths need a map when a single supplementary
    // character expands to two BMP characters (for example U+1F100).
    if (part.length !== replacement.length || (part.length > 1 && part !== replacement)) {
      changes ??= [];
      const pos = at + delta;
      for (let i = 1; i < replacement.length; i++) changes.push(pos + i, at);
      changes.push(pos + replacement.length, at + part.length);
      delta += replacement.length - part.length;
    }
    return replacement;
  });
  return {
    text: sensitive ? text : text.toLowerCase().replace(/ς/g, "σ"),
    changes: changes && new Uint32Array(changes),
  };
}

export function sourceAt(f: Folded, position: number) {
  const runs = f.changes;
  if (!runs) return position;
  let lo = 0,
    hi = runs.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (runs[2 * mid]! <= position) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? position : position + runs[2 * lo - 1]! - runs[2 * lo - 2]!;
}

export function sourceEnd(f: Folded, source: string, end: number) {
  const last = sourceAt(f, end - 1);
  let pos = last + (source.codePointAt(last)! > 0xffff ? 2 : 1);
  while (pos < source.length && /[\u0300-\u036f]/.test(source[pos]!)) pos++;
  return pos;
}

// Match unsegmented scripts as literal text. Masking keeps token offsets
// aligned even beside Latin words, and leaves the original for verification.
const unspaced =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const hide = new RegExp(unspaced.source, "gu");
const token = /[\p{L}\p{M}\p{N}_]+/gu;
export function words(text: string) {
  const masked = unspaced.test(text) ? text.replace(hide, (s) => " ".repeat(s.length)) : text;
  return masked.matchAll(token);
}

export function hash(word: string) {
  let h = 2166136261;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface Clause {
  text: string;
  exact?: string;
  left: boolean;
  right: boolean;
  anchors: { key: number; offset: number }[];
}

const before = /[\p{L}\p{M}\p{N}_]$/u;
const after = /^[\p{L}\p{M}\p{N}_]/u;
function wordAt(text: string, pos: number, atEnd: boolean) {
  const unit = text.charCodeAt(pos);
  if (unit < 128)
    return (
      (unit >= 65 && unit <= 90) ||
      (unit >= 97 && unit <= 122) ||
      (unit >= 48 && unit <= 57) ||
      unit === 95
    );
  const c = atEnd
    ? before.exec(text.slice(Math.max(0, pos - 1), pos + 1))
    : after.exec(text.slice(pos, pos + 2));
  return !!c && !unspaced.test(c[0]);
}

export function matches(text: string, pos: number, c: Clause) {
  const end = pos + c.text.length;
  return (
    pos >= 0 &&
    text.startsWith(c.exact ?? c.text, pos) &&
    !(c.left && pos && wordAt(text, pos - 1, true)) &&
    !(c.right && end < text.length && wordAt(text, end, false))
  );
}

// Check short case-sensitive candidates on the original text before
// normalizing an entire passage. Non-ASCII characters may need folding.
export function exactAt(f: Folded, source: string, pos: number, exact: string) {
  if (pos < 0 || pos + exact.length > f.text.length) return false;
  const start = sourceAt(f, pos);
  for (let i = 0; i < exact.length; i++) {
    const c = source.charCodeAt(start + i);
    if (c >= 128 || c <= 32) return undefined;
    if (c !== exact.charCodeAt(i)) return false;
  }
  return true;
}

export function parse(query: string, options: SearchOptions): Clause[] {
  const terms =
    options.mode === "literal"
      ? [query]
      : Array.from(query.matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)|“([^”]*)(?:”|$)|[^\s"“]+/gu), (m) =>
          (m[1] ?? m[2] ?? m[0]).replace(/\\(["\\])/g, "$1"),
        );
  const whole = !options.mode || options.mode === "words";
  const result: Clause[] = [];
  for (const raw of terms) {
    const text = fold(raw).text.trim();
    if (!text) continue;
    result.push({
      text,
      exact: options.caseSensitive ? fold(raw, true).text.trim() : undefined,
      left: whole && wordAt(text, 0, false),
      right: whole && wordAt(text, text.length - 1, true),
      anchors: whole ? Array.from(words(text), (m) => ({ key: hash(m[0]), offset: m.index })) : [],
    });
  }
  return result;
}
