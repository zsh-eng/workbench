// Shared IndexedDB connection. Callers pass transactions explicitly.
export function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function databaseNames() {
  return (await indexedDB.databases()).flatMap(({ name }) => (name ? [name] : []));
}
export async function databaseExists(name: string) {
  return (await databaseNames()).includes(name);
}
export function subscribeChanges(name: string, listener: Listener) {
  const listeners = changes.get(name) ?? new Set<Listener>();
  changes.set(name, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) changes.delete(name);
  };
}
export const deleteDatabase = (name: string) => result(indexedDB.deleteDatabase(name));

type Listener = (stores: readonly string[]) => void;
const changes = new Map<string, Set<Listener>>();
function notify(name: string, stores: readonly string[]) {
  changes.get(name)?.forEach((listener) => {
    // A subscriber cannot roll back a committed write. Do not tell callers to retry it.
    try {
      listener(stores);
    } catch (error) {
      console.error("Storage refresh failed", error);
    }
  });
}
// Speak the previous client's invalidation protocol while old tabs are open.
// Store names and primary-key ranges only. No record data leaves IndexedDB.
const channel =
  typeof window !== "undefined" && typeof window.BroadcastChannel === "function"
    ? new window.BroadcastChannel("x-storagemutated-1")
    : undefined;
if (channel)
  channel.onmessage = ({ data }) => {
    if (!data || typeof data !== "object") return;
    for (const name of changes.keys()) {
      const prefix = "idb://" + name + "/";
      const stores = Object.keys(data)
        .filter((path) => path.startsWith(prefix))
        .map((path) => path.slice(prefix.length).split("/")[0]!);
      if (stores.length) notify(name, stores);
    }
  };

function publish(name: string, stores: string[]) {
  const ranges: Record<string, unknown> = {};
  for (const store of stores) {
    for (const index of ["", ":dels"])
      ranges["idb://" + name + "/" + store + "/" + index] = { d: 1, from: -Infinity, to: [[]] };
  }
  try {
    channel?.postMessage(ranges);
  } catch (error) {
    console.error("Tab refresh failed", error);
  }
  notify(name, stores);
}

export class Database {
  private connection?: Promise<IDBDatabase>;
  private closed = false;
  constructor(
    readonly name: string,
    private version: number | undefined,
    private upgrade?: (
      db: IDBDatabase,
      tx: IDBTransaction,
      oldVersion: number,
    ) => void | Promise<void>,
  ) {}
  open() {
    if (this.connection) return this.connection;
    this.closed = false;
    const request = indexedDB.open(this.name, this.version);
    let upgradeError: unknown;
    request.onupgradeneeded = (event) => {
      const tx = request.transaction!;
      const abort = (error: unknown) => {
        upgradeError = error;
        try {
          tx.abort();
        } catch {
          /* already aborted */
        }
      };
      // An inspection must never create a missing database.
      if (!this.upgrade) return abort(new Error("Database does not exist"));
      try {
        Promise.resolve(this.upgrade(request.result, tx, event.oldVersion)).catch(abort);
      } catch (error) {
        abort(error);
      }
    };
    const opening = result(request)
      .then((db) => {
        if (this.connection !== opening) {
          db.close();
          throw new Error("Database closed");
        }
        db.onversionchange = () => this.close();
        db.onclose = () => {
          if (this.connection === opening) this.connection = undefined;
        };
        return db;
      })
      .catch((error) => {
        if (this.connection === opening) this.connection = undefined;
        throw upgradeError ?? error;
      });
    this.connection = opening;
    return opening;
  }
  isOpen() {
    return !!this.connection;
  }
  close() {
    this.closed = true;
    void this.connection?.then(
      (db) => db.close(),
      () => {},
    );
    this.connection = undefined;
  }
  delete() {
    this.close();
    return deleteDatabase(this.name);
  }
  subscribe(store: string, callback: () => void) {
    return subscribeChanges(this.name, (stores) => {
      if (stores.includes(store)) callback();
    });
  }
  // Work may await requests from this transaction only. A successful request
  // can still roll back, so publish changes only on transaction completion.
  async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
    changed?: Set<string>,
  ): Promise<T> {
    if (this.closed) throw new Error("Database closed");
    const db = await this.open();
    if (this.closed) throw new Error("Database closed");
    const tx = db.transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
    });
    let value: T;
    try {
      [value] = await Promise.all([work(tx), done]);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Already aborted by a request. */
      }
      await done.catch(() => {});
      // A queued read can reject with AbortError before the transaction
      // reports the real write failure (for example a full disk).
      if (tx.error && (error as DOMException | null)?.name === "AbortError") throw tx.error;
      throw error;
    }
    if (mode === "readwrite") {
      if (!changed || changed.size) publish(this.name, changed ? [...changed] : stores);
    }
    return value;
  }
}

export class Store<T> {
  constructor(
    protected db: Database,
    readonly name: string,
  ) {}
  get(key: string): Promise<T | undefined> {
    return this.db.run([this.name], "readonly", (tx) => result(tx.objectStore(this.name).get(key)));
  }
  count() {
    return this.db.run([this.name], "readonly", (tx) => result(tx.objectStore(this.name).count()));
  }
  toArray(): Promise<T[]> {
    return this.db.run([this.name], "readonly", (tx) => result(tx.objectStore(this.name).getAll()));
  }
  bulkGet(keys: string[]): Promise<(T | undefined)[]> {
    return this.db.run([this.name], "readonly", (tx) => getMany(tx.objectStore(this.name), keys));
  }
  put(row: T) {
    return this.bulkPut([row]);
  }
  bulkPut(rows: T[]) {
    return this.db.run([this.name], "readwrite", async (tx) => {
      const store = tx.objectStore(this.name);
      for (const row of rows) store.put(row);
    });
  }
  delete(key: string) {
    return this.db.run([this.name], "readwrite", (tx) =>
      result(tx.objectStore(this.name).delete(key)),
    );
  }
  clear() {
    return this.db.run([this.name], "readwrite", (tx) => result(tx.objectStore(this.name).clear()));
  }
}

export function getMany<T>(store: IDBObjectStore, keys: string[]): Promise<(T | undefined)[]> {
  return Promise.all(keys.map((key) => result(store.get(key))));
}
