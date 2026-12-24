import { ReplicaError } from "./errors.js";
import { pack, Snapshot, type Directory, type Pair } from "./snapshot.js";
import { checksum, transfer, type Disk } from "./io.js";
export type { Disk } from "./io.js";
export type Mutation = [table: string, key: string, value: string | null];
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const HEADER = 16;
const MAGIC = 0x4c534431; // LSD1
const MAX_FRAME = 64 * 1024 * 1024;

function valid(change: unknown): change is Mutation {
  return (
    Array.isArray(change) &&
    change.length === 3 &&
    typeof change[0] === "string" &&
    typeof change[1] === "string" &&
    (typeof change[2] === "string" || change[2] === null)
  );
}

/**
 * Append one checksummed frame per transaction. One writer owns the file
 * through refresh, read, decision and commit. The file handle never escapes.
 */
export class Log {
  private readonly tables = new Map<string, Map<string, string>>();
  private offset = 0;
  private sequence = 0;
  private poisoned = false;
  private snapshot?: Snapshot;
  mount(disk: Disk, directory: Directory) {
    if (this.snapshot) return;
    if (this.offset) throw new Error("Unexpected snapshot");
    this.snapshot = new Snapshot(disk, this.scope, directory);
    this.offset = directory.offset + directory.size;
  }

  row(disk: Disk, key: string) {
    return this.get("rows", key) ?? this.snapshot?.get(disk, key);
  }

  rowCount() {
    return Number(this.get("meta", "rowCount") ?? this.count("rows"));
  }

  /** Only insertion of a new delta key invalidates order. Paging over
   * a large restore must not sort its entire suffix once per screen. */
  private ordered?: string[];
  private keys() {
    return (this.ordered ??= Array.from(
      this.tables.get("rows")?.keys() ?? [],
    ).sort());
  }

  *rows(disk: Disk, prefix = "", after?: string): Generator<Pair> {
    for (const entry of this.merge(() => disk, this.keys(), prefix, after))
      if (entry) yield entry;
  }

  /** Merge the immutable base with newer versions. Tombstones remain rows. */
  private *merge(
    disk: () => Disk,
    keys: string[],
    prefix: string,
    after?: string,
  ): Generator<Pair | undefined> {
    const delta = this.tables.get("rows");
    let i = 0,
      high = keys.length;
    while (i < high) {
      const mid = (i + high) >>> 1;
      const key = keys[mid]!;
      if (key < prefix || (after !== undefined && key <= after)) i = mid + 1;
      else high = mid;
    }
    for (const row of this.snapshot?.entries(disk, prefix, after) ?? []) {
      while (i < keys.length && keys[i]! < row[0]) {
        const key = keys[i++]!;
        yield [key, delta!.get(key)!];
      }
      yield keys[i] !== row[0] ? row : undefined;
    }
    while (i < keys.length && keys[i]!.startsWith(prefix)) {
      const key = keys[i++]!;
      yield [key, delta!.get(key)!];
    }
  }
  constructor(private readonly scope: string) {}
  get bytes() {
    return this.offset;
  }
  get revision() {
    return this.sequence;
  }
  get(table: string, key: string) {
    return this.tables.get(table)?.get(key);
  }
  entries(table: string) {
    return this.tables.get(table)?.entries() ?? [][Symbol.iterator]();
  }
  count(table: string) {
    return this.tables.get(table)?.size ?? 0;
  }

  /** Replay only the suffix committed by other writers. Never skip corruption. */
  refresh(disk: Disk) {
    if (this.poisoned) throw new Error("Reopen after IO failure");
    const size = disk.getSize();
    if (size === this.offset) return;
    this.poisoned = true;
    this.replay(disk, size);
    if (size > this.offset) disk.truncate(this.offset);
    // A complete frame can survive an interrupted flush. Make it durable
    // before following a recovered snapshot pointer.
    disk.flush();
    this.poisoned = false;
  }

