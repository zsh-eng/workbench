import type { NotesBackend } from "./backend";
import { NoteFiles } from "./note-files";
import type { RestorePoint } from "./archive-format";
import { Departures, matchesEdits } from "./departure";
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { ImageFrames, readFrame, type Frame } from "./imageFrames";
import { incomingEdits, mergeEntries, newNote, type Edit } from "./records";
import { PathConflict, PathIndex } from "./paths";
import type { Entry, Hub } from "./types";
import { advanceDraft, StaleFile, type Draft } from "./write-state";

export { advanceDraft, StaleFile, type Draft };

// Local presentation hints stay out of the file, sync payload and its revision.
type Row = { entry: Entry; revision: number; frame?: Frame; checkpoint?: string; edits?: Edit[] };
type Pending = { id: string; token: string };
export type Binding = { hub: Hub; origin: string; cursor: number; generation: string };
interface Schema extends DBSchema {
  entries: { key: string; value: Row };
  objects: { key: string; value: Blob | ArrayBuffer };
  pending: { key: string; value: Pending };
  meta: { key: string; value: unknown };
  drafts: { key: string; value: Draft };
  history: { key: [string, number]; value: RestorePoint };
}
type DB = IDBPDatabase<Schema>;
export type Commit = {
  /** Text offsets in a rename and the base used for crash recovery must
   * still be current under the same lock as the writes they authorize. */
  unchanged?: readonly Entry[];
  // A new local version may skip merging only while we can still
  // prove its base is the same row in memory and on disk.
  derivedFrom?: Entry;
  draft?: Draft;
  recovering?: boolean;
  /** Explicit restores require clean editors and a pre-restore checkpoint. */
  restore?: () => boolean;
  origin?: "local" | "pull";
  files?: ReadonlyMap<string, Blob>;
  /** Compare-and-swap prevents a merge from advancing another hub's cursor. */
  // Only provided by the archive reader when creating a fresh copy.
  checkpoints?: readonly RestorePoint[];
  position?: { generation: string; before: number; after: number };
};
export type Listener = (items: readonly Entry[], local: boolean) => void;
const historyRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
const slot = "hub-binding";
const pathsVersion = "paths-version";
const acknowledged = (key: string) => "departure:" + key;
// The hub retains immutable attachments. Only trust knowledge from this
// connection, even when a replacement hub uses the same URL.
const confirmedFile = (digest: string) => "hub-blob:" + digest;

function mismatched() {
  return Error("The connection changed in another window. Reopen this vault.");
}

export class Vault extends NoteFiles implements NotesBackend {
  get replica() {
    return this;
  }
  readonly actor = crypto.randomUUID();
  readonly entries = new Map<string, Entry>();
  private revisions = new Map<string, number>();
  private listeners = new Set<Listener>();
  private channel?: BroadcastChannel;
  private bindingListeners = new Set<() => void>();
  onBinding(fn: () => void) {
    this.bindingListeners.add(fn);
    return () => this.bindingListeners.delete(fn);
  }
  readonly images = new ImageFrames();
  private paths = new PathIndex();
  private pathsVersion = 0;
  private readonly departures: Departures;
  private order = 0;
  private constructor(
    readonly key: string,
    private db: DB,
  ) {
    super();
    this.departures = new Departures(key);
  }

  // A browser can retain the database after clearing only localStorage.
  // Enumerating names avoids creating a preview database on clean installs.
  static async priorDefaults() {
    const names = (await indexedDB.databases?.().catch(() => [])) ?? [];
    return {
      preview: names.some(({ name }) => name === "damai.v1.sample"),
      personal: names.some(({ name }) => name === "damai.v1.default"),
    };
  }

