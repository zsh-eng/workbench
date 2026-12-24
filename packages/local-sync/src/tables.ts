import {
  decodeSyncKey,
  decodeSyncValue,
  encodeSyncKey,
  type SyncRecord,
} from "./protocol.js";

/** Synced rows use a string `id` and a boolean `isDeleted` field. */
export interface SyncTableDefinition {
  schemaVersion: number;
  encode?: (row: Record<string, unknown>) => string;
  decode?: (value: string) => Record<string, unknown>;
}
export type SyncTableMap = Readonly<Record<string, SyncTableDefinition>>;

export interface PreparedRemoteRecord {
  source: SyncRecord;
  tableName: string;
  row: Record<string, unknown>;
}

export function prepareRemoteRecords<
  R extends Pick<SyncRecord, "key" | "value" | "schemaVersion" | "isDeleted">,
>(records: readonly R[], tables: SyncTableMap, canonical = false) {
  const seenKeys = new Set<string>();

  return records.map((record) => {
    if (seenKeys.has(record.key)) {
      throw new Error(`Sync response contains duplicate key ${record.key}`);
    }
    seenKeys.add(record.key);

    const [tableName, rowId] = decodeSyncKey(record.key);
    if (canonical && encodeSyncKey(tableName, rowId) !== record.key)
      throw new Error("Noncanonical table key");
    const definition = Object.hasOwn(tables, tableName)
      ? tables[tableName]
      : undefined;
    if (!definition) {
      throw new Error(`Sync response targets unknown table ${tableName}`);
    }
    if (record.schemaVersion !== definition.schemaVersion) {
      throw new Error(
        `Unsupported schema version ${record.schemaVersion} for ${record.key}`,
      );
    }

    const value = (definition.decode ?? decodeSyncValue<unknown>)(record.value);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Sync value for ${record.key} must be an object`);
    }

    const row = value as Record<string, unknown>;
    if (row.id !== rowId) {
      throw new Error(`Sync value ID does not match key ${record.key}`);
    }
    if (
      typeof record.isDeleted !== "boolean" ||
      row.isDeleted !== record.isDeleted
    ) {
      throw new Error(`Sync deletion state does not match value ${record.key}`);
    }

    return { source: record, tableName, row };
  });
}
