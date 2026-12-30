import {
  compareSyncHlc,
  observeSyncHlc,
  tickSyncHlcBatch,
  type SyncClientStateStore,
  type SyncHlc,
  type SyncPushChange,
  type SyncRecord,
  type SyncStorage,
} from "@zsh-eng/local-sync";
import { namespaceRange, promised, transact } from "./idb";
import { encodeSorted } from "./swift";

export type Fields = Record<string, unknown>;
type Stored = SyncRecord & { ns: string };

/**
 * An edit that this browser has not uploaded. A field edit applies to the
 * latest record when it is sent, so another device's change to a different
 * field survives, as in the phone's merge. A whole value replaces the record.
 */
type Pending = {
  ns: string;
  key: string;
  hlc: SyncHlc;
  rev: number;
  /** The explicit Save behind an otherwise low-priority library insert. */
  saveIntent?: SyncHlc;
  /** Explicit fields changed before the provisional insert was acknowledged. */
  saveFields?: Fields;
  undoInitialBy?: string;
  patch?: Fields;
  base?: Fields;
  value?: string;
  isDeleted?: boolean;
};

type Snapshot = { key: string; row?: Stored; pending?: Pending };
type Write = {
  key: string;
  value: string;
  isDeleted?: boolean;
  initialOnly?: boolean;
  undoInitialBy?: string;
};
type View = { value: string; isDeleted: boolean };

const same = (left: unknown, right: unknown) =>
  encodeSorted(left) === encodeSorted(right);

/** Null removes a field, as Swift omits nil optionals. */
function applyFields(value: Fields, patch: Fields): Fields {
  const next = { ...value };
  for (const [key, item] of Object.entries(patch))
    if (item === null) delete next[key];
    else next[key] = item;
  return next;
}

/**
 * One namespace's records in IndexedDB, with an in-memory copy for the UI.
 * Every write commits to IndexedDB before the copy and listeners change.
 */
export class RecordStorage implements SyncStorage<readonly SyncRecord[]> {
  private rows = new Map<string, Stored>();
  private pending = new Map<string, Pending>();
  private readonly peers: BroadcastChannel | undefined;
  /** Edits and remote records apply one at a time, each to the state the last one committed. */
  private lock: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(keys: string[]) => void>();
  /** Changes whenever a record changes. */
  revision = 0;
  /** Measures each committed page as `arctic:commit` (the first sync). */
  timeCommits = false;
  /** While set, pulled pages wait for it before they commit (Session). */
  hold: Promise<unknown> | undefined;

  constructor(
    private readonly db: IDBDatabase,
    readonly ns: string,
    private readonly clock: SyncClientStateStore,
    /** Restores invariants after fields merge, such as "unsaved is not archived". */
    private readonly normalize: (fields: Fields) => Fields = (fields) => fields,
  ) {
    if (typeof BroadcastChannel !== "undefined") {
      this.peers = new BroadcastChannel("sync:" + db.name + ":" + ns);
      this.peers.onmessage = ({ data }) => {
        if (
          !Array.isArray(data) ||
          !data.every((key) => typeof key === "string")
        )
          return;
        void this.serial(async () => {
          const state = await transact(
            this.db,
            ["records", "outbox"],
            "readonly",
            (tx) => Promise.all(data.map((key) => this.read(tx, key))),
          );
          this.publish(state, false);
        }).catch((error) => {
          if (this.peers?.onmessage)
            console.error("Could not refresh shared library", error);
        });
      };
    }
  }

  close() {
    if (this.peers) {
      this.peers.onmessage = null;
      this.peers.close();
    }
  }

  async load() {
    await transact(this.db, ["records", "outbox"], "readonly", async (tx) => {
      const [rows, pending] = await Promise.all([
        promised<Stored[]>(
          tx.objectStore("records").getAll(namespaceRange(this.ns)),
        ),
        promised<Pending[]>(
          tx.objectStore("outbox").getAll(namespaceRange(this.ns)),
        ),
      ]);
      this.rows = new Map(rows.map((row) => [row.key, row]));
      this.pending = new Map(pending.map((item) => [item.key, item]));
    });
  }