  static async open(key: string, onError: (e: unknown) => void = console.error) {
    const name = "damai.v1." + key;
    const db = await openDB<Schema>(name, 2, {
      upgrade(db, version) {
        db.createObjectStore("drafts");
        if (version >= 1) return;
        db.createObjectStore("entries");
        db.createObjectStore("objects");
        db.createObjectStore("pending");
        db.createObjectStore("meta");
        db.createObjectStore("history");
      },
      blocking() {
        db.close();
      },
    });
    const vault = new Vault(key, db);
    if (typeof BroadcastChannel !== "undefined") {
      vault.channel = new BroadcastChannel(name);
      vault.channel.onmessage = (e) => {
        if (e.data === "binding") for (const listener of vault.bindingListeners) listener();
        if (Array.isArray(e.data)) void vault.refresh(e.data).catch(onError);
      };
    }
    await vault.refresh();
    return vault;
  }
  close() {
    this.departures.close();
    this.channel?.close();
    this.listeners.clear();
    this.bindingListeners.clear();
    this.db.close();
  }
  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  // Snapshot the complete manifest, including Trash, in one readonly
  // transaction. Assets are immutable and can be read afterwards.
  async exportRows() {
    const tx = this.db.transaction(["entries", "history"]);
    const [rows, checkpoints] = await Promise.all([
      tx.objectStore("entries").getAll(),
      tx.objectStore("history").getAll(),
    ]);
    return { rows: rows.map((row) => row.entry), checkpoints };
  }
  live() {
    return [...this.entries.values()].filter((e) => !e.deleted);
  }
  byPath(path: string, except?: string) {
    return this.paths.get(path, except);
  }
  conflicts(path: string, moving?: Entry) {
    return this.paths.conflicts(path, moving);
  }
  // Offsets apply to one exact revision transition. A skipped broadcast,
  // a migrated row or a busy editor must never replay them over another base.
  private transitions = new WeakMap<Entry, { revision: number; edits: Edit[] }>();
  private viewed = new Map<string, () => Entry | undefined>();
  observeText(id: string, displayed: () => Entry | undefined) {
    this.viewed.set(id, displayed);
    return () => this.viewed.delete(id);
  }
  editsFrom(before: Entry) {
    const step = this.transitions.get(before);
    if (step && step.revision === this.revisions.get(before.id)) return step.edits;
  }
  // An IME can defer several pulls just as a background tab can miss
  // broadcasts. A first snapshot can also lack a row delta. Map from the
  // displayed note in either case, outside the IndexedDB transaction.
  private async mapDisplayed(rows: Row[]) {
    for (const { entry, revision, edits } of rows) {
      if (!entry.snapshot) continue;
      const seen = this.revisions.get(entry.id) ?? 0;
      if (revision <= seen) continue;
      const before = this.viewed.get(entry.id)?.();
      if (
        !before ||
        before.snapshot === entry.snapshot ||
        (edits && revision === seen + 1 && before === this.entries.get(entry.id))
      )
        continue;
      const mapped = await incomingEdits(before, entry).catch(() => undefined);
      if (mapped?.length && (this.revisions.get(entry.id) ?? 0) < revision)
        this.transitions.set(before, { revision, edits: mapped });
    }
  }
  private remember(rows: Row[], local = false) {
    const changed: Entry[] = [];
    for (const { entry, revision, frame, edits } of rows) {
      const seen = this.revisions.get(entry.id) ?? 0;
      if (seen >= revision) continue;
      const prior = this.entries.get(entry.id);
      if (prior && edits && seen + 1 === revision) this.transitions.set(prior, { revision, edits });
      if (prior && !prior.deleted && (entry.path !== prior.path || entry.deleted))
        this.paths.remove(prior);
      if (!entry.deleted) this.paths.add(entry);
      if (entry.asset) this.images.track(entry, frame);
      this.revisions.set(entry.id, revision);
      this.entries.set(entry.id, entry);
      changed.push(entry);
    }
    if (changed.length) for (const listener of this.listeners) listener(changed, local);
  }
  private readRows(ids: readonly string[]) {
    const tx = this.db.transaction("entries");
    return Promise.all(ids.map((id) => tx.store.get(id)));
  }
  async refresh(ids?: string[]) {
    let rows: Row[], version: number | undefined;
    if (ids) rows = (await this.readRows(ids)).filter((r): r is Row => !!r);
    else {
      const tx = this.db.transaction(["entries", "meta"]);
      [rows, version] = await Promise.all([
        tx.objectStore("entries").getAll(),
        tx.objectStore("meta").get(pathsVersion) as Promise<number | undefined>,
      ]);
    }
    if (this.viewed.size) await this.mapDisplayed(rows);
    this.pathsVersion = Math.max(this.pathsVersion, version ?? 0);
    this.remember(rows);
  }
  meta<T>(name: string) {
    return this.db.get("meta", name) as Promise<T | undefined>;
  }
  setMeta(name: string, value: unknown) {
    return this.db.put("meta", value, name);
  }
  binding() {
    return this.meta<Binding>(slot);
  }
  async connect(hub: Hub, origin: string, previous?: string) {
    const tx = this.db.transaction(["meta", "entries", "pending"], "readwrite");
    const m = tx.objectStore("meta");
    const prior = (await m.get(slot)) as Binding | undefined;
    if (prior?.generation !== previous) throw mismatched();
    if (prior?.hub.id === hub.id && prior.origin === origin) return prior;
    const binding: Binding = { hub, origin, generation: crypto.randomUUID(), cursor: 0 };
    await m.put(binding, slot);
    const queue = tx.objectStore("pending");
    for (const id of await tx.objectStore("entries").getAllKeys())
      void queue.put({ id, token: crypto.randomUUID() }, id);
    await tx.done;
    this.channel?.postMessage("binding");
    return binding;
  }
  async disconnect(generation: string) {
    const tx = this.db.transaction("meta", "readwrite");
    const prior = (await tx.store.get(slot)) as Binding | undefined;
    if (prior?.generation !== generation) throw mismatched();
    await tx.store.delete(slot);
    await tx.done;
    this.channel?.postMessage("binding");
  }
  async queued(generation: string, limit = 96, after?: string) {
    const tx = this.db.transaction(["meta", "entries", "pending"]);
    if (
      ((await tx.objectStore("meta").get(slot)) as Binding | undefined)?.generation !== generation
    )
      throw mismatched();
    const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
    const pending = await tx.objectStore("pending").getAll(range, limit);
    const entries = tx.objectStore("entries");
    return Promise.all(
      pending.map(async (p) => {
        const { entry } = (await entries.get(p.id))!;
        const uploaded =
          !!entry.asset &&
          (await tx.objectStore("meta").get(confirmedFile(entry.asset.digest))) === generation;
        return { ...p, entry, uploaded };
      }),
    );
  }
  count() {
    return this.db.count("pending");
  }
  async acknowledge(
    generation: string,
    receipts: (Pending & {
      entry?: Entry;
      metadata?: { set: string; value: unknown; remove: string };
    })[],
  ) {
    const tx = this.db.transaction(["meta", "pending"], "readwrite");
    const current = (await tx.objectStore("meta").get(slot)) as Binding | undefined;
    if (current?.generation !== generation) throw mismatched();
    const pending = tx.objectStore("pending");
    await Promise.all(
      receipts.map(async ({ id, token, entry, metadata }) => {
        if (metadata) {
          const meta = tx.objectStore("meta");
          await meta.put(metadata.value, metadata.set);
          await meta.delete(metadata.remove);
        }
        if (entry?.asset)
          await tx.objectStore("meta").put(generation, confirmedFile(entry.asset.digest));
        if ((await pending.get(id))?.token === token) await pending.delete(id);
      }),
    );
    await tx.done;
  }
  private supportsBlob?: Promise<boolean>;
  private async checkBlob() {
    // WKWebView and Safari may reject Blob storage in ephemeral profiles.
    // Probe a complete transaction once, only when adding the first file.
    const key = "probe-" + this.actor;
    try {
      await this.db.put("objects", new Blob(["."]), key);
      await this.db.delete("objects", key);
      return true;
    } catch (error) {
      if (error instanceof DOMException && ["UnknownError", "DataCloneError"].includes(error.name))
        return false;
      throw error;
    }
  }
  private async prepare(file: Blob) {
    return (await (this.supportsBlob ??= this.checkBlob())) ? file : file.arrayBuffer();
  }
  async object(digest: string) {
    const value = await this.db.get("objects", digest);
    return value instanceof ArrayBuffer ? new Blob([value]) : value;
  }
  async cacheObject(digest: string, file: Blob) {
    return this.db.put("objects", await this.prepare(file), digest);
  }
  async has(digest: string) {
    return !!(await this.db.getKey("objects", digest));
  }
  nextDraftOrder() {
    // Keep the same ordinal in memory and on disk even if the put aborts.
    // Edits in one window regularly share a wall-clock timestamp.
    return ++this.order;
  }
  async saveDraft(draft: Draft) {
    const revision =
      this.entries.get(draft.id) === draft.base ? this.revisions.get(draft.id) : undefined;
    if (draft.actor === this.actor) this.departures.track(draft, revision);
    const tx = this.db.transaction("drafts", "readwrite");
    const put = tx.store.put(draft, draft.actor + "/" + draft.id);
    const result = Promise.all([put, tx.done]);
    tx.commit?.();
    const [key] = await result;
    this.departures.done(draft);
    return key;
  }
  async candidates() {
    const items = new Map<string, { actor: string; id: string; at: number }>();
    for (const { actor, id, at } of [...(await this.drafts()), ...this.departures.list()]) {
      const key = actor + "/" + id;
      items.set(key, { actor, id, at: Math.max(at, items.get(key)?.at ?? 0) });
    }
    return items.values();
  }
  // Only the new owner of the departed writer's lock can import its
  // unconfirmed text. Re-read both stores here. A queued write or its
  // checkpoint can have finished after the first candidate scan.
  async claimDraft(
    actor: string,
    id: string,
    before?: number,
  ): Promise<Draft | "busy" | undefined> {
    const key = actor + "/" + id;
    const tx = this.db.transaction(["drafts", "entries", "meta"], "readwrite");
    const store = tx.objectStore("drafts"),
      meta = tx.objectStore("meta");
    const [saved, row, retired] = await Promise.all([
      store.get(key),
      tx.objectStore("entries").get(id),
      meta.get(acknowledged(key)),
    ]);
    const backup = this.departures.read(actor, id);
    // On platforms without Web Locks, the writer can still be alive.
    // Re-check age under this transaction before touching either journal.
    if (before !== undefined && Math.max(saved?.at ?? 0, backup?.at ?? 0) >= before) {
      await tx.done;
      return "busy";
    }
    let draft = saved;
    // A first keystroke can outlive the page before its new note has
    // *any* durable row. Preserve the handoff as an independent draft.
    if (backup && !row && !(typeof retired === "number" && retired >= backup.order)) {
      if (!saved || (saved.order ?? 0) < backup.order) {
        const base = { ...newNote("Untitled.md", "", actor, backup.at), id };
        draft = { ...backup, base, separate: true };
        await store.put(draft, key);
      }
      await meta.put(backup.order, acknowledged(key));
    }
    if (backup && row && !(typeof retired === "number" && retired >= backup.order)) {
      if (
        row.entry.kind === "note" &&
        row.checkpoint !== backup.token &&
        saved?.token !== backup.token &&
        (!saved || (saved.order ?? 0) < backup.order)
      ) {
        if (!backup.text.isWellFormed()) {
          await tx.done;
          throw Error(
            "An interrupted edit contains an incomplete character. Both drafts remain on this device.",
          );
        }
        const previous = backup.after && row.checkpoint === backup.after.token;
        const edits = previous ? backup.after?.edits : backup.edits;
        const exact =
          (row.revision === backup.revision || previous) &&
          matchesEdits(row.entry.text, backup.text, edits);
        draft = {
          actor,
          id,
          base: row.entry,
          token: backup.token,
          order: backup.order,
          at: backup.at,
          text: backup.text,
          edits: exact ? edits : undefined,
          separate: !exact,
        };
        await store.put(draft, key);
      }
      // Import and consume the fallback atomically. Clearing Web Storage
      // can fail or be interrupted at any point afterwards.
      await meta.put(backup.order, acknowledged(key));
    }
    await tx.done;
    if (backup && this.departures.clear(actor, id, backup.token))
      await this.db.delete("meta", acknowledged(key)).catch(() => {});
    if (draft?.after && row?.checkpoint === draft.after.token)
      return advanceDraft(draft, draft.after.token, row.entry);
    return draft;
  }
  async drafts() {
    // A keystroke can enqueue its journal *after* a checkpoint has taken
    // the IDB write lock, but before the editor hears it succeeded. Match
    // its exact token on restart, never just the (possibly repeated) text.
    const tx = this.db.transaction(["drafts", "entries"]);
    const drafts = await tx.objectStore("drafts").getAll();
    return Promise.all(
      drafts.map(async (draft) => {
        if (!draft.after) return draft;
        const prior = await tx.objectStore("entries").get(draft.id);
        return prior?.checkpoint === draft.after.token
          ? advanceDraft(draft, draft.after.token, prior.entry)
          : draft;
      }),
    );
  }
  history(id: string) {
    return this.db.getAll("history", historyRange(id));
  }
  // The history panel can browse checkpoints without retaining up to 30
  // full copies of a large note or reading unrelated entries.
  async historyTimes(id: string) {
    return (await this.db.getAllKeys("history", historyRange(id))).map(([, at]) => at);
  }
  historyAt(id: string, at: number) {
    return this.db.get("history", [id, at]);
  }
  /** Per-row optimistic compare and swap. Merging Loro or hashing a blob
   * may yield to the event loop, so do both before opening the write tx.
   * A tab crash cannot commit a row without its blob or its retry token. */
  async commit(items: readonly Entry[], opts: Commit = {}) {
    const paths = new Map(
      items.flatMap((e) => (e.asset ? [[e.asset.digest, e.path] as const] : [])),
    );
    const frames = new Map<string, Frame>();
    const files = await Promise.all(
      Array.from(opts.files ?? [], async ([key, file]) => {
        const [stored, frame] = await Promise.all([
          this.prepare(file),
          readFrame(paths.get(key) ?? "", file),
        ]);
        if (frame) frames.set(key, frame);
        return [key, stored] as const;
      }),
    );
    const ids = items.map((e) => e.id);
    const required = new Map<string, number>();
    for (const value of opts.unchanged ?? []) {
      if (this.entries.get(value.id) !== value) throw new StaleFile();
      required.set(value.id, this.revisions.get(value.id)!);
    }
    const checks = required.size ? [...new Set([...ids, ...required.keys()])] : ids;
    if (new Set(ids).size !== ids.length) throw Error("Duplicate file in transaction.");
    for (;;) {
      const before = await this.readRows(ids);
      const rows = await Promise.all(
        items.map(async (entry, i) => {
          const old = before[i];
          if (!old)
            return {
              entry,
              revision: 1,
              frame: entry.asset && frames.get(entry.asset.digest),
              checkpoint: opts.draft?.id === entry.id ? opts.draft.token : undefined,
            };
          const derived = opts.derivedFrom;
          const same =
            derived &&
            derived.id === entry.id &&
            derived === this.entries.get(entry.id) &&
            old.revision === this.revisions.get(entry.id);
          const edits: Edit[] | undefined = same
            ? opts.draft?.edits
            : entry.snapshot && this.viewed.has(entry.id)
              ? []
              : undefined;
          const next =
            same && derived === entry
              ? old.entry
              : same
                ? entry
                : await mergeEntries(old.entry, entry, edits);
          return next === old.entry
            ? old
            : {
                ...old,
                entry: next,
                revision: old.revision + 1,
                edits: edits?.length ? edits : undefined,
                // An unseen concurrent edit is never a valid new draft base.
                checkpoint: next === entry ? opts.draft?.token : undefined,
              };
        }),
      );
      const writes = rows.filter((row, i) => row !== before[i]);
      const local = opts.origin !== "pull";
      const moved = rows.filter(({ entry }, i) => {
        const prior = before[i]?.entry;
        return (
          (prior?.deleted ? undefined : prior?.path) !== (entry.deleted ? undefined : entry.path)
        );
      });
      const tx = this.db.transaction(
        ["entries", "objects", "pending", "meta", "history", "drafts"],
        "readwrite",
      );
      const entries = tx.objectStore("entries"),
        objects = tx.objectStore("objects"),
        meta = tx.objectStore("meta");
      const draft = opts.draft,
        key = draft ? draft.actor + "/" + draft.id : "";
      const [revisions, binding, present, journal, version] = await Promise.all([
        Promise.all(checks.map(async (id) => (await entries.get(id))?.revision)),
        opts.position ? (meta.get(slot) as Promise<Binding | undefined>) : undefined,
        Promise.all(
          writes.map(({ entry }) =>
            entry.asset && !opts.files?.has(entry.asset.digest)
              ? objects.getKey(entry.asset.digest)
              : Promise.resolve(true),
          ),
        ),
        draft ? tx.objectStore("drafts").get(key) : undefined,
        moved.length ? (meta.get(pathsVersion) as Promise<number | undefined>) : undefined,
      ]);
      if (opts.recovering && (!draft || journal?.token !== draft.token)) {
        await tx.done;
        return [];
      }
      if (
        opts.position &&
        (binding?.generation !== opts.position.generation ||
          binding.cursor !== opts.position.before)
      )
        throw mismatched();
      if (
        required.size &&
        checks.some((id, i) => required.has(id) && required.get(id) !== revisions[i])
      )
        throw new StaleFile();
      if (before.some((row, i) => revisions[i] !== row?.revision)) {
        await tx.done;
        continue;
      }
      // Protect against an unseen create/rename in another tab, including
      // a new ID which cannot be covered by the per-row revision checks.
      // Content-only writes never load or advance the path version.
      const priorVersion = version ?? 0;
      if (local && moved.length) {
        if (this.pathsVersion !== priorVersion) {
          await tx.done;
          await this.refresh();
          continue;
        }
        const staged = moved.length > 1 ? new PathIndex() : undefined;
        for (const { entry } of moved) {
          if (entry.deleted) continue;
          if (
            this.paths.conflicts(entry.path, this.entries.get(entry.id)) ||
            staged?.conflicts(entry.path)
          )
            throw new PathConflict("A file or folder already uses " + entry.path + ".");
          staged?.add(entry);
        }
      }
      if (present.some((key) => !key)) throw Error("An attachment has not arrived yet.");
      const now = Date.now(),
        history = tx.objectStore("history");
      const changed = before.filter(
        (row, i): row is Row =>
          row !== undefined && row.entry.kind === "note" && row.entry.text !== rows[i].entry.text,
      );
      const versions = await Promise.all(
        changed.map(({ entry }) => history.getAllKeys(historyRange(entry.id))),
      );
      if (opts.checkpoints && (opts.origin !== "pull" || (await entries.count())))
        throw Error("Restore requires a fresh vault.");
      if (opts.restore) {
        // Another tab may have journaled a keystroke without advancing
        // the entry revision yet. Check it under the same write lock.
        const drafts = await tx.objectStore("drafts").getAllKeys();
        if (!opts.restore() || drafts.some((key) => ids.some((id) => key.endsWith("/" + id))))
          throw new StaleFile();
      }
      // All remaining writes are synchronous IDB requests in a single tx.
      // Abort explicitly if e.g. a browser refuses to clone a large Blob.
      const pending: Promise<unknown>[] = [];
      try {
        for (const point of opts.checkpoints ?? [])
          pending.push(history.add(point, [point.id, point.at]));
        if (moved.length) pending.push(meta.put(priorVersion + 1, pathsVersion));
        // This also covers undo to the last saved text (no row update).
        // A blocked removeItem must not revive a discarded earlier edit.
        if (
          draft?.actor === this.actor &&
          draft.order !== undefined &&
          this.departures.outstanding(draft.id)
        )
          pending.push(meta.put(draft.order, acknowledged(key)));
        if (
          draft &&
          journal &&
          (journal.token === draft.token ||
            (draft.order !== undefined &&
              journal.order !== undefined &&
              journal.order < draft.order))
        )
          pending.push(tx.objectStore("drafts").delete(key));
        else if (
          draft &&
          journal &&
          journal.after?.token === draft.token &&
          opts.derivedFrom &&
          items[0]?.id === draft.id &&
          journal.base.text === opts.derivedFrom.text &&
          journal.base.snapshot === opts.derivedFrom.snapshot
        ) {
          // Typing continued during this checkpoint. Advance the journal to
          // our own edit, never to a merged version with unseen remote text.
          pending.push(
            tx.objectStore("drafts").put(advanceDraft(journal, draft.token, items[0]), key),
          );
        }
        for (const [i, { entry }] of changed.entries()) {
          const keys = versions[i];
          const last = keys.at(-1)?.[1];
          if (!opts.restore && last !== undefined && now - last < 5 * 60_000) continue;
          // Never overwrite a checkpoint in the same millisecond or after a clock rollback.
          const at = last === undefined ? now : Math.max(now, last + 1);
          pending.push(history.add({ id: entry.id, text: entry.text, at }, [entry.id, at]));
          if (keys.length >= 30) pending.push(history.delete(keys[0]));
        }
        for (const [digest, file] of files) pending.push(objects.put(file, digest));
        for (const row of writes) {
          const id = row.entry.id;
          pending.push(entries.put(row, id));
          if (local)
            pending.push(tx.objectStore("pending").put({ id, token: crypto.randomUUID() }, id));
        }
        if (opts.position) {
          for (const { asset } of items)
            if (asset)
              pending.push(meta.put(opts.position.generation, confirmedFile(asset.digest)));
          pending.push(meta.put({ ...binding, cursor: opts.position.after }, slot));
        }
        await Promise.all([...pending, tx.done]);
        if (draft) this.departures.done(draft);
      } catch (e) {
        try {
          tx.abort();
        } catch {
          /* already aborted */
        }
        await Promise.allSettled([...pending, tx.done]);
        throw e;
      }
      if (this.viewed.size) await this.mapDisplayed(rows);
      if (moved.length && priorVersion === this.pathsVersion) this.pathsVersion++;
      this.remember(rows, local);
      if (writes.length) this.channel?.postMessage(writes.map((r) => r.entry.id));
      return rows.map((row) => row.entry);
    }
  }
}
