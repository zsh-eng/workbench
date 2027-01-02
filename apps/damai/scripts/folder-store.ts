import { lstatSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { basename, join } from "node:path";
import { isNotePath, newAsset, pathKey, validPath, validateEntry } from "../src/vault/records";
import { decodeNote, encodeNote, mime } from "../src/vault/transfer";
import type { Entry } from "../src/vault/types";
import {
  conflict,
  digest,
  FolderError,
  FolderFiles,
  identity,
  maxAsset,
  maxNote,
  version,
  type Contents,
} from "./folder-files";

type Row = Entry & { revision: string };
type State = { row: Row; physical: string; inode: string; version: string };
type Source = { path: string; physical: string; trashId?: string };
const windowSize = 2048;
const trash = ".damai-trash";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const limit = (path: string) => (isNotePath(path) ? maxNote : maxAsset);
const bad = () => new FolderError(400, "Expected a valid file, relative path and revision.");
function checkPath(path: string) {
  if (!path.isWellFormed()) throw bad();
  validPath(path);
  // Avoid case aliases for ignored folders on APFS.
  validPath(pathKey(path));
}
function defaultId(root: string, path: string) {
  const hash = digest(root + "\0" + path);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    "a" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}
function revision(path: string, data: Contents) {
  return digest(path + "\0" + identity(data.stat) + "\0" + data.hash);
}
async function parseCommit(input: unknown) {
  try {
    const { entry, revision } = input as { entry: Entry; revision: string | null };
    if (
      (revision !== null && typeof revision !== "string") ||
      entry.snapshot !== undefined ||
      !uuid.test(entry.id) ||
      entry.text.includes("\0")
    )
      throw bad();
    checkPath(entry.path);
    // Folder edits use byte revisions, never Loro's editedAt counter.
    const parsed = await validateEntry({ ...entry, editedAt: { n: 1, actor: "disk" } });
    return { entry: parsed, revision };
  } catch {
    throw bad();
  }
}

export class FolderStore {
  readonly folder: { id: string; label: string; epoch: string };
  private readonly files: FolderFiles;
  private watcher?: FSWatcher;
  private seq = 1;
  private initial = true;
  // Bound the incremental cursor window without keeping historical text or
  // binary payloads. Slower tabs get a new full view instead.
  private folders: string[] = [];
  private folderSeq = 0;
  private journal = new Array<string | Row | null>(windowSize);
  private record(row: Row, missing = false) {
    this.journal[++this.seq % windowSize] = missing
      ? { ...row, text: "", encoding: undefined, deleted: true, revision: "missing" }
      : row.id;
  }
  private rows = new Map<string, State>();
  private paths = new Map<string, State>();
  private changed = new Set<string>();
  private skipped = 0;
  private scanDue = 0;
  private staged = new Map<string, Uint8Array<ArrayBuffer>>();

  constructor(root: string) {
    this.files = new FolderFiles(root);
    this.folder = {
      id: defaultId(this.files.rootId, this.files.root),
      label: basename(this.files.root),
      epoch: crypto.randomUUID(),
    };
    try {
      this.watcher = watch(this.files.root, { recursive: true }, (_, file) => {
        if (!file || this.changed.size >= 512) {
          this.scanDue = 0;
          return;
        }
        if (
          file
            .split("/")
            .some(
              (part, i) =>
                (part.startsWith(".") && !(i === 0 && part === trash)) ||
                ["node_modules", "__pycache__"].includes(pathKey(part)),
            )
        )
          return;
        this.changed.add(file);
      });
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = undefined;
        this.scanDue = 0;
      });
    } catch {
      /* A periodic reconciliation also works without events. */
    }
  }
  close() {
    this.watcher?.close();
    this.files.close();
  }
  private load(source: Source, data = this.files.read(source.physical, limit(source.path))) {
    const { path, physical, trashId } = source;
    const previous = this.paths.get(physical);
    const hash = revision(physical, data);
    if (previous?.row.revision === hash) return { ...previous, version: version(data.stat) };
    const modified = Number(data.stat.mtimeMs);
    const entry = isNotePath(path)
      ? decodeNote(path, data.bytes.buffer, "disk", modified)
      : newAsset(
          path,
          { digest: data.hash, type: mime(path), size: data.bytes.length },
          "disk",
          modified,
        );
    const row: Row = {
      ...entry,
      createdAt: Number(data.stat.birthtimeMs),
      deleted: !!trashId,
      revision: hash,
    };
    return { row, physical, inode: identity(data.stat), version: version(data.stat) };
  }
  private install(state: State, id: string) {
    const previous = this.rows.get(id);
    if (previous?.row.revision === state.row.revision) {
      previous.version = state.version;
      return;
    }
    state.row.id = id;
    this.record(state.row);
    // A move can empty the old parent. A new path can fill an empty leaf.
    // Coalesce several mutations into one reconciliation at the next pull.
    if (previous?.physical !== state.physical && (previous || this.folders.length))
      this.scanDue = 0;
    if (previous) this.paths.delete(previous.physical);
    this.rows.set(id, state);
    this.paths.set(state.physical, state);
  }

  // A full reconciliation matches inodes before paths so a renamed note keeps
  // its live ID even when a different file now occupies the original slot.
  private scan(force: boolean) {
    let skipped = 0;
    const folders: string[] = [];
    const sources: { state: State; trashId?: string }[] = [];
    const walk = (prefix: string, base: string, trashId?: string) => {
      const directory = join(this.files.root, prefix);
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        const physical = prefix + item.name;
        if (item.name.startsWith(".")) {
          if (physical === trash && item.isDirectory()) {
            for (const child of readdirSync(join(directory, trash), { withFileTypes: true })) {
              if (child.isDirectory() && uuid.test(child.name))
                walk(trash + "/" + child.name + "/", "", child.name);
            }
          }
          continue;
        }
        const path = base + item.name;
        try {
          if (item.isDirectory()) {
            if (["node_modules", "__pycache__"].includes(pathKey(item.name))) continue;
            // Validate this component as a parent, not a final filename.
            // Finder allows a trailing space and it is part of the path.
            checkPath(path + "/child");
            const before = sources.length + folders.length;
            walk(physical + "/", path + "/", trashId);
            // Each visible branch contributes a file or an empty leaf.
            // Send only leaf paths, leaving their ancestors implicit.
            if (!trashId && sources.length + folders.length === before) folders.push(path);
          } else if (item.isFile()) {
            checkPath(path);
            const prior = this.paths.get(physical);
            const unchanged =
              !force &&
              prior &&
              prior.version === version(lstatSync(join(directory, item.name), { bigint: true }));
            sources.push({
              state: unchanged ? prior : this.load({ path, physical, trashId }),
              trashId,
            });
          } else skipped++;
        } catch {
          skipped++;
        }
      }
    };
    walk("", "");
    const known = new Map<string, string>();
    for (const state of this.rows.values()) known.set(state.inode, state.row.id);
    const reserved = new Set(
      sources.map(({ state, trashId }) => trashId ?? known.get(state.inode)),
    );
    const rows = new Map<string, State>(),
      paths = new Map<string, State>();
    for (const { state, trashId } of sources) {
      const prior = this.paths.get(state.physical);
      const stable = trashId ?? known.get(state.inode);
      // A file that disappears for one scan and comes back at the same
      // path must not adopt a deleted buffer's still-pending draft.
      let id =
        stable ??
        prior?.row.id ??
        (this.initial ? defaultId(this.folder.id, state.row.path) : state.row.id);
      if (trashId && rows.has(id)) {
        skipped++;
        continue;
      }
      for (let attempt = 1; rows.has(id) || (!stable && reserved.has(id)); attempt++)
        id = defaultId(this.folder.id, state.row.path + "\0" + attempt);
      const row = state.row.id === id ? state.row : { ...state.row, id };
      const updated = row === state.row ? state : { ...state, row };
      if (this.rows.get(id)?.row.revision !== row.revision) this.record(row);
      rows.set(id, updated);
      paths.set(state.physical, updated);
    }
    for (const [id, prior] of this.rows) if (!rows.has(id)) this.record(prior.row, true);
    folders.sort();
    if (
      folders.length !== this.folders.length ||
      folders.some((name, i) => name !== this.folders[i])
    ) {
      this.folders = folders;
      this.folderSeq = ++this.seq;
      this.journal[this.seq % windowSize] = null;
    }
    this.initial = false;
    this.rows = rows;
    this.paths = paths;
    this.skipped = skipped;
    this.changed.clear();
    this.scanDue = Date.now() + (this.watcher ? 30_000 : 2_000);
  }
  private refresh(force = false) {
    this.files.check();
    if (force || Date.now() >= this.scanDue) return this.scan(force);
    for (const path of this.changed) {
      const state = this.paths.get(path);
      if (!state) return this.scan(false);
      try {
        const stat = lstatSync(join(this.files.root, path), { bigint: true });
        if (state.inode !== identity(stat)) return this.scan(false);
        if (state.version !== version(stat))
          this.install(
            this.load({
              physical: path,
              path: state.row.path,
              trashId: state.row.deleted ? state.row.id : undefined,
            }),
            state.row.id,
          );
      } catch {
        return this.scan(false);
      }
    }
    this.changed.clear();
  }
  changes(after: number, rescan = false) {
    if (!Number.isSafeInteger(after) || after < 0 || after > this.seq)
      throw new FolderError(409, "Reload the folder.");
    this.refresh(rescan);
    const reset = after === 0 || this.seq - after > windowSize;
    const items: Row[] = [];
    if (reset) {
      for (const state of this.rows.values()) items.push(state.row);
    } else if (after !== this.seq) {
      const seen = new Set<string>();
      for (let seq = this.seq; seq > after; seq--) {
        const item = this.journal[seq % windowSize];
        if (item === null) continue;
        const id = typeof item === "string" ? item : item.id;
        if (seen.has(id)) continue;
        seen.add(id);
        items.push(typeof item === "string" ? this.rows.get(id)!.row : item);
      }
    }
    const folders = reset || after < this.folderSeq ? this.folders : undefined;
    return { cursor: this.seq, items, reset, skipped: this.skipped, folders };
  }
  putBlob(hash: string, bytes: Uint8Array<ArrayBuffer>) {
    if (bytes.length > maxAsset || digest(bytes) !== hash)
      throw new FolderError(400, "Attachment checksum or size mismatch.");
    let size = bytes.length;
    for (const [id, file] of this.staged) if (id !== hash) size += file.length;
    if (size > maxAsset * 2 || this.staged.size >= 512)
      throw new FolderError(413, "Too many uploads in progress.");
    this.staged.set(hash, bytes);
  }
  blob(hash: string) {
    this.files.check();
    for (const { row, physical } of this.rows.values())
      if (row.asset?.digest === hash) {
        const file = this.files.read(physical, maxAsset);
        if (file.hash === hash) return file.bytes;
      }
    throw new FolderError(404, "Attachment not found.");
  }
  async commit(input: unknown) {
    const { entry, revision: expected } = await parseCommit(input);
    this.files.check();
    const prior = this.rows.get(entry.id);
    if (expected === null ? prior || entry.deleted : !prior || prior.row.revision !== expected)
      conflict();
    const physical = entry.deleted ? trash + "/" + entry.id + "/" + entry.path : entry.path;
    const source = { physical, path: entry.path, trashId: entry.deleted ? entry.id : undefined };
    const occupant = this.paths.get(physical);
    if (occupant && occupant !== prior) conflict();
    const before = prior && this.files.read(prior.physical, limit(prior.row.path));
    if (
      prior &&
      before &&
      (revision(prior.physical, before) !== expected || prior.row.kind !== entry.kind)
    )
      conflict();
    let data: Contents;
    if (prior && before && prior.physical !== physical) {
      if (entry.text !== prior.row.text || entry.asset?.digest !== prior.row.asset?.digest)
        conflict();
      data = this.files.move(prior.physical, physical, before);
    } else {
      if (entry.deleted || (prior && entry.kind === "asset")) conflict();
      if (prior && entry.text === prior.row.text) return prior.row;
      if (before && !(before.stat.mode & 0o200n))
        throw new FolderError(403, "The note is read-only.");
      let bytes: Uint8Array;
      if (entry.asset) {
        bytes = this.staged.get(entry.asset.digest) ?? this.blob(entry.asset.digest);
        if (entry.asset.size !== bytes.length) throw bad();
      } else {
        const encoding = prior ? prior.row.encoding : entry.encoding;
        if (entry.text.startsWith("\ufeff") && !encoding?.bom) throw bad();
        bytes = encodeNote({ ...entry, encoding });
        if (bytes.length > maxNote) throw new FolderError(413, "Note exceeds 8 MiB.");
      }
      this.files.write(physical, bytes, before);
      if (entry.asset) this.staged.delete(entry.asset.digest);
      data = this.files.read(physical, limit(entry.path));
    }
    const state = this.load(source, data);
    this.install(state, entry.id);
    if (state.row.text !== entry.text || state.row.asset?.digest !== entry.asset?.digest)
      conflict();
    return state.row;
  }
}