  subscribe(listener: (keys: string[]) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get size() {
    return this.rows.size;
  }

  get pendingCount() {
    return this.pending.size;
  }

  keys() {
    return new Set([...this.rows.keys(), ...this.pending.keys()]);
  }

  /** The record as this browser shows it: the synced value with unsent edits applied. */
  view(key: string): View | undefined {
    return this.project(this.rows.get(key), this.pending.get(key));
  }

  private project(
    row: Stored | undefined,
    pending: Pending | undefined,
  ): View | undefined {
    if (!pending) return row;
    if (pending.patch) {
      if (!row || row.isDeleted) return row;
      return { value: this.merged(row, pending.patch), isDeleted: false };
    }
    return { value: pending.value!, isDeleted: pending.isDeleted ?? false };
  }

  /** Read the durable pair inside the transaction that will change it.
   * Another tab may have edited the key since this view was projected. */
  private async read(
    tx: IDBTransaction,
    key: string,
    checkOutbox = true,
  ): Promise<Snapshot> {
    const id = [this.ns, key];
    const [row, pending] = await Promise.all([
      promised<Stored | undefined>(tx.objectStore("records").get(id)),
      checkOutbox
        ? promised<Pending | undefined>(tx.objectStore("outbox").get(id))
        : undefined,
    ]);
    return { key, row, pending };
  }

  private publish(state: Snapshot[], broadcast = true) {
    this.projectRows(state);
    this.notify(state, broadcast);
  }
  private projectRows(state: Snapshot[]) {
    if (!state.length) return;
    for (const { key, row, pending } of state) {
      if (row) this.rows.set(key, row);
      else this.rows.delete(key);
      if (pending) this.pending.set(key, pending);
      else this.pending.delete(key);
    }
  }
  private notify(state: Snapshot[], broadcast = true) {
    if (!state.length) return;
    const keys = state.map((item) => item.key);
    if (broadcast && this.peers?.onmessage) this.peers.postMessage(keys);
    this.emit(keys);
  }

  edit(key: string, fields: Fields) {
    return this.serial(async () => {
      const item = await transact(
        this.db,
        ["records", "outbox"],
        "readwrite",
        (tx) => this.putEdit(tx, key, fields),
      );
      this.publish([item]);
    });
  }

  /** Commit both namespaces together. Acquire local queues in library → reading order. */
  editWithReading(
    key: string,
    fields: Fields,
    reading: RecordStorage,
    changes: Write[],
  ) {
    if (
      this.ns !== "arctic" ||
      reading.ns !== "arctic-reading" ||
      this.db !== reading.db
    )
      throw new Error("Invalid Arctic shelf stores");
    return this.serial(() =>
      reading.serial(async () => {
        const [item, items] = await transact(
          this.db,
          ["records", "outbox"],
          "readwrite",
          (tx) =>
            Promise.all([
              this.putEdit(tx, key, fields),
              reading.putWrites(tx, changes),
            ]),
        );
        this.projectRows([item]);
        reading.projectRows(items);
        this.notify([item]);
        reading.notify(items);
      }),
    );
  }

  private async putEdit(
    tx: IDBTransaction,
    key: string,
    fields: Fields,
  ): Promise<Snapshot> {
    const { row, pending: previous } = await this.read(tx, key);
    // A record saved here and not yet uploaded has only its whole value.
    const live =
      previous?.value !== undefined
        ? !previous.isDeleted
        : !!row && !row.isDeleted;
    if (!live) throw new Error("This article is no longer in your library.");
    const next: Pending = {
      ns: this.ns,
      key,
      hlc: this.tick(row, previous),
      rev: (previous?.rev ?? 0) + 1,
    };
    if (previous?.value !== undefined) {
      // A field edit after a whole-value write changes that value.
      next.value = encodeSorted(
        this.normalize(applyFields(JSON.parse(previous.value), fields)),
      );
      next.isDeleted = previous.isDeleted;
      if (previous.saveIntent) {
        // The whole row still contains guessed defaults. Until the first
        // pull or push resolves them, only explicit edits can win a merge.
        next.saveIntent = next.hlc;
        next.saveFields = { ...previous.saveFields, ...fields };
        next.hlc = previous.hlc;
      }
    } else {
      next.patch = { ...(previous?.patch ?? {}), ...fields };
      next.base = previous?.base ?? JSON.parse(row!.value);
    }
    tx.objectStore("outbox").put(next);
    return { key, row, pending: next };
  }

  write(changes: Write[]) {
    return this.serial(async () => {
      const items = await transact(
        this.db,
        ["records", "outbox"],
        "readwrite",
        (tx) => this.putWrites(tx, changes),
      );
      this.publish(items);
    });
  }

  private async putWrites(tx: IDBTransaction, changes: Write[]) {
    const state = await Promise.all(
      changes.map((change) => this.read(tx, change.key)),
    );
    for (const [i, change] of changes.entries()) {
      const item = state[i]!;
      const existing = this.project(item.row, item.pending);
      if (change.initialOnly && existing && !existing.isDeleted) continue;
      // An offline capture may be racing an existing copy or phone save.
      // Use the minimum logical clock for unseen defaults. Even if a real
      // edit lands between pull and push, it wins at the server. Explicit
      // resaves over a known deletion still advance the ordinary clock.
      // Undo of an unseen capture should beat our provisional insert but
      // never delete a phone save that has not reached this device yet.
      const cancelling =
        change.undoInitialBy &&
        change.isDeleted &&
        (item.pending ?? item.row)?.hlc.wallTimeMs === 0;
      if (
        change.undoInitialBy &&
        item.row &&
        !item.row.isDeleted &&
        item.row.deviceId !== change.undoInitialBy
      )
        continue;
      item.pending = {
        ns: this.ns,
        key: change.key,
        hlc: cancelling
          ? { wallTimeMs: 0, counter: 1 }
          : change.initialOnly && !existing
            ? { wallTimeMs: 0, counter: 0 }
            : this.tick(item.row, item.pending),
        ...(cancelling && { undoInitialBy: change.undoInitialBy }),
        ...(change.initialOnly &&
        !existing &&
        this.ns === "arctic" &&
        change.key.startsWith("library/")
          ? { saveIntent: this.tick() }
          : {}),
        rev: (item.pending?.rev ?? 0) + 1,
        value: change.value,
        isDeleted: change.isDeleted ?? false,
      };
      tx.objectStore("outbox").put(item.pending);
    }
    return state;
  }

  async getPendingChanges(): Promise<SyncPushChange[]> {
    return transact(this.db, ["records", "outbox"], "readonly", async (tx) => {
      const pending = await promised<Pending[]>(
        tx.objectStore("outbox").getAll(namespaceRange(this.ns)),
      );
      const rows = await Promise.all(
        pending.map((item) =>
          item.patch
            ? promised<Stored | undefined>(
                tx.objectStore("records").get([this.ns, item.key]),
              )
            : undefined,
        ),
      );
      const changes: SyncPushChange[] = [];
      pending.forEach((item, i) => {
        const row = rows[i];
        if (item.patch && (!row || row.isDeleted)) return;
        const view = this.project(row, item);
        if (view)
          changes.push({
            key: item.key,
            value: view.value,
            isDeleted: view.isDeleted,
            schemaVersion: 1,
            hlc: item.hlc,
          });
      });
      return changes;
    });
  }

  prepareRemoteRecords(records: readonly SyncRecord[]) {
    const keys = new Set<string>();
    for (const record of records) {
      if (keys.has(record.key))
        throw new Error(`Sync response repeats ${record.key}`);
      keys.add(record.key);
    }
    return records;
  }

  async applyRemoteRecords(records: readonly SyncRecord[]) {
    if (records.length === 0) return { applied: 0, skipped: 0 };
    if (this.hold) await this.hold;
    await this.commitRemote(records.map((record) => ({ record })));
    return { applied: records.length, skipped: 0 };
  }

  async reconcilePushResults(
    sent: readonly SyncPushChange[],
    winners: readonly SyncRecord[],
  ) {
    await this.commitRemote(
      winners.map((record, index) => ({ record, sent: sent[index] })),
    );
    return sent.length;
  }

  /** Records whose fields this browser changed: the base, the edit and the newer record merge. */
  private rebase(pending: Pending, record: SyncRecord): Pending | null {
    // A pull precedes each push. Even another extension's (0,0) insert
    // wins over cancellation of our own provisional (0,0) insert.
    if (pending.undoInitialBy && pending.undoInitialBy !== record.deviceId)
      return null;
    // Another device may have visited but never saved the URL. Merge
    // only the user's Save and subsequent edits, preserving remote fields.
    if (
      pending.saveIntent &&
      pending.value &&
      !record.isDeleted &&
      compareSyncHlc(record.hlc, pending.saveIntent) < 0
    ) {
      const base = JSON.parse(record.value);
      const patch: Fields = { ...pending.saveFields };
      if (!base.saved && patch.saved !== false) {
        patch.saved = true;
        patch.savedAt = JSON.parse(pending.value).savedAt;
      }
      if (Object.keys(patch).some((key) => !same(base[key], patch[key])))
        return {
          ns: pending.ns,
          key: pending.key,
          rev: pending.rev + 1,
          hlc: pending.saveIntent,
          base,
          patch,
        };
    }
    const later = compareSyncHlc(record.hlc, pending.hlc) >= 0;
    if (!pending.patch) return later ? null : pending;
    if (record.isDeleted) return null;
    const value = JSON.parse(record.value) as Fields;
    const patch = { ...pending.patch };
    // A later edit of the same field on another device wins that field.
    if (later)
      for (const field of Object.keys(patch))
        if (!same(value[field], pending.base?.[field])) delete patch[field];
    if (
      Object.keys(patch).length === 0 ||
      encodeSorted(this.normalize(applyFields(value, patch))) === record.value
    )
      return null;
    return {
      ...pending,
      patch,
      base: value,
      rev: pending.rev + 1,
      hlc: later ? this.tick(record, pending) : pending.hlc,
    };
  }

  private commitRemote(items: { record: SyncRecord; sent?: SyncPushChange }[]) {
    return this.serial(() => this.commitRemoteNow(items));
  }

  private async commitRemoteNow(
    items: { record: SyncRecord; sent?: SyncPushChange }[],
  ) {
    if (!items.length) return;
    const start = performance.now();
    const state = await transact(
      this.db,
      ["records", "outbox"],
      "readwrite",
      async (tx) => {
        const records = tx.objectStore("records");
        const outbox = tx.objectStore("outbox");
        // Restore pages usually have few pending edits. A bounded key scan
        // lets us skip misses without cloning pending article bodies.
        const keys =
          items.length > 1
            ? await promised(
                outbox.getAllKeys(namespaceRange(this.ns), items.length),
              )
            : undefined;
        const pending =
          keys && keys.length < items.length
            ? new Set(keys.map((key) => (key as [string, string])[1]))
            : undefined;
        const snapshots = await Promise.all(
          items.map(({ record }) =>
            this.read(tx, record.key, pending?.has(record.key)),
          ),
        );
        for (const [index, { record, sent }] of items.entries()) {
          const snapshot = snapshots[index]!;
          if (snapshot.row && snapshot.row.serverSeq > record.serverSeq)
            continue;
          const current = snapshot.pending;
          const view = current && this.project(snapshot.row, current);
          snapshot.row = { ...record, ns: this.ns };
          records.put(snapshot.row);
          if (!current) continue;
          const changedDuringPush =
            sent &&
            (compareSyncHlc(sent.hlc, current.hlc) !== 0 ||
              sent.value !== view?.value ||
              sent.isDeleted !== view.isDeleted);
          // Even a stale reply resolves the base of a provisional insert.
          // Reapply later edits to its winner instead of dropping them.
          if (changedDuringPush && !current.undoInitialBy && !current.saveIntent)
            continue;
          const accepted =
            sent &&
            !changedDuringPush &&
            sent.value === record.value &&
            sent.isDeleted === record.isDeleted &&
            compareSyncHlc(sent.hlc, record.hlc) === 0;
          snapshot.pending = accepted
            ? undefined
            : (this.rebase(current, record) ?? undefined);
          if (snapshot.pending) outbox.put(snapshot.pending);
          else outbox.delete([this.ns, record.key]);
        }
        return snapshots;
      },
    );
    if (this.timeCommits)
      performance.measure("arctic:commit", {
        start,
        detail: { ns: this.ns, rows: items.length },
      });
    this.publish(state);
  }

  private merged(row: Stored, patch: Fields) {
    return encodeSorted(
      this.normalize(applyFields(JSON.parse(row.value), patch)),
    );
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.lock.then(work, work);
    this.lock = run.catch(() => {});
    return run;
  }

  // Another tab can checkpoint an old localStorage clock. The durable
  // versions read inside this IDB transaction are a lower bound for this key.
  private tick(row?: SyncRecord, pending?: Pending) {
    const state = this.clock.read();
    if (!state) throw new Error("Missing sync state");
    const floor = observeSyncHlc(state.hlc, [
      ...(row ? [row.hlc] : []),
      ...(pending ? [pending.hlc] : []),
    ]);
    const hlc = tickSyncHlcBatch(floor, 1, Date.now())[0]!;
    this.clock.write({ ...state, hlc });
    return hlc;
  }

  private emit(keys: string[]) {
    this.revision++;
    for (const listener of this.listeners) listener(keys);
  }
}
