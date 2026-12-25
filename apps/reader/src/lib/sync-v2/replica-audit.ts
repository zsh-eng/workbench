import { readSyncClientState } from "./client-state";
import { syncV2SyncDb as legacy } from "./db";
import type { openReaderReplica } from "./replica";
import { SYNC_V2_SYNCED_TABLES } from "./tables";

type Library = Awaited<ReturnType<typeof openReaderReplica>>;

// Compare JSON objects independently of insertion order. Preserve array
// order and any additional fields the legacy projection still contains.
function canonical(row: unknown) {
  return JSON.stringify(row, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

export async function assertIdleReader() {
  const [edits, drafts, uploads] = await legacy.transaction(
    "r",
    [legacy._sync_outbox, legacy.noteDrafts, legacy.fileUploadOperations],
    () =>
      Promise.all([
        legacy._sync_outbox.count(),
        legacy.noteDrafts.count(),
        legacy.fileUploadOperations.count(),
      ]),
  );
  if (edits || drafts || uploads)
    throw Error("Pending edits, drafts or uploads");
}

async function fence(library: Library) {
  const state = readSyncClientState();
  const scope = library.scope;
  if (
    !state?.scope ||
    state.scope.origin !== scope.origin ||
    state.scope.userId !== scope.userId ||
    state.scope.namespace !== scope.namespace ||
    state.scope.epoch !== scope.epoch
  )
    throw Error("Reader account or stream mismatch");
  const replica = await library.stats();
  if (
    !state.bootstrapped ||
    !replica.bootstrapped ||
    state.pullCursor !== replica.cursor
  )
    throw Error("Reader replicas must finish the same pull first");
  await assertIdleReader();
  if (replica.pending) throw Error("Pending edits, drafts or uploads");
  return JSON.stringify([
    state,
    replica.deviceId,
    replica.slot,
    replica.frames,
  ]);
}

/** Point-in-time comparison for an idle library. No activation, writes,
 * network or automatic cutover. Keep IndexedDB for files and local caches. */
export async function auditReaderReplica(library: Library) {
  const before = await fence(library);
  let checked = 0;
  for (const name of SYNC_V2_SYNCED_TABLES) {
    const table = legacy.table(name);
    const projected = library.table(name);
    let after: string | undefined;
    let count = 0;
    do {
      const page = await projected.page(after, 250);
      const rows = await table.bulkGet(page.items.map((item) => item.row.id));
      for (const [i, item] of page.items.entries()) {
        if (!rows[i] || canonical(rows[i]) !== canonical(item.row))
          throw Error("Different Reader records in " + name);
      }
      count += page.items.length;
      after = page.next;
    } while (after !== undefined);
    if (count !== (await table.count()))
      throw Error("Different Reader count in " + name);
    checked += count;
  }
  if (before !== (await fence(library)))
    throw Error("Reader changed during comparison");
  return { checked };
}
