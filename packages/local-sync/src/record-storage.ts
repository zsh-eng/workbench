import { sameScope } from "./client-state.js";
import { SyncScopeError } from "./errors.js";
import {
  type SyncScope,
  compareSyncVersions,
  decodeSyncKey,
  decodeSyncValue,
  type SyncPushChange,
  type SyncRecord,
} from "./protocol.js";
import type { SyncApplyResult, SyncEvent, SyncStorage } from "./storage.js";
/** Synced rows use a string `id` and a boolean `isDeleted` field. */
export interface SyncTableDefinition {
  schemaVersion: number;
  encode?: (row: Record<string, unknown>) => string;
  decode?: (value: string) => Record<string, unknown>;
}
export type SyncTableMap = Readonly<Record<string, SyncTableDefinition>>;

/** Every callback runs in one transaction covering the outbox and named tables. */
export interface RecordWrite {
  pendingKeys(limit: number): Promise<string[]>;
  pendingChanges(keys: string[]): Promise<(SyncPushChange | undefined)[]>;
  removePending(keys: string[]): Promise<unknown>;
  put(name: string, rows: readonly Record<string, unknown>[]): Promise<unknown>;
}

export interface RecordDatabase {
  pending(): Promise<SyncPushChange[]>;
  write(names: string[], work: (tx: RecordWrite) => Promise<void>): Promise<void>;
}

export interface PreparedRemoteRecord {
  source: SyncRecord;
  tableName: string;
  row: Record<string, unknown>;
}

/** Applies incoming data through a raw connection to avoid echoing remote writes. */
export class RecordSyncStorage implements SyncStorage<readonly PreparedRemoteRecord[]> {
  private readonly db: RecordDatabase;
  private readonly tables: SyncTableMap;
  private readonly onEvent: (event: SyncEvent) => void;

  constructor(options: {
    db: RecordDatabase;
    tables: SyncTableMap;
    onEvent?: (event: SyncEvent) => void;
  }) {
    this.db = options.db;
    this.tables = options.tables;
    this.onEvent = options.onEvent ?? (() => {});
  }
  getPendingChanges(): Promise<SyncPushChange[]> {
    return this.db.pending();
  }
  prepareRemoteRecords(records: readonly SyncRecord[]): PreparedRemoteRecord[] {
    return prepareRemoteRecords(records, this.tables);
  }
  applyRemoteRecords(prepared: readonly PreparedRemoteRecord[], localDeviceId: string) {
    return applyPreparedRemoteRecords(this.db, prepared, localDeviceId, this.onEvent);
  }
  reconcilePushResults(sent: readonly SyncPushChange[], prepared: readonly PreparedRemoteRecord[]) {
    return reconcilePushResults(this.db, sent, prepared, this.onEvent);
  }
}

// A short key probe covers the entire outbox. A full probe cannot rule
// out any missing keys. Keep the probe and reads inside the apply transaction.
async function competingEdits(tx: RecordWrite, keys: string[]) {
  const edits = new Map<string, SyncPushChange>();
  if (keys.length > 1) {
    const pending = await tx.pendingKeys(keys.length);
    if (!pending.length) return edits;
    if (pending.length < keys.length) {
      const candidates = new Set(pending);
      keys = keys.filter((key) => candidates.has(key));
    }
  }
  if (keys.length) {
    for (const change of await tx.pendingChanges(keys)) {
      if (change) edits.set(change.key, change);
    }
  }
  return edits;
}

/** Compare pending local versions and apply eligible remote rows atomically. */
async function applyPreparedRemoteRecords(
  db: RecordDatabase,
  prepared: readonly PreparedRemoteRecord[],
  localDeviceId: string,
  onEvent: (event: SyncEvent) => void,
): Promise<SyncApplyResult> {
  if (prepared.length === 0) {
    return { applied: 0, skipped: 0, keptLocal: [] };
  }

  const tables = getDomainTables(prepared);
  let applied = 0;
  const keptLocal: string[] = [];
  const events: SyncEvent[] = [];

  await db.write(tables, async (tx) => {
    const localChanges = await competingEdits(
      tx,
      prepared.map((record) => record.source.key),
    );
    const rowsByTable = new Map<string, Record<string, unknown>[]>();

    prepared.forEach((record) => {
      const localChange = localChanges.get(record.source.key);
      if (
        localChange !== undefined &&
        compareSyncVersions({ hlc: localChange.hlc, deviceId: localDeviceId }, record.source) > 0
      ) {
        keptLocal.push(record.source.key);
        events.push({
          phase: "pull",
          outcome: "kept-local",
          key: record.source.key,
        });
        return;
      }

      const rows = rowsByTable.get(record.tableName) ?? [];
      rows.push(record.row);
      rowsByTable.set(record.tableName, rows);
      applied += 1;
      events.push({
        phase: "pull",
        outcome: "applied",
        key: record.source.key,
      });
    });

    await putRemoteRows(tx, rowsByTable);
  });

  events.forEach(onEvent);
  return { applied, skipped: keptLocal.length, keptLocal };
}

