import type { Dexie, Table } from "dexie";
import type { SyncPushChange } from "../protocol.js";

export const SYNC_OUTBOX_TABLE = "_sync_outbox";

export type { SyncTableMap, SyncTableDefinition } from "../record-storage.js";

/** A raw connection must not install mutation interception. */
export type SyncDexieDatabase = Dexie & {
  _sync_outbox: Table<SyncPushChange, string>;
};
