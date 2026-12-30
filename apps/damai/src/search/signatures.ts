// One bit per document per hashed trigram. Intersecting columns tests 32
// documents in a single instruction. Collisions just cost an extra indexOf.
// A block is 512 KiB, independent of word count and vocabulary size.
const buckets = 8192;
const words = 16;
const capacity = words * 32;

function gram(s: string, i: number) {
  return (
    ((s.charCodeAt(i) * 997 + s.charCodeAt(i + 1)) * 997 + s.charCodeAt(i + 2)) & (buckets - 1)
  );
}

export class Signatures<T> {
  private blocks: Uint32Array[] = [];
  private free: number[] = [];
  private rows: (T | undefined)[] = [];

  add(row: T, fields: string[]) {
    const slot = this.free.pop() ?? this.rows.length;
    this.rows[slot] = row;
    const block = (this.blocks[Math.floor(slot / capacity)] ??= new Uint32Array(buckets * words));
    const word = (slot >>> 5) % words;
    const bit = 1 << slot;
    for (const value of fields)
      for (let i = 0; i + 2 < value.length; i++) block[gram(value, i) * words + word] |= bit;
    return slot;
  }

  remove(slot: number) {
    const block = this.blocks[Math.floor(slot / capacity)]!;
    const mask = ~(1 << slot);
    for (let i = (slot >>> 5) % words; i < block.length; i += words) block[i] &= mask;
    this.rows[slot] = undefined;
    this.free.push(slot);
  }

  *candidates(literals: string[]) {
    const columns: number[] = [];
    for (const term of literals) {
      // Bound the cost of a long pasted phrase. Every selected trigram
      // is necessary, never sufficient, for an actual match.
      const step = Math.max(1, Math.ceil((term.length - 2) / 12));
      for (let i = 0; i + 2 < term.length; i += step) columns.push(gram(term, i) * words);
    }
    for (let b = 0; b < this.blocks.length; b++) {
      const block = this.blocks[b]!;
      for (let w = 0; w < words; w++) {
        let mask = -1;
        for (const column of columns) {
          mask &= block[column + w]!;
          if (!mask) break;
        }
        while (mask) {
          const bit = 31 - Math.clz32(mask);
          const row = this.rows[b * capacity + 32 * w + bit];
          if (row) yield row;
          mask ^= 1 << bit;
        }
      }
    }
  }
}
