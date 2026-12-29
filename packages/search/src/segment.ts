import { fold, hash, words, type Clause, type Folded } from "./text";
import type { SearchDocument, SearchField, SearchPassage } from "./types";

export interface Passage extends Folded {
  field: SearchField;
  id: string;
  offset: number;
  source: string;
  base: number;
  sourceBase: number;
}

// Immutable per-document segment. Dictionary keys are only a candidate
// filter. Every hit is checked against the passage, including collisions.
export function build(doc: SearchDocument) {
  const postings = new Map<number, number[]>();
  const passages: Passage[] = [];
  let base = 0,
    characters = 0,
    tokens = 0,
    maps = 0;
  function append(field: SearchField, { id, text: source, offset = 0 }: SearchPassage) {
    if (!Number.isSafeInteger(offset + source.length) || offset < 0)
      throw new RangeError("Invalid source offset");
    if (!source) return;
    const f = fold(source);
    if (base + f.text.length >= 0xffffffff)
      throw new RangeError("Split this document into smaller volumes");
    passages.push({
      sourceBase: characters,
      field,
      id,
      offset,
      source,
      base,
      text: f.text,
      changes: f.changes,
    });
    characters += source.length;
    maps += f.changes?.byteLength ?? 0;
    for (const m of words(f.text)) {
      const key = hash(m[0]);
      let positions = postings.get(key);
      if (!positions) postings.set(key, (positions = []));
      positions.push(base + m.index);
      tokens++;
    }
    base += f.text.length + 1;
  }
  if (doc.title) append("title", { id: "", text: doc.title });
  if (doc.author) append("author", { id: "", text: doc.author });
  for (const p of doc.passages) append("body", p);

  const keys = Uint32Array.from(postings.keys()).sort();
  const starts = new Uint32Array(keys.length + 1);
  let size = 0;
  for (let i = 0; i < keys.length; i++) {
    starts[i] = size;
    let last = 0;
    for (const pos of postings.get(keys[i]!)!) {
      size += Math.max(1, Math.ceil((32 - Math.clz32(pos - last)) / 7));
      last = pos;
    }
  }
  if (size > 0xffffffff) throw new RangeError("Split this document into smaller volumes");
  starts[keys.length] = size;
  const bytes = new Uint8Array(size);
  let write = 0;
  for (const key of keys) {
    let last = 0;
    for (const pos of postings.get(key)!) {
      let gap = pos - last;
      while (gap >= 128) {
        bytes[write++] = (gap & 127) | 128;
        gap >>>= 7;
      }
      bytes[write++] = gap;
      last = pos;
    }
  }
  return {
    id: doc.id,
    revision: doc.revision,
    passages,
    keys,
    starts,
    bytes,
    characters,
    tokens,
    indexBytes: keys.byteLength + starts.byteLength + bytes.byteLength + maps,
  };
}

export type Segment = ReturnType<typeof build>;
export type Anchor = { from: number; to: number; offset: number; clause: Clause };

// Choose the shortest posting stream across all clauses. A missing token
// rules out the entire document before reading any passage.
export function anchorFor(s: Segment, clauses: Clause[]) {
  let best: Anchor | undefined;
  for (const clause of clauses)
    for (const { key, offset } of clause.anchors) {
      let lo = 0,
        hi = s.keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (s.keys[mid]! < key) lo = mid + 1;
        else hi = mid;
      }
      if (s.keys[lo] !== key) return null;
      const from = s.starts[lo]!,
        to = s.starts[lo + 1]!;
      if (!best || to - from < best.to - best.from) best = { from, to, offset, clause };
    }
  return best;
}

export function visit(s: Segment, anchor: Anchor, accept: (p: Passage, pos: number) => void) {
  const { bytes, passages } = s;
  let x = 0,
    id = 0;
  for (let i = anchor.from; i < anchor.to;) {
    let byte,
      shift = 0;
    do {
      byte = bytes[i++]!;
      x += (byte & 127) * (1 << shift);
      shift += 7;
    } while (byte >= 128);
    if (passages[id + 1] && passages[id + 1]!.base <= x) {
      id++;
      if (passages[id + 1] && passages[id + 1]!.base <= x) {
        let high = passages.length;
        while (id + 1 < high) {
          const mid = (id + high) >>> 1;
          if (passages[mid]!.base <= x) id = mid;
          else high = mid;
        }
      }
    }
    const p = passages[id]!;
    accept(p, x - p.base - anchor.offset);
  }
}