  /** Read a pinned prefix without truncating a concurrent writer's suffix.
   * Return false at a slice boundary. Never split a transaction. */
  replay(disk: Disk, size: number, budget = Infinity, collect?: Mutation[][]) {
    if (size < this.offset || disk.getSize() < size)
      throw new ReplicaError("corrupt", "Log shortened behind active reader");
    const stop = this.offset + budget;
    // Amortize synchronous OPFS calls across many small transactions.
    // Keep read-ahead bounded and support a single larger frame.
    let bytes = new Uint8Array(0);
    let start = this.offset;
    function slice(at: number, count: number) {
      if (at + count > start + bytes.length) {
        start = at;
        bytes = new Uint8Array(
          Math.min(
            size - start,
            Math.max(Math.min(budget, 1024 * 1024), count),
          ),
        );
        transfer(disk, "read", start, bytes);
      }
      return bytes.subarray(at - start, at - start + count);
    }
    while (size - this.offset >= HEADER) {
      if (this.offset >= stop) return false;
      const header = slice(this.offset, HEADER);
      const view = new DataView(header.buffer, header.byteOffset, HEADER);
      const length = view.getUint32(4);
      if (
        view.getUint32(0) !== MAGIC ||
        length > MAX_FRAME ||
        view.getUint32(8) !== ~length >>> 0
      )
        throw new ReplicaError("corrupt", "Invalid frame header");
      if (size - this.offset - HEADER < length) break;
      const body = slice(this.offset + HEADER, length);
      if (checksum(body) !== view.getUint32(12))
        throw new ReplicaError("corrupt", "Invalid frame checksum");
      const frame = JSON.parse(decoder.decode(body));
      if (
        !Array.isArray(frame) ||
        frame[0] !== this.scope ||
        frame[1] !== this.sequence + 1 ||
        !Array.isArray(frame[2]) ||
        !frame[2].every(valid)
      )
        throw new ReplicaError("corrupt", "Invalid transaction or profile");
      this.apply(frame[2], HEADER + length);
      collect?.push(frame[2]);
    }
    return true;
  }

  commit(disk: Disk, changes: Mutation[]) {
    if (this.poisoned || disk.getSize() !== this.offset)
      throw new Error("Refresh before write");
    if (!changes.length) return;
    if (!changes.every(valid)) throw new Error("Invalid mutation");
    const payload = encoder.encode(
      JSON.stringify([this.scope, this.sequence + 1, changes]),
    );
    if (payload.length > MAX_FRAME) throw new Error("Transaction too large");
    const frame = new Uint8Array(HEADER + payload.length);
    const view = new DataView(frame.buffer);
    view.setUint32(0, MAGIC);
    view.setUint32(4, payload.length);
    view.setUint32(8, ~payload.length);
    view.setUint32(12, checksum(payload));
    frame.set(payload, HEADER);
    this.poisoned = true;
    transfer(disk, "write", this.offset, frame);
    disk.flush();
    this.apply(changes, frame.length);
    this.poisoned = false;
  }

  /** The caller publishes the destination only after every frame is durable. */
  async copyInto(
    target: Log,
    disk: Disk,
    withInput: <T>(read: (source?: Disk) => T) => Promise<T>,
  ) {
    if (target.revision !== 0 || disk.getSize() !== 0)
      throw new Error("Snapshot target is not empty");
    let input: Disk | undefined;
    const rows = this.merge(
      () => {
        if (!input) throw new Error("Snapshot outside read lock");
        return input;
      },
      this.keys(),
      "",
    );
    const writer = pack(disk, target.scope, rows);
    // Read handles are valid only during a single slice. A log-only
    // source needs no file reads once the pinned prefix is in memory.
    let more = true;
    while (more) {
      more = await withInput((source) => {
        input = source;
        const step = writer.next();
        input = undefined;
        return step.value === "more";
      });
    }
    const result = writer.next();
    if (!result.done) throw new ReplicaError("corrupt", "Incomplete snapshot");
    const directory = result.value;
    target.offset = directory.offset + directory.size;
    const batch: Mutation[] = [];
    for (const [table, rows] of this.tables) {
      if (table === "rows") continue;
      for (const [key, value] of rows) {
        batch.push([table, key, value]);
        if (batch.length === 4096) {
          target.commit(disk, batch);
          batch.length = 0;
        }
      }
    }
    target.commit(disk, batch);
    return directory;
  }

  private apply(changes: Mutation[], length: number) {
    for (const [table, key, value] of changes) {
      let rows = this.tables.get(table);
      if (!rows) this.tables.set(table, (rows = new Map()));
      if (
        table === "rows" &&
        this.ordered &&
        (value === null || !rows.has(key))
      )
        this.ordered = undefined;
      if (value === null) rows.delete(key);
      else rows.set(key, value);
    }
    this.sequence++;
    this.offset += length;
  }
}
