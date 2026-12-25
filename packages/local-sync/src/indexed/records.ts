import { Database, getMany, result } from "./connection.js";
import {
  checkSyncValueSize,
  encodeSyncKey,
  syncScopeSchema,
  type SyncHlc,
  type SyncPushChange,
} from "../protocol.js";
import {
  createRecordScopeGuard,
  type RecordDatabase,
  type RecordWrite,
  type SyncTableMap,
} from "../record-storage.js";

type Schema = Record<string, string>;
type Capture = { tables: SyncTableMap; clock: (count: number) => readonly SyncHlc[] };
const outbox = "_sync_outbox";

// Existing inline keys and index names are part of the on-disk format.
// The first field is the primary key. & marks unique, [a+b] a compound key.
export function ensureStores(db: IDBDatabase, tx: IDBTransaction, schema: Schema) {
  for (const [name, fields] of Object.entries(schema)) {
    const [key, ...indexes] = fields.split(/,\s*/);
    const store = db.objectStoreNames.contains(name)
      ? tx.objectStore(name)
      : db.createObjectStore(name, { keyPath: key! });
    const wanted = new Set(indexes.map((field) => field.replace(/^&/, "")));
    for (const index of Array.from(store.indexNames))
      if (!wanted.has(index)) store.deleteIndex(index);
    for (const index of wanted) {
      if (store.indexNames.contains(index)) continue;
      store.createIndex(index, index.startsWith("[") ? index.slice(1, -1).split("+") : index, {
        unique: indexes.includes("&" + index),
      });
    }
  }
}

interface Scope {
  tx: IDBTransaction;
  changed: Set<string>;
}
type Named = { name: string };
export class IndexedRecords implements RecordDatabase {
  private connection: Database;
  private scope?: Scope;
  private names: string[] = [];
  private capture?: Capture;
  version = 0;
  constructor(
    readonly name: string,
    version?: number,
    schema?: Schema,
    migrate?: (
      db: IDBDatabase,
      tx: IDBTransaction,
      oldVersion: number,
      records: IndexedRecords,
    ) => Promise<void>,
  ) {
    this.names = Object.keys(schema ?? {});
    this.connection = new Database(
      name,
      version,
      schema
        ? (db, tx, old) => {
            ensureStores(db, tx, schema);
            return migrate?.(db, tx, old, this.scoped(tx, new Set()));
          }
        : undefined,
    );
  }
  async open() {
    const db = await this.connection.open();
    this.names = Array.from(db.objectStoreNames);
    this.version = db.version;
  }
  isOpen() {
    return this.connection.isOpen();
  }
  close() {
    this.connection.close();
  }
  delete() {
    return this.connection.delete();
  }
  get tables() {
    return this.names.map((name) => this.table(name));
  }
  table<T = Record<string, unknown>>(name: string) {
    return new RecordTable<T>(this, name);
  }
  get _sync_outbox() {
    return this.table<SyncPushChange>(outbox);
  }
  captureWrites(tables: SyncTableMap, clock: Capture["clock"]) {
    this.capture = { tables, clock };
  }
  afterCommit(run: () => void) {
    if (this.scope) this.scope.tx.addEventListener("complete", run, { once: true });
    else run();
  }
  private scoped(tx: IDBTransaction, changed: Set<string>) {
    const scoped = Object.create(this) as this;
    scoped.scope = { tx, changed };
    return scoped;
  }
  // A scoped handle binds all reads and nested writes to the same transaction.
  // Never keep a current transaction on the shared connection.
  async transaction<T>(
    mode: "r" | "rw",
    tables: Named | Named[],
    work: (db: this) => Promise<T> | T,
  ): Promise<T> {
    if (this.scope) return work(this);
    const stores = (Array.isArray(tables) ? tables : [tables]).map((t) => t.name);
    if (mode === "rw" && stores.some((name) => this.capture?.tables[name])) stores.push(outbox);
    const changed = new Set<string>();
    return this.connection.run(
      stores,
      mode === "rw" ? "readwrite" : "readonly",
      async (tx) => {
        return work(this.scoped(tx, changed));
      },
      changed,
    );
  }
  store(name: string) {
    return this.scope!.tx.objectStore(name);
  }
  changed(name: string) {
    this.scope!.changed.add(name);
  }
  synced(name: string) {
    return this.capture?.tables[name] !== undefined;
  }
  save<T>(name: string, rows: readonly T[], method: "add" | "put") {
    const store = this.store(name);
    const definition = this.capture?.tables[name];
    if (!rows.length) return;
    this.changed(name);
    if (!definition) {
      for (const row of rows) store[method](row);
      return;
    }
    const stamps = this.capture!.clock(rows.length);
    if (stamps.length !== rows.length)
      throw new Error("HLC batch length must match the mutation batch length");
    const pending = this.store(outbox);
    this.changed(outbox);
    rows.forEach((row, i) => {
      const record = row as Record<string, unknown>;
      if (typeof record.id !== "string" || !record.id)
        throw new Error("Synced rows require a string id");
      const key = encodeSyncKey(name, record.id);
      const value = { ...record, isDeleted: record.isDeleted === true };
      const encoded = definition.encode ? definition.encode(value) : JSON.stringify(value);
      const change: SyncPushChange = {
        key,
        value: checkSyncValueSize(encoded, key),
        hlc: stamps[i]!,
        schemaVersion: definition.schemaVersion,
        isDeleted: value.isDeleted,
      };
      store[method](value);
      pending.put(change);
    });
  }
  pending() {
    return this._sync_outbox.toArray();
  }
  write(names: string[], work: (tx: RecordWrite) => Promise<void>) {
    if (this.capture) throw new Error("Remote writes require a raw connection");
    return this.transaction(
      "rw",
      [outbox, ...names].map((name) => ({ name })),
      async (db) => {
        const pending = db.store(outbox);
        await work({
          pendingKeys: (limit) => result(pending.getAllKeys(undefined, limit)) as Promise<string[]>,
          pendingChanges: (keys) => getMany<SyncPushChange>(pending, keys),
          removePending: (keys) => db._sync_outbox.bulkDelete(keys),
          put: async (name, rows) => db.save(name, rows, "put"),
        });
      },
    );
  }
}

