import { NoteFiles } from "./note-files";
import type { NotesBackend } from "./backend";
import type { Commit, Listener } from "./store";
import { StaleFile, type Draft } from "./write-state";
import type { Departures } from "./departure";
import { ImageFrames } from "./imageFrames";
import { displayName, newNote, sha } from "./records";
import { PathConflict, PathIndex } from "./paths";
import type { Entry } from "./types";
import { mergeFolderText } from "./folder-merge";

export type DiskEntry = Entry & { revision: string };
export type Mount = { id: string; label: string; epoch: string };
type Page = {
  folders?: string[];
  items: DiskEntry[];
  cursor: number;
  reset: boolean;
  skipped: number;
};
export interface FolderIO {
  mount: Mount;
  changes(after: number, rescan: boolean): Promise<Page>;
  commit(entry: Entry, revision: string | null): Promise<DiskEntry>;
  read(digest: string): Promise<Blob>;
  stage(digest: string, blob: Blob): Promise<void>;
  saveDraft(draft: Draft): Promise<void>;
  drafts(): Promise<Draft[]>;
  draft(actor: string, id: string): Promise<Draft | undefined>;
  retire(draft: Draft): Promise<void>;
  departures?: Departures;
  close(): void;
}
// Every entry that ever came from disk carries a revision, even when
// blank. Only a new editor tab can still have an unversioned blank base.
const provisional = (draft: Draft) =>
  !draft.separate && draft.id === draft.base.id && !("revision" in draft.base) && !draft.base.text;
// Serialize change pages and commits so a slow poll cannot undo a new write.
export class FolderVault extends NoteFiles implements NotesBackend {
  readonly actor = crypto.randomUUID();
  readonly images = new ImageFrames();
  readonly entries = new Map<string, DiskEntry>();
  private paths = new PathIndex();
  private listeners = new Set<Listener>();
  private order = 0;
  private cursor = 0;
  private serial: Promise<unknown> = Promise.resolve();
  private timer?: number;
  private closed = false;
  private conflict?: (file: Entry, original: string) => void;
  folders: string[] = [];
  skipped = 0;
  get key() {
    return "folder." + this.io.mount.id;
  }
  get label() {
    return this.io.mount.label;
  }

  private constructor(private io: FolderIO) {
    super();
  }
  static async open(request: (path: string, init: RequestInit) => Promise<Response> = fetch) {
    if (import.meta.env.MODE === "desktop") throw Error("Desktop folders use native storage.");
    const { browserFolder } = await import("./browser-folder");
    return this.connect(await browserFolder(request));
  }
  static async connect(io: FolderIO) {
    const vault = new FolderVault(io);
    try {
      await vault.refresh();
      return vault;
    } catch (e) {
      vault.close();
      throw e;
    }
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
    const page = await this.io.changes(this.cursor, rescan);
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
        // WebKit can mark a desktop window as hidden while another app edits its files.
        if (import.meta.env.MODE === "desktop" || !document.hidden)
          await this.queue(() => this.pull());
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
    this.io.departures?.close();
    this.closed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
    this.io.close();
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
    const blob = await this.io.read(digest);
    if ((await sha(await blob.arrayBuffer())) !== digest)
      throw Error("Attachment changed while reading.");
    return blob;
  }
  nextDraftOrder() {
    return ++this.order;
  }
  async saveDraft(draft: Draft) {
    this.io.departures?.track(draft);
    await this.io.saveDraft(draft);
    this.io.departures?.done(draft);
  }
  async candidates() {
    return [...(await this.io.drafts()), ...(this.io.departures?.list() ?? [])];
  }
  async claimDraft(actor: string, id: string, before?: number) {
    const saved = await this.io.draft(actor, id);
    const handoff = this.io.departures?.read(actor, id);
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
    if (draft.actor === this.actor) this.io.departures?.done(draft);
    await this.io.retire(draft);
    const handoff = this.io.departures?.read(draft.actor, draft.id);
    if (handoff && handoff.order <= (draft.order ?? 0))
      this.io.departures?.clear(draft.actor, draft.id, handoff.token);
  }
  readonly writeDraft = async (draft: Draft): Promise<Entry> => ({
    ...draft.base,
    text: draft.text,
    updatedAt: draft.at,
  });
  private async save(entry: Entry, prior?: DiskEntry) {
    const result = await this.io.commit(entry, prior?.revision ?? null);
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
          await this.io.stage(entry.asset.digest, file);
        }
        saved.push(await this.save(entry, prev));
      }
      if (options.draft) await this.retire(options.draft);
      return saved;
    });
  }
}
