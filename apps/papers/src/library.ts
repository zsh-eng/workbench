import { readProjection, pageSections } from "./projection";
import { IndexedRecords, subscribeChanges } from "@zsh-eng/local-sync/indexed";
import {
  checkSyncValueSize,
  encodeSyncKey,
  nextSyncHlcBatch,
  type SyncClientStateStore,
} from "@zsh-eng/local-sync";
import {
  missingKind,
  mergeBookmarks,
  empty,
  schemas,
  syncTables,
  tables,
  references,
  type Catalog,
  type FileRef,
  type Table,
  type Rows,
} from "./model";
import { verifyBlob, type Materials } from "./files";

const stores = {
  papers: "id",
  editions: "id,paperId",
  notes: "id,paperId",
  noteHeads: "id,noteId",
  noteCopies: "id",
  noteWriters: "id",
  noteDrafts: "id,paperId",
  marks: "id,paperId",
  folders: "id",
  links: "id,paperId",
  positions: "id",
  visits: "id",
  bytes: "id",
  available: "id",
  _sync_outbox: "key",
  _sync_metadata: "key",
};
export type Availability = { id: string; uploaded: boolean };
export type Snapshot = Catalog & {
  fileRefs: FileRef[];
  available: Map<string, Availability>;
  visits: Map<string, number>;
  pending: number;
  ready: boolean;
  restored: boolean;
  error?: string;
  noteIssues: Map<string, string>;
};
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Please try again.";
export const isLive = (row: { isDeleted?: boolean }) => !row.isDeleted;
export const tableSet = tables.map((name) => ({ name }));

export function checked<K extends Table>(name: K, input: Rows[K]) {
  const row = schemas[name].parse(input) as Rows[K];
  checkSyncValueSize(JSON.stringify({ ...row, isDeleted: !!row.isDeleted }), row.id);
  return row;
}

// Apply only additive recovery information. A later archive can document
// an existing copy or fill an empty slot. Neither case can switch editions.
function recoveredEdition(prev: Rows["editions"] | undefined, incoming: Rows["editions"]) {
  if (
    !prev ||
    prev.isDeleted ||
    !incoming.recovered ||
    incoming.isDeleted ||
    prev.origin?.app !== "Zotero" ||
    incoming.origin?.app !== "Zotero" ||
    prev.origin.key !== incoming.origin.key ||
    prev.paperId !== incoming.paperId ||
    prev.text?.id !== incoming.text?.id
  )
    return;

  if (!prev.missing) {
    if (
      !incoming.recovery ||
      prev.recovery ||
      prev.recovered !== incoming.recovered ||
      prev.updatedAt !== incoming.updatedAt ||
      !prev.metadata ||
      prev.metadata.id !== incoming.metadata?.id ||
      !(prev.pdf || prev.html) ||
      prev.pdf?.id !== incoming.pdf?.id ||
      prev.html?.id !== incoming.html?.id
    )
      return;
    return checked("editions", {
      ...prev,
      missingName: prev.missingName ?? incoming.missingName,
      recovery: incoming.recovery,
    });
  }

  const kind = missingKind(prev);
  const pdf = kind === "pdf" && !prev.pdf && !!incoming.pdf && !!prev.text;
  // An HTML snapshot can be completely absent. Its metadata includes
  // the source URL and original save date.
  const web =
    kind === "html" &&
    !prev.html &&
    !!incoming.html &&
    !!prev.metadata &&
    prev.metadata.id === incoming.metadata?.id;
  if (!pdf && !web) return;
  return checked("editions", {
    ...prev,
    missingName: prev.missing,
    missing: undefined,
    missingKind: undefined,
    recovered: incoming.recovered,
    recovery: incoming.recovery,
    ...(web
      ? { html: incoming.html, projection: "Recovered web page" }
      : {
          pdf: incoming.pdf,
          pageCount: incoming.pageCount,
          embeddedText: incoming.embeddedText,
        }),
  });
}