export function createIndexedScopeGuard(db: IndexedRecords, name = "_sync_metadata") {
  return createRecordScopeGuard((scope) =>
    db.transaction("rw", { name }, async (current) => {
      const table = current.table(name);
      const key = "syncScope";
      const row = await table.get(key);
      if (row) return syncScopeSchema.parse(row.value);
      await table.add({ key, value: scope });
      return scope;
    }),
  );
}

export class RecordTable<T> {
  constructor(
    private db: IndexedRecords,
    readonly name: string,
  ) {}
  private read<R>(fn: (store: IDBObjectStore) => Promise<R>) {
    return this.db.transaction("r", this, (db) => fn(db.store(this.name)));
  }
  get(key: string): Promise<T | undefined> {
    return this.read((store) => result(store.get(key)));
  }
  bulkGet(keys: string[]) {
    return this.read((store) => getMany<T>(store, keys));
  }
  count() {
    return this.read((store) => result(store.count()));
  }
  toArray(): Promise<T[]> {
    return this.read((store) => result(store.getAll()));
  }
  byIndex(index: string, key?: IDBValidKey | IDBKeyRange): Promise<T[]> {
    return this.read((store) => result(store.index(index).getAll(key)));
  }
  first(index?: string, key?: IDBValidKey): Promise<T | undefined> {
    return this.read(
      async (store) => (await result((index ? store.index(index) : store).getAll(key, 1)))[0],
    );
  }
  // Stop at the first eligible upload or live reading state. A large queue
  // must not be copied into memory again for every file that finishes.
  findByIndex(
    index: string,
    accept: (row: T) => boolean,
    range?: IDBKeyRange,
    direction: IDBCursorDirection = "next",
  ): Promise<T | undefined> {
    return this.read(
      (store) =>
        new Promise((resolve, reject) => {
          const request = store.index(index).openCursor(range, direction);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const cursor = request.result;
            try {
              if (!cursor || accept(cursor.value)) resolve(cursor?.value);
              else cursor.continue();
            } catch (error) {
              reject(error);
            }
          };
        }),
    );
  }
  getByKeys(index: string, keys: IDBValidKey[]): Promise<T[]> {
    return this.read(async (store) => {
      const source = store.index(index);
      return (await Promise.all(keys.map((key) => result(source.get(key))))).filter(
        (row) => row !== undefined,
      );
    });
  }
  private save(row: T, method: "put" | "add") {
    return this.db.transaction("rw", this, (db) => {
      db.save(this.name, [row], method);
      return (row as Record<string, string>)[db.store(this.name).keyPath as string]!;
    });
  }
  add(row: T) {
    return this.save(row, "add");
  }
  put(row: T) {
    return this.save(row, "put");
  }
  bulkPut(rows: readonly T[]) {
    return this.db.transaction("rw", this, (db) => db.save(this.name, rows, "put"));
  }
  bulkAdd(rows: readonly T[]) {
    return this.db.transaction("rw", this, (db) => db.save(this.name, rows, "add"));
  }
  update(key: string, patch: Partial<T>) {
    return this.db.transaction("rw", this, async (db) => {
      const table = db.table<T>(this.name);
      const row = await table.get(key);
      if (row) await table.put({ ...row, ...patch });
    });
  }
  delete(key: string) {
    return this.bulkDelete([key]);
  }
  bulkDelete(keys: readonly string[]) {
    return this.db.transaction("rw", this, async (db) => {
      if (!keys.length) return;
      const store = db.store(this.name);
      if (db.synced(this.name)) {
        const rows = await getMany<Record<string, unknown>>(store, [...keys]);
        db.save(
          this.name,
          rows.flatMap((row) => (row ? [{ ...row, isDeleted: true }] : [])),
          "put",
        );
      } else {
        db.changed(this.name);
        for (const key of keys) store.delete(key);
      }
    });
  }
  deleteByIndex(index: string, key: IDBValidKey) {
    return this.db.transaction("rw", this, async (db) => {
      const source = db.store(this.name).index(index);
      if (db.synced(this.name)) {
        const rows = await result(source.getAll(key));
        db.save(
          this.name,
          rows.map((row) => ({ ...row, isDeleted: true })),
          "put",
        );
      } else {
        await db.table(this.name).bulkDelete((await result(source.getAllKeys(key))) as string[]);
      }
    });
  }
  clear() {
    return this.db.transaction("rw", this, async (db) => {
      const store = db.store(this.name);
      if (db.synced(this.name)) {
        const rows = await result(store.getAll());
        db.save(
          this.name,
          rows.map((row) => ({ ...row, isDeleted: true })),
          "put",
        );
      } else {
        db.changed(this.name);
        store.clear();
      }
    });
  }
}
