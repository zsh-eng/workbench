import { NoteFiles } from "./note-files";
import { openDB, type IDBPDatabase, type DBSchema } from "idb";
import type { NotesBackend } from "./backend";
import type { Commit, Listener } from "./store";
import { StaleFile, type Draft } from "./write-state";
import { Departures } from "./departure";
import { ImageFrames } from "./imageFrames";
import { displayName, newNote, sha } from "./records";
import { PathConflict, PathIndex } from "./paths";
import type { Entry } from "./types";
import { mergeFolderText } from "./folder-merge";

type DiskEntry = Entry & { revision: string };
type Mount = { id: string; label: string; epoch: string };
type Page = {
  folders?: string[];
  items: DiskEntry[];
  cursor: number;
  reset: boolean;
  skipped: number;
};
interface Journal extends DBSchema {
  drafts: { key: string; value: Draft };
}
// Every entry that ever came from disk carries a revision, even when
// blank. Only a new editor tab can still have an unversioned blank base.
const provisional = (draft: Draft) =>
  !draft.separate && draft.id === draft.base.id && !("revision" in draft.base) && !draft.base.text;
const keyOf = (draft: Draft) => draft.actor + "/" + draft.id;

// IndexedDB holds only unconfirmed edits. Reopening always enumerates disk.
// Serialize change pages and commits so a slow poll cannot undo a new write.
export class FolderVault extends NoteFiles implements NotesBackend {
  readonly actor = crypto.randomUUID();
  readonly images = new ImageFrames();
  readonly entries = new Map<string, DiskEntry>();
  private paths = new PathIndex();
  private listeners = new Set<Listener>();
  private order = 0;
  private departures: Departures;
  private cursor = 0;
  private serial: Promise<unknown> = Promise.resolve();
  private timer?: number;
  private closed = false;
  private conflict?: (file: Entry, original: string) => void;
  folders: string[] = [];
  skipped = 0;
  get key() {
    return "folder." + this.mount.id;
  }
  get label() {
    return this.mount.label;
  }