function coverLabel(prev: Rows["papers"] | undefined, incoming: Rows["papers"]) {
  if (
    !prev ||
    prev.isDeleted ||
    incoming.isDeleted ||
    prev.coverTitle !== undefined ||
    !incoming.coverTitle ||
    !prev.metadata ||
    prev.metadata.id !== incoming.metadata?.id ||
    !prev.origin ||
    prev.origin.app !== incoming.origin?.app ||
    prev.origin.key !== incoming.origin.key ||
    prev.updatedAt !== incoming.updatedAt ||
    prev.title !== incoming.title
  )
    return;
  return checked("papers", { ...prev, coverTitle: incoming.coverTitle });
}

export class Library {
  readonly db: IndexedRecords;
  readonly raw: IndexedRecords;
  readonly derived = new WeakMap<FileRef, Blob>();
  private listeners = new Set<() => void>();
  private records = empty();
  private current: Snapshot = {
    ...empty(),
    fileRefs: [],
    available: new Map(),
    visits: new Map(),
    pending: 0,
    ready: false,
    restored: false,
    noteIssues: new Map(),
  };
  private dirty = new Set<string>();
  private updating = false;
  private unsubscribe?: () => void;
  onWrite?: () => void;

  constructor(
    readonly name: string,
    private readonly state?: SyncClientStateStore,
  ) {
    this.db = new IndexedRecords(name, 4, stores);
    this.raw = new IndexedRecords(name, 4, stores);
    if (state)
      this.db.captureWrites(syncTables, (count) => nextSyncHlcBatch(count, state, Date.now()));
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.current;
  // A priority pull exposes only part of the catalog. Until all records
  // arrive, an apparent gap could be an edit or a tombstone on the server.
  requireRestored() {
    if (!this.current.restored || (this.state && !this.state.read()?.bootstrapped))
      throw Error(
        "This device is still restoring library records. Wait for sync to finish before importing or exporting.",
      );
  }
  finishRestore() {
    if (this.current.restored || !this.state?.read()?.bootstrapped) return;
    for (const t of tables) this.dirty.add(t);
    this.dirty.add("restored");
    void this.refresh();
  }
  async open() {
    await this.db.open();
    await this.raw.open();
    this.unsubscribe = subscribeChanges(this.name, (names) => {
      for (const name of names)
        if (!["noteWriters", "noteDrafts", "noteCopies", "bytes"].includes(name))
          this.dirty.add(name);
      if (this.dirty.size) void this.refresh();
    });
    this.dirty = new Set(Object.keys(stores));
    if (!this.state || this.state.read()?.bootstrapped) this.dirty.add("restored");
    await this.refresh();
  }
  beforeLeave?: () => Promise<boolean>;
  readonly retiring = new Set<() => Promise<unknown>>();
  close() {
    this.unsubscribe?.();
    const checkpoints = [...this.retiring].map((f) => f());
    this.db.close();
    if (checkpoints.length) void Promise.allSettled(checkpoints).then(() => this.raw.close());
    else this.raw.close();
  }
  // Re-read only affected tables. Progress checkpoints must not invalidate
  // thousands of annotations, or open a single PDF blob.
  private async refresh() {
    if (this.updating) return;
    this.updating = true;
    try {
      while (this.dirty.size) {
        const dirty = this.dirty;
        this.dirty = new Set();
        const next = { ...this.current, ready: true, error: undefined };
        await Promise.all(
          tables
            .filter((t) => dirty.has(t))
            .map(async (t) => {
              const rows = await this.db.table<Rows[Table]>(t).toArray();
              Object.assign(this.records, { [t]: rows });
              Object.assign(next, { [t]: rows.filter(isLive) });
            }),
        );
        // A backup includes deleted rows too. A file referenced only by a
        // tombstone must still count towards transfer and export readiness.
        if (dirty.has("available")) next.available = await availableFiles(this.db);
        if (["editions", "marks", "notes", "noteHeads", "papers"].some((t) => dirty.has(t)))
          next.fileRefs = [...references(this.records).values()];
        if (
          (next.noteHeads.length || next.notes.some((n) => n.markdown)) &&
          ["notes", "noteHeads", "available"].some((key) => dirty.has(key))
        ) {
          const { project } = await import("./notes/replica");
          next.noteIssues = new Map();
          next.notes = await project(
            this,
            this.records.notes.filter(isLive),
            next.noteHeads,
            next.available,
            next.noteIssues,
          );
        }
        if (dirty.has("visits")) {
          const visits = await this.db.table<{ id: string; at: number }>("visits").toArray();
          next.visits = new Map(visits.map((v) => [v.id, v.at]));
        }
        if (dirty.has("restored")) next.restored = true;
        if (dirty.has("_sync_outbox")) next.pending = await this.db._sync_outbox.count();
        this.current = next;
        this.listeners.forEach((fn) => fn());
      }
    } catch (error) {
      this.current = { ...this.current, error: message(error) };
      this.listeners.forEach((fn) => fn());
    } finally {
      this.updating = false;
    }
  }
  // Opening a paper locally must not publish a stale reading position.
  async visit(id: string) {
    await this.raw.table("visits").put({ id, at: Date.now() });
  }
  async file(ref: FileRef) {
    const temporary = this.derived.get(ref);
    if (temporary) return temporary;
    const value = await this.db.table<{ id: string; blob: Blob }>("bytes").get(ref.id);
    if (!value) throw Error(ref.name + " is not on this device yet.");
    return value.blob;
  }
  async put<K extends Table>(name: K, row: Rows[K]) {
    await this.db.table(name).put(checked(name, row));
    this.onWrite?.();
  }
  async savePosition(active: Rows["positions"]) {
    await this.db.transaction("rw", [{ name: "positions" }, { name: "editions" }], async (db) => {
      const t = db.table<Rows["positions"]>("positions");
      const saved = await t.get(active.id);
      if (saved?.isDeleted) return;
      const merged = mergeBookmarks(active, saved);
      // A legacy record may use the paper as a placeholder. A direct
      // import can also legitimately share its ID with its attachment.
      if (merged.others?.some((p) => p.editionId === active.id)) {
        const edition = await db.table<Rows["editions"]>("editions").get(active.id);
        if (edition?.paperId !== active.id)
          merged.others = merged.others.filter((p) => p.editionId !== active.id);
      }
      await t.put(checked("positions", merged));
    });
    this.onWrite?.();
  }
  async patch<K extends Table>(name: K, id: string, changes: Partial<Rows[K]>, base?: Rows[K]) {
    await this.db.transaction("rw", { name }, async (db) => {
      const t = db.table<Rows[K]>(name);
      const prev = await t.get(id);
      if (!prev || prev.isDeleted) throw Error("This item has been removed.");
      if (
        base &&
        (Object.keys(changes) as (keyof Rows[K])[]).some(
          (key) =>
            JSON.stringify(base[key]) !== JSON.stringify(prev[key]) &&
            JSON.stringify(changes[key]) !== JSON.stringify(prev[key]),
        )
      )
        throw Error(
          "These details changed elsewhere. Copy your edits and reopen the paper to compare.",
        );
      await db.table(name).put(checked(name, { ...prev, ...changes, id, updatedAt: Date.now() }));
    });
    this.onWrite?.();
  }
  async remove(name: Table, id: string) {
    await this.patch(name, id, { isDeleted: true });
  }
  async removeMark(mark: Rows["marks"]) {
    // Compare inside both write transactions. A delayed Undo may only
    // revive our own tombstone, never a newer edit or another deletion.
    const change = async (base: Rows["marks"], removed: boolean) => {
      const next = checked("marks", {
        ...base,
        isDeleted: removed,
        updatedAt: Math.max(Date.now(), base.updatedAt + 1),
      });
      await this.db.transaction("rw", { name: "marks" }, async (db) => {
        const table = db.table<Rows["marks"]>("marks");
        const current = await table.get(base.id);
        const normalized = (row: Rows["marks"]) =>
          JSON.stringify(checked("marks", { ...row, isDeleted: !!row.isDeleted }));
        if (!current || !!current.isDeleted === removed || normalized(current) !== normalized(base))
          throw Error(
            "This annotation changed elsewhere. Reopen the paper to see the latest version.",
          );
        await table.put(next);
      });
      this.onWrite?.();
      return next;
    };
    const deleted = await change(mark, true);
    return async () => {
      await change(deleted, false);
    };
  }
  async removeFolder(id: string) {
    await this.db.transaction(
      "rw",
      ["folders", "links"].map((name) => ({ name })),
      async (db) => {
        const folders = db.table<Rows["folders"]>("folders");
        const folder = await folders.get(id);
        if (!folder || folder.isDeleted) return;
        const updatedAt = Date.now();
        for (const child of await folders.toArray()) {
          if (child.parentId === id && !child.isDeleted)
            await folders.put({ ...child, parentId: folder.parentId, updatedAt });
        }
        const links = db.table<Rows["links"]>("links");
        for (const link of await links.toArray()) {
          if (link.folderId === id && !link.isDeleted)
            await links.put({ ...link, isDeleted: true, updatedAt });
        }
        await folders.put({ ...folder, updatedAt, isDeleted: true });
      },
    );
    this.onWrite?.();
  }
  async setFolders(paperId: string, folderIds: string[]) {
    await this.db.transaction("rw", { name: "links" }, async (db) => {
      const t = db.table<Rows["links"]>("links");
      const old = (await t.byIndex("paperId", paperId)).filter(isLive);
      const wanted = new Set(folderIds);
      for (const row of old)
        if (!wanted.delete(row.folderId))
          await t.put({ ...row, isDeleted: true, updatedAt: Date.now() });
      for (const folderId of wanted) {
        const now = Date.now();
        await t.put({
          id: paperId + "." + folderId,
          paperId,
          folderId,
          createdAt: now,
          updatedAt: now,
        });
      }
    });
    this.onWrite?.();
  }
  async all() {
    const data = await catalog(this.db);
    // The transport uses immutable creation records. Portable backups also
    // expose current Markdown to tools that know nothing about Loro.
    if (data.noteHeads.length || data.notes.some((n) => n.markdown)) {
      const { exportNotes } = await import("./notes/replica");
      data.notes = await exportNotes(this, data);
    }
    return data;
  }
  async saveMark(base: Rows["marks"], comment: string, color = base.color) {
    if (comment === base.comment && color === base.color) return;
    await this.db.transaction("rw", { name: "marks" }, async (db) => {
      const t = db.table<Rows["marks"]>("marks");
      const current = await t.get(base.id);
      if (!current || current.isDeleted) throw Error("This annotation was removed.");
      if (comment !== base.comment && current.comment !== base.comment)
        throw Error(
          "This comment changed elsewhere. Copy your draft and reopen the annotation to compare.",
        );
      await t.put(
        checked("marks", {
          ...current,
          comment: comment !== base.comment ? comment : current.comment,
          color: color !== base.color ? color : current.color,
          updatedAt: Date.now(),
        }),
      );
    });
    this.onWrite?.();
  }
  async saveNote(id: string, body: string, base?: Rows["notes"] | { paperId: string }) {
    const { writeText } = await import("./notes/replica");
    await writeText(this, id, body, base);
  }
  async recover(id: string, candidate: Rows["editions"], blob: Blob) {
    const file = candidate.pdf ?? candidate.html;
    if (!file) throw Error("Choose a PDF or saved web page.");
    await verifyBlob(file, blob);
    await this.db.transaction(
      "rw",
      ["editions", "bytes", "available"].map((name) => ({ name })),
      async (db) => {
        const t = db.table<Rows["editions"]>("editions");
        const ed = await t.get(id);
        if (!ed || ed.isDeleted || !ed.missing || (missingKind(ed) === "pdf" ? ed.pdf : ed.html))
          throw Error("This attachment no longer needs a replacement.");
        if (missingKind(ed) !== (candidate.pdf ? "pdf" : "html"))
          throw Error("The file type must match the missing attachment.");
        const row = checked("editions", {
          ...ed,
          missing: undefined,
          missingName: ed.missing,
          recovered: file.name,
          pdf: candidate.pdf ?? ed.pdf,
          pageCount: candidate.pageCount ?? ed.pageCount,
          embeddedText: candidate.embeddedText ?? ed.embeddedText,
          html: candidate.html ?? ed.html,
          projection: candidate.html ? "Recovered web page" : ed.projection,
          updatedAt: Date.now(),
        });
        await saveBlob(db, blob, file.id, false);
        await t.put(row);
      },
    );
    this.onWrite?.();
  }
  async attach(id: string | undefined, file: FileRef, blob: Blob) {
    await verifyBlob(file, blob);
    // A picked File may change on disk. Retain the bytes of the edition
    // we actually verified, independent of its source folder.
    if (blob instanceof File) {
      blob = new Blob([await blob.arrayBuffer()], { type: file.type });
      await verifyBlob(file, blob);
    }
    const text = await blob.text();
    if (!text.trim()) throw Error("This Markdown file is empty.");
    const header = readProjection(text);
    if (header) pageSections(text, header);
    // A page map identifies the PDF. Only a Helium extraction offers metadata suggestions.
    const helium = header?.model === "gemini-helium-low";
    const changed = await this.db.transaction(
      "rw",
      ["editions", "bytes", "available"].map((name) => ({ name })),
      async (db) => {
        this.requireRestored();
        const editions = db.table<Rows["editions"]>("editions");
        // A preceding import may have committed before the UI refreshed.
        // Check uniqueness and save the version in the same transaction.
        let ed: Rows["editions"] | undefined;
        if (id !== undefined) ed = await editions.get(id);
        else {
          if (!header) throw Error("Choose an article with a Papers header.");
          const matches = (await editions.toArray()).filter(
            (e) => !e.isDeleted && e.pdf?.id === header.source,
          );
          if (!matches.length) throw Error("Add the matching PDF first.");
          if (matches.length > 1)
            throw Error("More than one copy. Attach this article in Paper information.");
          ed = matches[0];
        }
        if (!ed || ed.isDeleted) throw Error("Edition is unavailable.");
        if (
          header &&
          (ed.pdf?.id !== header.source || (ed.pageCount && ed.pageCount !== header.pages))
        )
          throw Error(
            "This article belongs to a different PDF. Open the matching attachment first.",
          );
        const versions = [...(ed.versions ?? [])];
        const known = versions.some((v) => v.file.id === file.id);
        if (id === undefined && (known || ed.markdown?.id === file.id)) {
          // A drop is a seed, never an instruction to select an old
          // version or to replay our possibly stale list of versions.
          const availability = await db.table<Availability>("available").get(file.id);
          if (!availability || !(await db.table("bytes").get(file.id)))
            await saveBlob(db, blob, file.id, availability?.uploaded ?? false);
          return false;
        }
        if (!known)
          versions.push({
            file,
            engine: helium ? "Helium" : "Markdown",
            suggestions: helium && !!header.metadata,
            addedAt: Date.now(),
          });
        const next = checked("editions", {
          ...ed,
          versions,
          selectedVersion: file.id,
          updatedAt: Date.now(),
        });
        await saveBlob(db, blob, file.id, false);
        await editions.put(next);
        return true;
      },
    );
    this.onWrite?.();
    return changed;
  }
  // Verify and stage immutable blobs first. An interrupted import leaves no
  // half-visible catalogue. Retrying reuses verified local bytes.
  async ingest(data: Catalog, files: Materials, progress?: (done: number, total: number) => void) {
    this.requireRestored();
    if (data.noteHeads.length || data.notes.some((note) => note.markdown)) {
      const { verifyHistories } = await import("./notes/document");
      await verifyHistories(data, files);
    }
    const refs = references(data);
    const available = await availableFiles(this.db);
    let done = 0;
    const batch = new Map<string, Blob>();
    let size = 0;
    async function flush(db: IndexedRecords) {
      if (!batch.size) return;
      await db.transaction("rw", [{ name: "available" }, { name: "bytes" }], async (tx) => {
        for (const [id, blob] of batch) await saveBlob(tx, blob, id, false);
      });
      batch.clear();
      size = 0;
    }
    for (const ref of refs.values()) {
      if (!available.has(ref.id)) {
        const input = files.get(ref.id);
        if (!input) throw Error("Missing " + ref.name);
        // Own the bytes even if the user later moves the source archive.
        const blob = new Blob([await input.arrayBuffer()], { type: ref.type });
        await verifyBlob(ref, blob);
        batch.set(ref.id, blob);
        size += blob.size;
        if (size >= 16 * 1024 * 1024 || batch.size === 32) await flush(this.db);
      }
      progress?.(++done, refs.size);
    }
    await flush(this.db);
    this.requireRestored();
    const count = await this.db.transaction("rw", tableSet, async (db) => {
      let added = 0;
      // Even after bootstrap, a device can be offline while another one edits
      // an item it hasn't seen. Restored rows are seeds, never new edits.
      // Reserve wall time 0 for seeds, ordered by source modification time.
      // captureWrites here is scoped to this IndexedDB transaction only.
      const seed = (rows: Array<{ updatedAt: number }>) => {
        if (this.state)
          db.captureWrites(syncTables, () =>
            rows.map((r) => ({ wallTimeMs: 0, counter: Math.max(0, r.updatedAt) })),
          );
      };
      const addedNotes = new Set<string>();
      for (const name of tables) {
        const rows = data[name];
        if (!rows.length) continue;
        const table = db.table(name);
        const old = await table.bulkGet(rows.map((r) => r.id));
        let fresh = rows.filter((_, i) => !old[i]);
        if (name === "notes") for (const note of fresh) addedNotes.add(note.id);
        // Import complete histories with new notes, never inject a backup
        // branch into a document that is already being edited here.
        if (name === "noteHeads")
          fresh = fresh.filter((h) => "noteId" in h && addedNotes.has(h.noteId));
        if (name === "editions" || name === "papers") {
          for (let i = 0; i < rows.length; i++) {
            const update =
              name === "editions"
                ? recoveredEdition(old[i] as Rows["editions"] | undefined, data.editions[i])
                : coverLabel(old[i] as Rows["papers"] | undefined, data.papers[i]);
            if (!update) continue;
            // Never demote a pending edit to a low-priority import. Use a
            // later seed counter without changing the original source date.
            if (
              this.state &&
              (update.updatedAt !== rows[i].updatedAt ||
                (await db._sync_outbox.get(encodeSyncKey(name, update.id)))?.hlc.wallTimeMs)
            )
              continue;
            seed([{ updatedAt: Math.max(Date.now(), update.updatedAt + 1) }]);
            await table.put(update);
            added++;
          }
        }
        if (name === "links") {
          // A bookmark can refer to a deleted folder or another profile.
          const folders = await db.table<Rows["folders"]>("folders").toArray();
          const valid = new Set(folders.filter(isLive).map((f) => f.id));
          const known = new Set(folders.map((f) => f.id));
          fresh = fresh.filter(
            (row) => "folderId" in row && (row.isDeleted ? known : valid).has(row.folderId),
          );
        }
        seed(fresh);
        await table.bulkAdd(fresh);
        added += fresh.length;
      }
      return added;
    });
    this.onWrite?.();
    return count;
  }
}
export async function catalog(db: IndexedRecords) {
  return db.transaction("r", tableSet, async (tx) => {
    const result = empty();
    await Promise.all(
      tables.map(async (t) => Object.assign(result, { [t]: await tx.table(t).toArray() })),
    );
    return result;
  });
}
export async function availableFiles(db: IndexedRecords) {
  const rows = await db.table<Availability>("available").toArray();
  return new Map(rows.map((row) => [row.id, row]));
}
export async function saveBlob(tx: IndexedRecords, blob: Blob, id: string, uploaded: boolean) {
  await tx.table("bytes").put({ id, blob });
  await tx.table("available").put({ id, uploaded });
}
