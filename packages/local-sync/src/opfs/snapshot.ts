import { ReplicaError } from "./errors.js";
import { checksum, transfer, type Disk } from "./io.js";

export type Pair = [key: string, value: string];
type Block = [
  first: string,
  offset: number,
  size: number,
  indexBytes: number,
  crc: string,
];
export interface Directory {
  offset: number;
  size: number;
  crc: number;
}
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const targetChars = 8192;
const cacheBytes = 16 * 1024 * 1024;
const maxDirectory = 64 * 1024 * 1024;

function verify(bytes: Uint8Array, crc: number) {
  if (checksum(bytes) !== crc)
    throw new ReplicaError("corrupt", "Invalid snapshot checksum");
}

/** Immutable sorted blocks, then a sparse directory. A block contains a
 * length-prefixed key array, an end offset and CRC per row, then raw row
 * JSON. One point read verifies the key index and only the requested value. */
export function* pack(
  disk: Disk,
  scope: string,
  entries: Iterable<Pair | undefined>,
): Generator<"more" | "finish", Directory> {
  const blocks: Block[] = [];
  const buffer = new Uint8Array(1024 * 1024);
  const view = new DataView(buffer.buffer);
  let at = 0,
    used = 0;
  function drain() {
    transfer(disk, "write", at, buffer.subarray(0, used));
    at += used;
    used = 0;
  }
  const rows: Pair[] = [];
  let chars = 0;
  function emit() {
    const keys = encoder.encode(JSON.stringify(rows.map(([key]) => key)));
    const indexBytes = 4 + keys.length + 8 * rows.length;
    // Each UTF-16 code unit takes at most three bytes in UTF-8.
    let reserve = indexBytes + 3 * chars;
    // Escaped control characters can occupy six ASCII bytes each. The
    // worst-case estimate for such a row can exceed a full staging buffer.
    if (reserve > buffer.length)
      reserve = rows.reduce(
        (n, [, value]) => n + encoder.encode(value).length,
        indexBytes,
      );
    if (reserve > buffer.length) throw new Error("Snapshot block too large");
    if (used + reserve > buffer.length) drain();
    const start = used;
    view.setUint32(start, keys.length);
    buffer.set(keys, start + 4);
    let descriptor = start + 4 + keys.length;
    used += indexBytes;
    for (const [, value] of rows) {
      const { read, written } = encoder.encodeInto(
        value,
        buffer.subarray(used),
      );
      if (read !== value.length) throw new Error("Incomplete snapshot value");
      view.setUint32(descriptor, used + written - start);
      view.setUint32(
        descriptor + 4,
        checksum(buffer.subarray(used, used + written)),
      );
      descriptor += 8;
      used += written;
    }
    blocks.push([
      rows[0]![0],
      at + start,
      used - start,
      indexBytes,
      checksum(buffer.subarray(start, start + indexBytes))
        .toString(16)
        .padStart(8, "0"),
    ]);
    rows.length = 0;
    chars = 0;
  }
  // Undefined marks a shadowed row. Still count the work to validate it.
  let work = 0;
  for (const row of entries) {
    if (work >= 256 * 1024) {
      work = 0;
      yield "more";
    }
    if (!row) {
      work += targetChars;
      continue;
    }
    work += row[0].length + row[1].length + 8;
    const size = row[0].length + row[1].length + 8;
    if (rows.length && chars + size > targetChars) emit();
    rows.push(row);
    chars += size;
  }
  yield "finish"; // Finish the directory and flush outside the source lock.
  if (rows.length) emit();
  drain();
  const directory = encoder.encode(
    JSON.stringify(["snapshot2", scope, blocks]),
  );
  if (directory.length > maxDirectory)
    throw new Error("Snapshot directory too large");
  transfer(disk, "write", at, directory);
  disk.flush();
  return { offset: at, size: directory.length, crc: checksum(directory) };
}

class Page {
  readonly keys: string[];
  private readonly view: DataView;
  private readonly descriptors: number;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly indexBytes: number,
    crc: number,
  ) {
    verify(bytes.subarray(0, indexBytes), crc);
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    this.descriptors = 4 + this.view.getUint32(0);
    this.keys = JSON.parse(decoder.decode(bytes.subarray(4, this.descriptors)));
  }
  value(i: number) {
    const at = this.descriptors + i * 8;
    const start = i ? this.view.getUint32(at - 8) : this.indexBytes;
    const bytes = this.bytes.subarray(start, this.view.getUint32(at));
    verify(bytes, this.view.getUint32(at + 4));
    return decoder.decode(bytes);
  }
}

export class Snapshot {
  private readonly blocks: Block[];
  private current = new Map<string, string>();
  private previous = new Map<string, string>();
  private charged = 0;
  private scratch = new Uint8Array(32 * 1024);

  constructor(disk: Disk, scope: string, directory: Directory) {
    const { offset, size, crc } = directory;
    if (size < 1 || size > maxDirectory)
      throw new ReplicaError("corrupt", "Invalid snapshot size");
    const bytes = new Uint8Array(size);
    transfer(disk, "read", offset, bytes);
    verify(bytes, crc);
    const [format, id, blocks] = JSON.parse(decoder.decode(bytes));
    if (format !== "snapshot2" || id !== scope || !Array.isArray(blocks))
      throw new ReplicaError("corrupt", "Wrong snapshot");
    this.blocks = blocks;
  }
  private locate(key: string) {
    let low = 0,
      high = this.blocks.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.blocks[mid]![0] <= key) low = mid + 1;
      else high = mid;
    }
    return low - 1;
  }
  private page(disk: Disk, index: number) {
    const [, at, size, indexBytes, crc] = this.blocks[index]!;
    if (size > this.scratch.length) this.scratch = new Uint8Array(size);
    const bytes = this.scratch.subarray(0, size);
    transfer(disk, "read", at, bytes);
    return new Page(bytes, indexBytes, Number.parseInt(crc, 16));
  }
  get(disk: Disk, key: string) {
    const cached = this.current.get(key) ?? this.previous.get(key);
    if (cached !== undefined) return cached;
    const index = this.locate(key);
    if (index < 0) return;
    const page = this.page(disk, index);
    const i = page.keys.indexOf(key);
    if (i < 0) return;
    const value = page.value(i);
    // Two generations of point reads. Do not retain a whole page for one key.
    const cost = 2 * (value.length + key.length);
    if (this.charged + cost > cacheBytes / 2) {
      this.previous = this.current;
      this.current = new Map();
      this.charged = 0;
    }
    this.current.set(key, value);
    this.charged += cost;
    return value;
  }
  *entries(disk: () => Disk, prefix: string, after?: string): Generator<Pair> {
    const start = after && after > prefix ? after : prefix;
    for (let i = Math.max(0, this.locate(start)); i < this.blocks.length; i++) {
      const page = this.page(disk(), i);
      for (const [j, key] of page.keys.entries()) {
        if (key < prefix || (after !== undefined && key <= after)) continue;
        if (!key.startsWith(prefix)) return;
        yield [key, page.value(j)];
      }
    }
  }
}
