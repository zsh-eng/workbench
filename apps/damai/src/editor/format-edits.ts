import { diffChars } from "diff";

export type Edit = { from: number; to: number; insert: string };
const limit = 8192;

// A formatter normally leaves the tokens in order. Walk matching spans once,
// aligning whitespace first, then punctuation the printer can insert or drop.
// Never match just one half of a surrogate pair. Coordinates stay in UTF-16.
const space = /[ \t\r\n]+/y;
const separator = /[ \t\r\n,;'"()\x60*+-]+/y;
function skip(pattern: RegExp, text: string, at: number) {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : at;
}

export function formatEdits(before: string, after: string): Edit[] | undefined {
  const deadline = Date.now() + 800;
  const edits: Edit[] = [];
  let i = 0,
    j = 0,
    cost = 0;
  while (i < before.length || j < after.length) {
    const c = before.codePointAt(i);
    if (c !== undefined && c === after.codePointAt(j)) {
      const size = c > 0xffff ? 2 : 1;
      i += size;
      j += size;
      continue;
    }
    const from = i,
      start = j;
    i = skip(space, before, i);
    j = skip(space, after, j);
    if (before.codePointAt(i) !== after.codePointAt(j)) {
      i = skip(separator, before, i);
      j = skip(separator, after, j);
      if (before.codePointAt(i) !== after.codePointAt(j))
        return generalDiff(before, after, 0, deadline);
    }
    // Keep existing trailing spaces and line breaks when punctuation moves.
    let to = i,
      end = j;
    while (to > from && end > start && before[to - 1] === after[end - 1]) {
      to--;
      end--;
    }
    // Preserve punctuation *inside* mixed changes too, e.g. the closing
    // parenthesis in f('x') → f("x");. Diff only that small gap.
    const insert = after.slice(start, end);
    if (to !== from && end !== start && (to - from > 1 || end - start > 1)) {
      const parts = generalDiff(before.slice(from, to), insert, from, deadline);
      if (!parts) return;
      for (const part of parts) {
        edits.push(part);
        cost += part.to - part.from + part.insert.length;
      }
    } else {
      edits.push({ from, to, insert });
      cost += to - from + insert.length;
    }
    if (cost > limit) return;
  }
  return edits;
}

function generalDiff(before: string, after: string, offset: number, deadline: number) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return;
  const diff = diffChars(before, after, { timeout, maxEditLength: limit });
  if (!diff) return;
  const edits: Edit[] = [];
  let at = offset;
  for (const part of diff) {
    if (part.added || part.removed) {
      let last = edits.at(-1);
      if (!last || last.to !== at) {
        last = { from: at, to: at, insert: "" };
        edits.push(last);
      }
      if (part.added) last.insert += part.value;
      else {
        at += part.value.length;
        last.to = at;
      }
    } else at += part.value.length;
  }
  return edits;
}
