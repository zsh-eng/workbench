import {
  syncScopeSchema,
  type SyncRecord,
  type SyncScope,
} from "../protocol.js";
import { bind, type Database, type Stream } from "./client.js";

export interface CopySource {
  scope: SyncScope;
  count: number;
  /** Repeatable read of one immutable snapshot, in increasing server order. */
  pages(): AsyncIterable<SyncRecord[]> | Iterable<SyncRecord[]>;
}

/** Migration rehearsal only. The caller supplies an isolated, disposable
 * destination. No upload, account activation, cursor adoption or cutover. */
export async function verifyCopy(
  db: Database,
  destination: Stream,
  source: CopySource,
  reopen: () => Database | Promise<Database>,
) {
  const stream = structuredClone(destination);
  const scope = syncScopeSchema.parse(source.scope);
  const { owner, origin } = stream.profile;
  if (
    owner.kind !== "account" ||
    owner.id !== scope.userId ||
    origin !== scope.origin ||
    stream.epoch !== scope.epoch ||
    stream.namespace !== scope.namespace
  )
    throw new Error("Copy scope mismatch");
  const run = bind(db, stream);
  const initial = await run({ op: "stats" });
  if (
    initial.rows ||
    initial.tombstones ||
    initial.pending ||
    initial.bootstrapped ||
    initial.cursor
  )
    throw new Error("Copy requires an empty destination");
  const count = source.count;
  if (!Number.isSafeInteger(count) || count < 0)
    throw new Error("Invalid source count");
  const start = performance.now();
  let rows = 0,
    bytes = 0,
    tombstones = 0,
    last = 0;
  const utf8 = new TextEncoder();
  for await (const records of source.pages()) {
    if (!records.length || records.length > 500)
      throw new Error("Invalid source page");
    // Bound the encoded row and its nested transaction JSON even if the
    // source uses the full protocol value limit and every byte escapes.
    let batch: SyncRecord[] = [];
    let chars = 0;
    for (const record of records) {
      const length = record.key.length + record.value.length;
      if (batch.length && chars + length > 1024 * 1024) {
        await run({ op: "receive", records: batch });
        chars = 0;
        batch = [];
      }
      chars += length;
      batch.push(record);
      if (record.serverSeq <= last) throw new Error("Source order changed");
      last = record.serverSeq;
      if (record.isDeleted) tombstones++;
      else {
        rows++;
        bytes +=
          utf8.encode(record.key).length + utf8.encode(record.value).length;
      }
    }
    await run({ op: "receive", records: batch });
  }
  if (rows + tombstones !== count) throw new Error("Incomplete source");
  const loaded = performance.now();
  const report = await db({ op: "compact", stream });
  const compacted = performance.now();
  const reader = bind(await reopen(), stream);
  const stats = await reader({ op: "stats" });
  if (
    stats.rows !== rows ||
    stats.bytes !== bytes ||
    stats.tombstones !== tombstones ||
    stats.deviceId !== initial.deviceId ||
    stats.pending ||
    stats.cursor ||
    stats.bootstrapped
  )
    throw new Error("Copy accounting mismatch");
  const opened = performance.now();
  let checked = 0;
  last = 0;
  for await (const page of source.pages()) {
    if (!page.length || page.length > 500)
      throw new Error("Invalid source page");
    const values = await reader({
      op: "read",
      keys: page.map((row) => row.key),
    });
    for (const [i, row] of page.entries()) {
      const actual = values[i];
      if (
        !actual ||
        row.serverSeq <= last ||
        row.key !== actual.key ||
        row.value !== actual.value ||
        row.isDeleted !== actual.isDeleted ||
        row.schemaVersion !== actual.schemaVersion ||
        row.hlc.wallTimeMs !== actual.hlc.wallTimeMs ||
        row.hlc.counter !== actual.hlc.counter ||
        row.deviceId !== actual.deviceId ||
        row.serverSeq !== actual.serverSeq
      )
        throw new Error("Copy record mismatch at offset " + checked);
      last = row.serverSeq;
      checked++;
    }
  }
  if (checked !== count) throw new Error("Incomplete verification");
  return {
    namespace: stream.namespace,
    rows,
    tombstones,
    bytes,
    checked,
    ...report,
    loadMs: loaded - start,
    compactMs: compacted - loaded,
    openMs: opened - compacted,
    verifyMs: performance.now() - opened,
  };
}
