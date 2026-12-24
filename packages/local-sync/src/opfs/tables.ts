import { ReplicaError } from "./errors.js";
import {
  checkSyncValueSize,
  encodeSyncKey,
  syncTablePrefix,
} from "../protocol.js";
import { prepareRemoteRecords, type SyncTableMap } from "../tables.js";
import { version, type Row } from "./replica.js";
import {
  bind,
  sync,
  type Database,
  type PassOptions,
  type Stream,
} from "./client.js";

export interface TableEdit {
  readonly key: string;
  readonly value: string;
  readonly isDeleted: boolean;
  readonly schemaVersion: number;
  readonly expected: string | null;
}
export interface DomainRow {
  id: string;
  isDeleted: boolean;
}

/** Use the app's existing codecs on both storage paths. IDs are table
 * scoped. A deleted row still carries the version needed to restore it. */
export function bindTables<Schema extends { [K in keyof Schema]: DomainRow }>(
  db: Database,
  stream: Stream,
  tables: SyncTableMap & Record<keyof Schema, SyncTableMap[string]>,
) {
  const pinned = structuredClone(stream);
  const run = bind(db, pinned);
  // Prepared edits belong to this particular connection, including for
  // inserts which have no prior version to protect them after a switch.
  const issued = new WeakSet<TableEdit>();
  type Name = keyof Schema & string;
  function table<K extends Name>(name: K) {
    const definition = Object.hasOwn(tables, name) && tables[name];
    if (!definition) throw new Error("Unknown sync table");
    const prefix = syncTablePrefix(name);
    function project(records: Row[]) {
      return prepareRemoteRecords(records, tables, true).map(
        ({ row, source, tableName }) => {
          if (tableName !== name) throw new Error("Unexpected table");
          return { row: row as unknown as Schema[K], version: version(source) };
        },
      );
    }
    return {
      async get(id: string) {
        return project(
          await run({ op: "read", keys: [encodeSyncKey(name, id)] }),
        )[0];
      },
      async page(after?: string, limit = 100) {
        const records = await run({
          op: "scan",
          prefix,
          after: after === undefined ? undefined : encodeSyncKey(name, after),
          limit,
        });
        const items = project(records);
        return {
          items,
          next: items.length === limit ? items.at(-1)!.row.id : undefined,
        };
      },
      // Keep the version explicit at call sites. Null means insert only.
      edit(row: Schema[K], expected: string | null): TableEdit {
        const key = encodeSyncKey(name, row.id);
        const value = checkSyncValueSize(
          definition.encode
            ? definition.encode(Object.fromEntries(Object.entries(row)))
            : JSON.stringify(row),
          key,
        );
        const edit = Object.freeze({
          key,
          value,
          isDeleted: row.isDeleted,
          schemaVersion: definition.schemaVersion,
          expected,
        });
        issued.add(edit);
        return edit;
      },
    };
  }
  return {
    table,
    stats: () => run({ op: "stats" }),
    sync: (options: Omit<PassOptions, "tables"> = {}, signal?: AbortSignal) =>
      sync(db, pinned, signal, { ...options, tables }),
    async commit(input: readonly TableEdit[], now = Date.now()) {
      const edits = [...input];
      if (edits.some((edit) => !issued.has(edit)))
        throw new ReplicaError(
          "profile_changed",
          "Edit belongs to a different replica",
        );
      if (
        edits.some(
          (e) =>
            typeof e.value !== "string" ||
            (e.expected !== null && typeof e.expected !== "string"),
        )
      )
        throw new Error("Invalid table edit");
      prepareRemoteRecords(edits, tables, true);
      return run({ op: "edit", edits, now });
    },
  };
}
