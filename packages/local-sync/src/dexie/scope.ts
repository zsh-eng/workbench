import type { Table } from "dexie";
import { createRecordScopeGuard } from "../record-storage.js";
import { syncScopeSchema, type SyncScope } from "../protocol.js";

/**
 * Keep an immutable copy of the stream identity beside the outbox. Losing
 * localStorage must not authorize a new epoch to claim unsent records.
 * Use one guard per open database, shared by record and file clients.
 */
export function createDexieScopeGuard(table: Table<{ key: string; value: unknown }, string>) {
  const key = "syncScope";
  function bind(scope: SyncScope) {
    return table.db.transaction("rw", table, async () => {
      const row = await table.get(key);
      if (row) return syncScopeSchema.parse(row.value);
      await table.add({ key, value: scope });
      return scope;
    });
  }
  return createRecordScopeGuard(bind);
}