/**
 * Reconcile only the exact outbox snapshot sent over the network. A local edit
 * made while the request is in flight has a new HLC and remains untouched.
 */
async function reconcilePushResults(
  db: RecordDatabase,
  sentChanges: readonly SyncPushChange[],
  preparedWinners: readonly PreparedRemoteRecord[],
  onEvent: (event: SyncEvent) => void,
): Promise<number> {
  const tables = getDomainTables(preparedWinners);
  let reconciled = 0;
  const events: SyncEvent[] = [];

  await db.write(tables, async (tx) => {
    const currentChanges = await tx.pendingChanges(sentChanges.map((change) => change.key));
    const resolvedKeys: string[] = [];
    const rowsByTable = new Map<string, Record<string, unknown>[]>();

    sentChanges.forEach((sentChange, index) => {
      const currentChange = currentChanges[index];
      if (currentChange === undefined || !sameSyncChange(currentChange, sentChange)) {
        events.push({
          phase: "push",
          outcome: "edited-in-flight",
          key: sentChange.key,
        });
        return;
      }

      const winner = preparedWinners[index]!;
      events.push({
        phase: "push",
        outcome: winnerMatchesChange(winner.source, sentChange) ? "acknowledged" : "replaced",
        key: sentChange.key,
      });
      if (!winnerMatchesChange(winner.source, sentChange)) {
        const rows = rowsByTable.get(winner.tableName) ?? [];
        rows.push(winner.row);
        rowsByTable.set(winner.tableName, rows);
      }
      resolvedKeys.push(sentChange.key);
      reconciled += 1;
    });

    await putRemoteRows(tx, rowsByTable);
    await tx.removePending(resolvedKeys);
  });

  events.forEach(onEvent);
  return reconciled;
}

function prepareRemoteRecords(
  records: readonly SyncRecord[],
  tables: SyncTableMap,
): PreparedRemoteRecord[] {
  const seenKeys = new Set<string>();

  return records.map((record) => {
    if (seenKeys.has(record.key)) {
      throw new Error(`Sync response contains duplicate key ${record.key}`);
    }
    seenKeys.add(record.key);

    const [tableName, rowId] = decodeSyncKey(record.key);
    const definition = Object.hasOwn(tables, tableName) ? tables[tableName] : undefined;
    if (!definition) {
      throw new Error(`Sync response targets unknown table ${tableName}`);
    }
    if (record.schemaVersion !== definition.schemaVersion) {
      throw new Error(`Unsupported schema version ${record.schemaVersion} for ${record.key}`);
    }

    const value = (definition.decode ?? decodeSyncValue<unknown>)(record.value);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Sync value for ${record.key} must be an object`);
    }

    const row = value as Record<string, unknown>;
    if (row.id !== rowId) {
      throw new Error(`Sync value ID does not match key ${record.key}`);
    }
    if (typeof record.isDeleted !== "boolean" || row.isDeleted !== record.isDeleted) {
      throw new Error(`Sync deletion state does not match value ${record.key}`);
    }

    return { source: record, tableName, row };
  });
}

function getDomainTables(records: readonly PreparedRemoteRecord[]) {
  return [...new Set(records.map((record) => record.tableName))];
}

async function putRemoteRows(
  tx: RecordWrite,
  rowsByTable: ReadonlyMap<string, readonly Record<string, unknown>[]>,
) {
  for (const [name, rows] of rowsByTable) await tx.put(name, rows);
}

function sameSyncChange(left: SyncPushChange, right: SyncPushChange): boolean {
  return (
    left.key === right.key &&
    left.value === right.value &&
    left.schemaVersion === right.schemaVersion &&
    left.isDeleted === right.isDeleted &&
    left.hlc.wallTimeMs === right.hlc.wallTimeMs &&
    left.hlc.counter === right.hlc.counter
  );
}

function winnerMatchesChange(winner: SyncRecord, change: SyncPushChange): boolean {
  return sameSyncChange(winner, change);
}

/**
 * Keep an immutable copy of the stream identity beside the outbox. Losing
 * localStorage must not authorize a new epoch to claim unsent records.
 * Use one guard per open database, shared by record and file clients.
 */
export function createRecordScopeGuard(bind: (scope: SyncScope) => Promise<SyncScope>) {
  let binding: Promise<SyncScope> | undefined;
  return async (scope: SyncScope) => {
    binding ??= bind(scope).catch((error) => {
      binding = undefined;
      throw error;
    });
    if (!sameScope(await binding, scope))
      throw new SyncScopeError(
        "Stored records belong to a different account or server epoch. Local edits were preserved.",
      );
  };
}