  private constructor(
    private mount: Mount,
    private db: IDBPDatabase<Journal>,
    private request: (url: string, init: RequestInit) => Promise<Response>,
  ) {
    super();
    this.departures = new Departures(this.key);
  }
  static async open(request: (url: string, init: RequestInit) => Promise<Response> = fetch) {
    const key = "damai.folder.launch";
    let access = "";
    if (typeof window !== "undefined") {
      const fragment = new URLSearchParams(location.hash.slice(1));
      if (fragment.has("access")) {
        access = fragment.get("access")!;
        history.replaceState(history.state, "", location.pathname + location.search);
      } else {
        try {
          access = localStorage.getItem(key) ?? "";
        } catch {
          /* Restricted storage. */
        }
      }
    }
    const send = (path: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("X-Damai-Access", access);
      return request(path, {
        ...init,
        headers,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
    };
    const res = await send("/api/folder", {
      headers: { "X-Damai": "1" },
      redirect: "error",
      cache: "no-store",
    });
    if (!res.ok) throw Error("Open the address printed by the Damai folder companion.");
    const mount: Mount = await res.json();
    if (!mount.id || !mount.epoch) throw Error("Missing folder identity.");
    if (access)
      try {
        localStorage.setItem(key, access);
      } catch {
        /* This tab still has access. */
      }
    const db = await openDB<Journal>("damai.folder-drafts." + mount.id, 1, {
      upgrade(db) {
        db.createObjectStore("drafts");
      },
    });
    const vault = new FolderVault(mount, db, send);
    try {
      await vault.refresh();
      return vault;
    } catch (e) {
      vault.close();
      throw e;
    }
  }
  private async call(route: string, body?: Blob | object) {
    const headers = new Headers({
      "X-Damai": "1",
      "X-Damai-Folder": this.mount.id,
      "X-Damai-Epoch": this.mount.epoch,
    });
    if (body && !(body instanceof Blob)) headers.set("Content-Type", "application/json");
    const res = await this.request("/api/folder/" + route, {
      method: body instanceof Blob ? "PUT" : body ? "POST" : "GET",
      body: body instanceof Blob ? body : JSON.stringify(body),
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 409) throw new StaleFile();
    if (!res.ok)
      throw Error(
        "Folder operation failed (" + res.status + "). Check the companion and file permissions.",
      );
    return res;
  }
  private queue<T>(operation: () => Promise<T>) {
    const next = this.serial.then(operation);
    this.serial = next.catch(() => undefined);
    return next;
  }
  private publish(items: DiskEntry[], local: boolean) {
    const changed: Entry[] = [];
    for (const entry of items) {
      const prev = this.entries.get(entry.id);
      if (prev?.revision === entry.revision) continue;
      if (prev && !prev.deleted) this.paths.remove(prev);
      if (entry.revision === "missing") this.entries.delete(entry.id);
      else this.entries.set(entry.id, entry);
      if (!entry.deleted) this.paths.add(entry);
      this.images.track(entry);
      changed.push(entry);
    }
    if (changed.length) for (const listener of this.listeners) listener(changed, local);
  }
  private async pull(rescan = false) {
    const page: Page = await (
      await this.call("changes?after=" + this.cursor + (rescan ? "&rescan=1" : ""))
    ).json();
    if (page.reset) {
      const ids = new Set(page.items.map((item) => item.id));
      for (const old of this.entries.values())
        if (!ids.has(old.id)) page.items.push({ ...old, deleted: true, revision: "missing" });
    }
    if (page.folders) {
      this.folders = page.folders;
      for (const listener of this.listeners) listener([], false);
    }
    this.publish(page.items, false);
    this.cursor = page.cursor;
    this.skipped = page.skipped;
  }
  refresh() {
    return this.queue(() => this.pull(true));
  }
  watch(problem: (e: unknown) => void, conflict: (file: Entry, original: string) => void) {
    this.conflict = conflict;
    let failed = false;
    const tick = async () => {
      if (this.closed) return;
      try {
        if (!document.hidden) await this.queue(() => this.pull());
        failed = false;
      } catch (e) {
        if (!failed)
          problem(
            e instanceof StaleFile
              ? Error("The folder companion changed. Reopen the folder to recover drafts.")
              : e,
          );
        failed = true;
      }
      if (!this.closed) this.timer = window.setTimeout(tick, failed ? 3000 : 650);
    };
    void tick();
  }
  close() {
    this.departures.close();
    this.closed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
    this.db.close();
  }
  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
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
  async object(digest: string) {
    const blob = await (await this.call("blob/" + digest)).blob();
    if ((await sha(await blob.arrayBuffer())) !== digest)
      throw Error("Attachment changed while reading.");
    return blob;
  }
  nextDraftOrder() {
    return ++this.order;
  }
  async saveDraft(draft: Draft) {
    this.departures.track(draft);
    const tx = this.db.transaction("drafts", "readwrite");
    const put = tx.store.put(draft, keyOf(draft));
    tx.commit?.();
    await Promise.all([put, tx.done]);
    this.departures.done(draft);
  }
  async candidates() {
    return [...(await this.db.getAll("drafts")), ...this.departures.list()];
  }
  async claimDraft(actor: string, id: string, before?: number) {
    const saved = await this.db.get("drafts", actor + "/" + id);
    const handoff = this.departures.read(actor, id);
    const draft =
      handoff && (!saved || handoff.order > (saved.order ?? 0))
        ? {
            ...handoff,
            base: this.entries.get(id) ?? newNote("Untitled.md", "", actor),
            separate: true,
          }
        : saved;
    if (!draft) return;
    if (before !== undefined && draft.at >= before) return "busy" as const;
    const row = this.entries.get(id);
    if (!row && provisional(draft)) return draft;
    // After restart an unrelated file could now have this ID. An uncertain
    // journal is recovered as a separate note, never replayed onto that file.
    return {
      ...draft,
      separate:
        draft.separate ||
        !row ||
        row.deleted ||
        row.path !== draft.base.path ||
        row.revision !== (draft.base as DiskEntry).revision,
    };
  }
  private async retire(draft: Draft) {
    if (draft.actor === this.actor) this.departures.done(draft);
    const tx = this.db.transaction("drafts", "readwrite");
    const saved = await tx.store.get(keyOf(draft));
    if (saved && (saved.token === draft.token || (saved.order ?? 0) < (draft.order ?? 0)))
      await tx.store.delete(keyOf(draft));
    await tx.done;
    const handoff = this.departures.read(draft.actor, draft.id);
    if (handoff && handoff.order <= (draft.order ?? 0))
      this.departures.clear(draft.actor, draft.id, handoff.token);
  }
  readonly writeDraft = async (draft: Draft): Promise<Entry> => ({
    ...draft.base,
    text: draft.text,
    updatedAt: draft.at,
  });
  private async save(entry: Entry, prior?: DiskEntry) {
    const result: DiskEntry = await (
      await this.call("commit", { entry, revision: prior?.revision ?? null })
    ).json();
    this.publish([result], true);
    return result;
  }
  private async recoverCopy(draft: Draft) {
    // Lost create replies and a crash before retirement must be idempotent.
    // Re-read bytes before accepting an earlier copy, never overwrite it.
    await this.pull(true);
    const name = Array.from(displayName(draft.base.path)).slice(0, 46).join("");
    const stem = "Recovered/" + name + " " + draft.token.slice(0, 8);
    for (let i = 0; i < 100; i++) {
      const path = stem + (i ? " " + i : "") + ".md";
      const prior = this.byPath(path);
      if (prior?.text === draft.text) return prior;
      if (!prior) return this.save(newNote(path, draft.text, this.actor));
    }
    throw Error("Choose a different recovery folder. The draft remains on this device.");
  }
  private async checkpoint(draft: Draft, entry: Entry) {
    if (!this.entries.has(draft.id) && provisional(draft)) {
      try {
        return await this.save(entry);
      } catch (error) {
        if (!(error instanceof StaleFile)) throw error;
        await this.pull(true);
        if (!this.entries.has(draft.id) && this.conflicts(entry.path))
          throw new PathConflict("A file or folder already uses " + entry.path + ".");
        if (!this.entries.has(draft.id)) throw error;
      }
    }
    for (let retry = 0; retry < 3; retry++) {
      const current = this.entries.get(draft.id);
      const text =
        !draft.separate && current && !current.deleted && current.kind === "note"
          ? mergeFolderText(draft.base.text, draft.text, current.text)
          : undefined;
      if (text === undefined || !current) {
        const copy = await this.recoverCopy(draft);
        this.conflict?.(copy, draft.id);
        return copy;
      }
      try {
        return await this.save({ ...current, text }, current);
      } catch (error) {
        if (!(error instanceof StaleFile)) throw error;
        await this.pull(true);
      }
    }
    throw Error("The file keeps changing. Your draft is saved locally. Try saving again.");
  }
  commit(items: readonly Entry[], options: Commit = {}) {
    return this.queue(async () => {
      if (options.restore || options.origin === "pull")
        throw Error("No history or replication in a folder.");
      if (options.unchanged?.some((e) => this.entries.get(e.id) !== e)) throw new StaleFile();
      const saved: Entry[] = [];
      for (const entry of items) {
        if (options.draft && options.recovering && entry.id !== options.draft.id) {
          saved.push(await this.recoverCopy(options.draft));
          continue;
        }
        if (options.draft && options.derivedFrom) {
          saved.push(await this.checkpoint(options.draft, entry));
          continue;
        }
        const prev = this.entries.get(entry.id);
        if (prev && (entry as DiskEntry).revision !== prev.revision) throw new StaleFile();
        if (!prev && (entry as DiskEntry).revision) throw new StaleFile();
        if (entry.asset && !prev) {
          const file = options.files?.get(entry.asset.digest);
          if (!file) throw Error("Missing attachment.");
          await this.call("blob/" + entry.asset.digest, file);
        }
        saved.push(await this.save(entry, prev));
      }
      if (options.draft) await this.retire(options.draft);
      return saved;
    });
  }
}
