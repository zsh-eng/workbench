import { anchorFor, build, visit, type Passage, type Segment } from "./segment";
import { exactAt, fold, matches, parse, sourceAt, sourceEnd, type Clause } from "./text";
import type {
  PassageContext,
  PreviewRequest,
  SearchDocument,
  SearchOptions,
  SearchResults,
  SearchStats,
  SearchHit,
  SearchRange,
} from "./types";
export type * from "./types";

function next(text: string, c: Clause, from = 0) {
  const q = c.exact ?? c.text;
  let pos = from;
  while ((pos = text.indexOf(q, pos)) !== -1) {
    if (matches(text, pos, c)) return pos;
    pos++;
  }
  return -1;
}

// Two folded positions can refer to precisely the same printed source,
// as when both letters of a single ligature match a substring query.
function following(p: Passage, text: string, c: Clause, previous: number) {
  let at = next(text, c, previous + 1);
  if (!p.changes) return at;
  while (
    at >= 0 &&
    sourceAt(p, previous) === sourceAt(p, at) &&
    sourceAt(p, previous + c.text.length - 1) === sourceAt(p, at + c.text.length - 1)
  ) {
    at = next(text, c, at + 1);
  }
  return at;
}

function render(p: Passage, text: string, pos: number, clauses: Clause[]): SearchHit {
  const start = sourceAt(p, pos),
    end = sourceEnd(p, p.source, pos + clauses[0]!.text.length);
  // Scan a bounded amount of context on both sides. Prefer complete words.
  let left = Math.max(0, start - 70),
    right = Math.min(p.source.length, end + 88);
  if (left > 0) {
    const space = p.source.slice(left, left + 18).search(/\s/u);
    if (space >= 0) left += space + 1;
    else if (/[\udc00-\udfff]/.test(p.source[left]!)) left--;
  }
  if (right < p.source.length) {
    const space = p.source.slice(right - 18, right).search(/\s\S*$/u);
    if (space >= 0) right += space - 18;
    else if (/[\udc00-\udfff]/.test(p.source[right]!)) right++;
  }
  const ranges: SearchRange[] = [];
  for (const c of clauses) {
    let at = Math.max(0, pos - 72);
    const edge = Math.min(text.length, pos + clauses[0]!.text.length + 90);
    while (at < edge && (at = text.indexOf(c.exact ?? c.text, at)) !== -1 && at < edge) {
      if (matches(text, at, c)) {
        const a = sourceAt(p, at),
          b = sourceEnd(p, p.source, at + c.text.length);
        if (a >= left && b <= right) ranges.push({ start: p.offset + a, end: p.offset + b });
      }
      at++;
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  const merged: SearchRange[] = [];
  for (const r of ranges) {
    const prev = merged.at(-1);
    if (prev && prev.end > r.start) prev.end = Math.max(prev.end, r.end);
    else merged.push(r);
  }
  return {
    field: p.field,
    passageId: p.id,
    start: p.offset + start,
    end: p.offset + end,
    snippet: p.source.slice(left, right),
    snippetStart: p.offset + left,
    ranges: merged,
  };
}

type Row = { passage: Passage; score: number; first: number };
function count(segment: Segment, clauses: Clause[], options: SearchOptions, cap: number) {
  // A bounded Find scans only the selected text. Clipping before matching
  // also bounds phrase verification, secondary clauses, counts and snippets.
  const bounds = options.window;
  const anchor = bounds ? undefined : anchorFor(segment, clauses);
  if (anchor === null) return;
  const first = clauses[0]!;
  const exactWord = anchor && first.exact && clauses.length === 1 ? first.exact : undefined;
  const normalizedFirst = exactWord ? { ...first, exact: undefined } : first;
  const ordered = options.order === "source" || options.order === "passage";
  const rows: Row[] = [];
  let passageCount = 0,
    total = 0,
    score = 0;
  function save(p: Passage, count: number, start: number) {
    if (!count) return;
    passageCount++;
    total += count;
    // Saturating term frequency normalized for passage length. Metadata
    // always leads body matches; ties retain reading order.
    const value =
      (p.field === "title" ? 2 : p.field === "author" ? 1 : 0) +
      count / (count + 0.4 + p.text.length / 500);
    score = Math.max(score, value);
    if (!cap || (rows.length === cap && (ordered || value <= rows[rows.length - 1]!.score))) return;
    let at = rows.length;
    if (!ordered) while (at && rows[at - 1]!.score < value) at--;
    rows.splice(at, 0, { passage: p, score: value, first: start });
    if (rows.length > cap) rows.pop();
  }
  let current: Passage | undefined,
    text = "",
    preserved: string | undefined,
    firstPos = -1,
    n = 0,
    done = false;
  // Count in posting order. If a later clause was rarer, scan the first
  // clause only inside passages where that anchor was actually verified.
  const candidate = (p: Passage, pos: number) => {
    if (p !== current) {
      if (current) save(current, n, firstPos);
      current = p;
      preserved = undefined;
      n = 0;
      firstPos = -1;
      done = options.metadata === false && p.field !== "body";
      text = options.caseSensitive && !done && !exactWord ? fold(p.source, true).text : p.text;
    }
    if (done) return;
    if (exactWord) {
      if (!matches(text, pos, normalizedFirst)) return;
      const exact = exactAt(p, p.source, pos, exactWord);
      if (exact === false) return;
      if (exact === undefined) {
        preserved ??= fold(p.source, true).text;
        if (!preserved.startsWith(exactWord, pos)) return;
      }
    } else if (anchor && !matches(text, pos, anchor.clause)) return;
    if (!n) {
      for (let i = 1; i < clauses.length; i++) {
        const c = clauses[i]!;
        if (c !== anchor?.clause && next(text, c) < 0) {
          done = true;
          return;
        }
      }
    }
    if (anchor?.clause === first) {
      if (!n) firstPos = pos;
      n++;
    } else {
      done = true;
      for (let at = next(text, first); at >= 0; at = following(p, text, first, at)) {
        if (!n) firstPos = at;
        n++;
      }
    }
  };
  if (bounds) {
    if (options.documentId !== segment.id) return;
    const { passages } = segment;
    const first = passages.findIndex((p) => p.field === "body" && p.id === bounds.first);
    const last = passages.findIndex((p) => p.field === "body" && p.id === bounds.last);
    if (first < 0 || last < first) return;
    const edge = passages[last]!;
    const { end } = bounds;
    if (!Number.isSafeInteger(end) || end < 0 || end > edge.source.length) return;
    for (let i = first; i < last; i++) candidate(passages[i]!, 0);
    if (end === edge.source.length) candidate(edge, 0);
    else if (end) {
      const source = edge.source.slice(0, end).replace(/[\ud800-\udbff]$/, "");
      candidate({ ...edge, source, changes: undefined, ...fold(source) }, 0);
    }
  } else if (anchor) visit(segment, anchor, candidate);
  else for (const p of segment.passages) candidate(p, 0);
  if (current) save(current, n, firstPos);
  if (total) return { segment, total, score, rows, passageCount, cap };
}

function limit(n: number) {
  return n > 0 ? Math.floor(n) : 0;
}

function surrounding(doc: Segment, p: Passage, start: number, end: number) {
  const pos = doc.passages.indexOf(p);
  const radius = 5500;
  function neighbors(step: number) {
    const result: string[] = [];
    let left = radius;
    for (
      let i = pos + step;
      i >= 0 && i < doc.passages.length && left > 0 && result.length < 50;
      i += step
    ) {
      const part = doc.passages[i]!;
      if (part.field !== "body" || !part.source.trim()) continue;
      result.push(step < 0 ? part.source.slice(-left) : part.source.slice(0, left));
      left -= part.source.length;
    }
    return step < 0 ? result.reverse() : result;
  }

  const first = Math.max(0, start - radius),
    last = Math.min(p.source.length, end + radius);
  return {
    text: p.source.slice(first, last),
    start: start - first,
    end: end - first,
    before: first === 0 ? neighbors(-1) : [],
    after: last === p.source.length ? neighbors(1) : [],
  };
}
export class SearchIndex {
  readonly #documents = new Map<string, Segment>();
  constructor(documents: readonly SearchDocument[] = []) {
    for (const d of documents) this.upsert(d);
  }
  upsert(doc: SearchDocument) {
    this.#documents.set(doc.id, build(doc));
  }
  remove(id: string) {
    return this.#documents.delete(id);
  }
  clear() {
    this.#documents.clear();
  }

  // Read directly from the existing segment. Only neighboring matches and a
  // bounded text window cross the worker boundary, even for a common word.
  preview(request: PreviewRequest): PassageContext | undefined {
    const doc = this.#documents.get(request.documentId);
    if (!doc || doc.revision !== request.revision) return;
    const anchor = request.anchor;
    if (anchor) {
      if (!anchor.text) return;
      // Never resolve a repeated word by guessing. Check the actual text
      // and any context saved with it, then require a unique placement.
      let found: PassageContext | undefined;
      for (const p of doc.passages) {
        if (p.field !== "body" || (anchor.scope && !p.id.startsWith(anchor.scope))) continue;
        for (
          let at = p.source.indexOf(anchor.text);
          at >= 0;
          at = p.source.indexOf(anchor.text, at + 1)
        ) {
          const end = at + anchor.text.length;
          if (anchor.scope && p.offset + at !== anchor.offset) continue;
          if (
            at > 0 &&
            anchor.prefix &&
            !p.source.slice(0, at).endsWith(anchor.prefix.slice(-Math.min(16, at)))
          )
            continue;
          if (
            anchor.suffix &&
            !p.source
              .slice(end)
              .startsWith(anchor.suffix.slice(0, Math.min(16, p.source.length - end)))
          )
            continue;
          if (found) return;
          found = { ...surrounding(doc, p, at, end), index: 0, total: 0 };
        }
      }
      return found;
    }
    const options: SearchOptions = {
      caseSensitive: request.caseSensitive,
      mode: request.partial ? "substring" : "words",
      metadata: false,
      order: "source",
    };
    const clauses = parse(request.query, options);
    if (!clauses.length) return;
    const rows = count(doc, clauses, options, Infinity)?.rows;
    if (!rows) return;
    const index = rows.findIndex((row) => row.passage.id === request.passageId);
    if (index < 0) return;
    const hit = (row: Row) => {
      const p = row.passage;
      return render(
        p,
        options.caseSensitive ? fold(p.source, true).text : p.text,
        row.first,
        clauses,
      );
    };
    const row = rows[index]!,
      p = row.passage,
      match = hit(row);
    return {
      ...surrounding(doc, p, match.start - p.offset, match.end - p.offset),
      index,
      total: rows.length,
      previous: index > 0 ? hit(rows[index - 1]!) : undefined,
      next: index + 1 < rows.length ? hit(rows[index + 1]!) : undefined,
    };
  }
  stats(): SearchStats {
    const stats = {
      documents: this.#documents.size,
      passages: 0,
      characters: 0,
      tokens: 0,
      indexBytes: 0,
    };
    for (const d of this.#documents.values()) {
      stats.passages += d.passages.length;
      stats.characters += d.characters;
      stats.tokens += d.tokens;
      stats.indexBytes += d.indexBytes;
    }
    return stats;
  }
  search(query: string, options: SearchOptions = {}): SearchResults {
    const clauses = parse(query, options);
    const result: SearchResults = { total: 0, matchedDocuments: 0, groups: [] };
    if (!clauses.length) return result;
    const defaultLimit = options.perDocument ?? 3;
    const groups = [];
    const scope =
      options.documentId === undefined
        ? this.#documents.values()
        : [this.#documents.get(options.documentId)];
    for (const doc of scope) {
      if (!doc) continue;
      const cap = limit(options.expanded?.get(doc.id) ?? defaultLimit);
      const match = count(doc, clauses, options, cap);
      if (!match) continue;
      result.total += match.total;
      groups.push(match);
    }
    result.matchedDocuments = groups.length;
    if (options.order !== "source") groups.sort((a, b) => b.score - a.score);
    // Materialize source ranges and excerpts only for the visible matches.
    for (const { segment, total, score, rows, passageCount, cap } of groups.slice(
      0,
      limit(options.limit ?? 50),
    )) {
      const hits: SearchHit[] = [];
      for (const { passage: p, first } of rows) {
        const text = options.caseSensitive ? fold(p.source, true).text : p.text;
        for (
          let at = first;
          at >= 0 && hits.length < cap;
          at = following(p, text, clauses[0]!, at)
        ) {
          const hit = render(p, text, at, clauses);
          if (options.order === "passage") hit.position = p.sourceBase + hit.start - p.offset;
          hits.push(hit);
          if (options.distinctPassages) break;
        }
        if (hits.length >= cap) break;
      }
      result.groups.push({
        id: segment.id,
        revision: segment.revision,
        total,
        score,
        hits,
        ...(options.distinctPassages ? { passageCount } : {}),
      });
    }
    return result;
  }
}

/** Keep the previous results while a word is starting. Submit explicitly
 * to look up just one letter. One CJK character is meaningful by itself. */
export function shouldWaitForMore(text: string) {
  const value = text.trim();
  return (
    /^[\p{L}\p{N}"“]$/u.test(value) &&
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(value)
  );
}
