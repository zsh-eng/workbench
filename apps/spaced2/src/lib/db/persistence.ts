import { updateStats } from "./review-stats";
import { SHARED_STORAGE_SUFFIX } from "../api";
import { withSyncLock } from "../sync/lock";
import { Database, Store, getMany, result } from "@zsh-eng/local-sync/indexed";
import {
  type RecordDatabase,
  type RecordWrite,
  type SyncHlc,
  createRecordScopeGuard,
  syncScopeSchema,
  checkSyncValueSize,
  encodeSyncKey,
  createSyncClientState,
  createSyncClientStateStore,
  getOrCreateSyncClientState,
  nextSyncHlcBatch,
  type SyncPushChange,
} from "@zsh-eng/local-sync";
import { syncTables, type StoredOperation } from "../sync/records";

const DATABASE_NAME = "SpacedRecordsV3" + SHARED_STORAGE_SUFFIX;
export const STATE_KEY = "spaced-records-v3-state" + SHARED_STORAGE_SUFFIX;
export const stateStore = createSyncClientStateStore(localStorage, STATE_KEY);
export function ensureSyncState() {
  return getOrCreateSyncClientState(crypto.randomUUID(), stateStore);
}
type Domain = "operations" | "reviewLogOperations";
type ClockBatch = (count: number) => readonly SyncHlc[];
function localClock(count: number) {
  ensureSyncState();
  return nextSyncHlcBatch(count, stateStore, Date.now());
}

// Previous clients persisted schema versions 1 and 2 as IndexedDB versions 10 and 20.
// Reuse the same stores, keys and indexes, including for offline upgrades.
function upgrade(connection: IDBDatabase) {
  if (!connection.objectStoreNames.contains("operations")) {
    for (const name of ["operations", "reviewLogOperations"]) {
      const store = connection.createObjectStore(name, { keyPath: "id" });
      for (const index of ["type", "timestamp"]) store.createIndex(index, index);
    }
    for (const name of ["_sync_outbox", "metadataKv"])
      connection.createObjectStore(name, { keyPath: "key" });
  }
  if (!connection.objectStoreNames.contains("reviewStats"))
    connection.createObjectStore("reviewStats", { keyPath: "date" });
}

export class SpacedDatabase extends Database implements RecordDatabase {
  operations = this.domain("operations");
  reviewLogOperations = this.domain("reviewLogOperations");
  _sync_outbox = new Store<SyncPushChange>(this, "_sync_outbox");
  metadataKv = new Store<{ key: string; value: unknown }>(this, "metadataKv");
  constructor(
    name = DATABASE_NAME,
    private clock?: ClockBatch,
  ) {
    super(name, 20, upgrade);
  }
  private domain(name: Domain) {
    const table = new Store<StoredOperation>(this, name);
    return {
      get: (key: string) => table.get(key),
      count: () => table.count(),
      toArray: () => table.toArray(),
      put: (row: StoredOperation) => this.save([row]),
      bulkPut: (rows: StoredOperation[]) => this.save(rows),
      clear: () => {
        if (this.clock) throw new Error("Only raw storage can clear records");
        if (name === "operations") return table.clear();
        return this.run([name, "reviewStats"], "readwrite", async (tx) => {
          tx.objectStore(name).clear();
          tx.objectStore("reviewStats").clear();
        });
      },
    };
  }
  clearRecords() {
    if (this.clock) throw new Error("Only raw storage can clear records");
    return this.run(
      ["operations", "reviewLogOperations", "reviewStats", "_sync_outbox", "metadataKv"],
      "readwrite",
      async (tx) => {
        for (const name of Array.from(tx.objectStoreNames)) tx.objectStore(name).clear();
      },
    );
  }
  async save(rows: StoredOperation[]) {
    const changes: SyncPushChange[] = [];
    const clocks = this.clock?.(rows.length);
    const groups = new Map<Domain, StoredOperation[]>();
    rows.forEach((row, i) => {
      const name =
        row.type === "reviewLog" || row.type === "reviewLogDeleted"
          ? "reviewLogOperations"
          : "operations";
      if (clocks) {
        const key = encodeSyncKey(name, row.id);
        changes.push({
          key,
          value: checkSyncValueSize(JSON.stringify(row), key),
          schemaVersion: syncTables[name]!.schemaVersion,
          hlc: clocks[i]!,
          isDeleted: row.isDeleted,
        });
      }
      const group = groups.get(name) ?? [];
      group.push(row);
      groups.set(name, group);
    });
    if (!groups.size) return;
    const stores: string[] = [...groups.keys()];
    if (groups.has("reviewLogOperations")) stores.push("reviewStats");
    if (changes.length) stores.push("_sync_outbox");
    return this.run(stores, "readwrite", async (tx) => {
      for (const [name, group] of groups) await putRows(tx, name, group);
      for (const change of changes) tx.objectStore("_sync_outbox").put(change);
    });
  }
  pending() {
    return this._sync_outbox.toArray();
  }
  write(names: string[], work: (tx: RecordWrite) => Promise<void>) {
    if (this.clock) throw new Error("Only raw storage can apply remote records");
    const stores = ["_sync_outbox", ...names];
    if (names.includes("reviewLogOperations")) stores.push("reviewStats");
    return this.run(stores, "readwrite", async (tx) => {
      const outbox = tx.objectStore("_sync_outbox");
      await work({
        pendingKeys: (limit) => result(outbox.getAllKeys(undefined, limit)) as Promise<string[]>,
        pendingChanges: (keys) => getMany<SyncPushChange>(outbox, keys),
        removePending: async (keys) => {
          for (const key of keys) outbox.delete(key);
        },
        put: (name, rows) => putRows(tx, name, rows as readonly StoredOperation[]),
      });
    });
  }
}

async function putRows(tx: IDBTransaction, name: string, rows: readonly StoredOperation[]) {
  if (name === "reviewLogOperations") await updateStats(tx, rows);
  const store = tx.objectStore(name);
  for (const row of rows) store.put(row);
}

export const db = new SpacedDatabase(DATABASE_NAME, localClock);
export const rawDb = new SpacedDatabase();
export const guardScope = createRecordScopeGuard((scope) =>
  rawDb.run(["metadataKv"], "readwrite", async (tx) => {
    const store = tx.objectStore("metadataKv");
    const key = "syncScope";
    const row = await result(store.get(key));
    if (row) return syncScopeSchema.parse(row.value);
    store.add({ key, value: scope });
    return scope;
  }),
);

// A cleared IndexedDB must never retain a cursor from an older database.
export const persistenceReady = withSyncLock(async () => {
  if (!(await rawDb.metadataKv.get("syncState"))) {
    stateStore.write(createSyncClientState(crypto.randomUUID()));
    await rawDb.metadataKv.put({ key: "syncState", value: 2 });
  } else {
    ensureSyncState();
  }
});

let writesDisabled = false;
export function disableLocalWrites() {
  writesDisabled = true;
}
export function assertLocalWritesAllowed() {
  if (writesDisabled) throw new Error("Local data was cleared. Reload before making changes.");
}
