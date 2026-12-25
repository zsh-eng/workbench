import type { Table } from "dexie";
import { RecordSyncStorage } from "../record-storage.js";
import type { SyncEvent } from "../storage.js";
import type { SyncDexieDatabase, SyncTableMap } from "./tables.js";

export type { PreparedRemoteRecord } from "../record-storage.js";

export class DexieSyncStorage extends RecordSyncStorage {
  constructor({
    db,
    tables,
    onEvent,
  }: {
    db: SyncDexieDatabase;
    tables: SyncTableMap;
    onEvent?: (event: SyncEvent) => void;
  }) {
    const outbox = db._sync_outbox;
    super({
      tables,
      onEvent,
      db: {
        pending: () => outbox.toArray(),
        write: (names, work) =>
          db.transaction("rw", [outbox, ...names.map((name) => db.table(name))], () =>
            work({
              pendingKeys: (limit) => outbox.limit(limit).primaryKeys(),
              pendingChanges: (keys) => outbox.bulkGet(keys),
              removePending: (keys) => outbox.bulkDelete(keys),
              put: (name, rows) =>
                (db.table(name) as Table<Record<string, unknown>, string>).bulkPut([...rows]),
            }),
          ),
      },
    });
  }
}
