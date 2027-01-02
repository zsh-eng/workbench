// Damai vault archive v1. Big-endian u32 lengths, UTF-8 JSON, raw blobs.
// No paths from the file are ever used as filesystem names or SQL statements.
import {
  closeSync,
  copyFileSync,
  constants,
  fsyncSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { magic as prefix, header, checkpointReader } from "../src/vault/archive-format";
import { validateEntry } from "../src/vault/records";
import { validateSettings } from "../src/vault/settings";
import type { Entry } from "../src/vault/types";
import { HubStore, Problem, checkPrivate, digest, maxAsset, MiB } from "./hub-db";

const magic = Buffer.from(prefix);
const bad = () => new Problem(400, "Incomplete, corrupt or unsupported Damai vault backup.");

// Resolve through /tmp aliases before checking the destination. Do not
// publish a private archive inside the worktree (including dist/public).
export function outputPath(target: string) {
  if (!target.trim()) throw new Problem(400, "Choose a destination.");
  const path = resolve(target);
  const parent = realpathSync(dirname(path));
  const root = realpathSync(resolve(import.meta.dir, "../../.."));
  if (parent === root || parent.startsWith(root + sep))
    throw new Problem(400, "Keep private vaults, keys and exports outside the project.");
  return join(parent, path.slice(dirname(path).length));
}

function stream(store: HubStore, fd: number) {
  const hash = new Bun.SHA256();
  const size = Buffer.alloc(4);
  function write(bytes: Uint8Array) {
    let offset = 0;
    while (offset < bytes.length) {
      const n = writeSync(fd, bytes, offset, bytes.length - offset);
      if (n <= 0) throw new Problem(500, "Backup write failed.");
      offset += n;
    }
  }
  // Batch short row headers and JSON payloads without copying large assets.
  const buffer = Buffer.allocUnsafe(128 * 1024);
  let used = 0;
  function flush() {
    if (used) write(buffer.subarray(0, used));
    used = 0;
  }
  function append(bytes: Uint8Array) {
    hash.update(bytes);
    if (bytes.length + used > buffer.length) flush();
    if (bytes.length >= buffer.length) write(bytes);
    else {
      buffer.set(bytes, used);
      used += bytes.length;
    }
  }
  function frame(bytes: Uint8Array) {
    size.writeUInt32BE(bytes.length);
    append(size);
    append(bytes);
  }
  append(magic);
  store.snapshot(({ config, blobs, entries, checkpoints }) => {
    frame(
      Buffer.from(
        JSON.stringify({
          source: store.hub.id,
          revision: config.revision,
          settings: config.settings,
        }),
      ),
    );
    for (const { digest: id, bytes } of blobs) {
      if (digest(bytes) !== id) throw new Problem(500, "Asset verification failed.");
      append(Buffer.from([1]));
      append(Buffer.from(id, "hex"));
      frame(bytes);
    }
    for (const { payload } of entries) {
      append(Buffer.from([2]));
      frame(Buffer.from(payload));
    }
    for (const { payload } of checkpoints) {
      append(Buffer.from([3]));
      frame(Buffer.from(payload));
    }
  });
  flush();
  write(Buffer.from(hash.digest("hex"), "hex"));
  fsyncSync(fd);
}

async function readArchive(file: string, db?: HubStore) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const { size, mode } = fstatSync(fd);
    if ((mode & constants.S_IFMT) !== constants.S_IFREG || size < magic.length + 36) throw bad();
    let offset = 0;
    const hash = new Bun.SHA256();
    let buffer = Buffer.alloc(0);
    let pos = 0;
    function read(n: number, include = true) {
      if (n > size - offset) throw bad();
      if (pos + n > buffer.length) {
        const window = Math.min(size - offset, Math.max(128 * 1024, n));
        buffer = Buffer.allocUnsafe(window);
        pos = 0;
        let done = 0;
        while (done < window) {
          const m = readSync(fd, buffer, done, window - done, offset + done);
          if (!m) throw bad();
          done += m;
        }
      }
      const bytes = buffer.subarray(pos, pos + n);
      pos += n;
      offset += n;
      if (include) hash.update(bytes);
      return bytes;
    }
    const frame = (limit: number) => {
      const n = read(4).readUInt32BE();
      if (n > limit) throw bad();
      return read(n);
    };
    const utf8 = new TextDecoder("utf8", { fatal: true });
    const json = (limit: number) => JSON.parse(utf8.decode(frame(limit))) as unknown;
    if (!read(magic.length).equals(magic)) throw bad();
    const info = header.parse(json(128 * 1024));
    const settings = validateSettings(info.settings);
    if (Buffer.byteLength(JSON.stringify(settings)) > 65536) throw bad();
    db?.restoreConfig(info.revision, settings);

    const assets = new Map<string, number>();
    const ids = new Set<string>();
    const notes = new Set<string>();
    const checked = checkpointReader(notes);
    let history = false;
    let pending: Entry[] = [];
    let used = 0;
    const flush = () => {
      if (db && pending.length) db.insertVerified(pending);
      pending = [];
      used = 0;
    };
    while (offset < size - 32) {
      const before = offset;
      const tag = read(1)[0];
      if (tag === 1 && !ids.size) {
        const id = read(32).toString("hex");
        const bytes = frame(maxAsset);
        if (assets.has(id) || digest(bytes) !== id) throw bad();
        assets.set(id, bytes.length);
        db?.putBlob(id, bytes);
      } else if (tag === 2 && !history) {
        const entry = await validateEntry(json(256 * MiB));
        if (
          ids.has(entry.id) ||
          (entry.asset && assets.get(entry.asset.digest) !== entry.asset.size)
        )
          throw bad();
        ids.add(entry.id);
        if (entry.kind === "note") notes.add(entry.id);
        if (db) {
          pending.push(entry);
          used += offset - before;
          if (pending.length === 128 || used >= 4 * MiB) flush();
        }
      } else if (tag === 3) {
        if (!history) flush();
        history = true;
        const point = checked(json(256 * MiB));
        db?.restoreCheckpoint(point);
      } else throw bad();
    }
    if (offset !== size - 32) throw bad();
    const checksum = hash.digest("hex");
    if (read(32, false).toString("hex") !== checksum || fstatSync(fd).size !== size) throw bad();
    flush();
    return { source: info.source, entries: ids.size, blobs: assets.size, bytes: size, checksum };
  } catch {
    throw bad();
  } finally {
    closeSync(fd);
  }
}

export function verifyBackup(file: string) {
  return readArchive(file);
}

export async function backup(db: HubStore, destination: string) {
  const file = outputPath(destination);
  if (lstatSync(file, { throwIfNoEntry: false }))
    throw new Problem(409, "Choose a new backup filename.");
  const stage = mkdtempSync(join(dirname(file), ".damai-backup-"));
  try {
    const tmp = join(stage, "archive");
    const fd = openSync(tmp, "wx", 0o600);
    try {
      stream(db, fd);
    } finally {
      closeSync(fd);
    }
    const stats = await verifyBackup(tmp);
    linkSync(tmp, file);
    return { ...stats, file };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function restoreBackup(file: string, destination: string) {
  const home = outputPath(destination);
  if (lstatSync(home, { throwIfNoEntry: false }))
    throw new Problem(409, "Restore requires a new hub directory.");
  // Only publish the fully verified database. No tokens, hub IDs, actor IDs
  // or old cursors are inherited, even if the source server is still online.
  const stage = mkdtempSync(join(dirname(home), ".damai-restore-"));
  try {
    const db = new HubStore(stage);
    let stats;
    try {
      stats = await readArchive(file, db);
    } finally {
      db.close();
    }
    const checked = new HubStore(stage);
    try {
      if (checked.head() !== stats.entries || checked.hub.id === stats.source) throw bad();
      checked.checkpointBackup();
    } finally {
      checked.close();
    }
    const sqlite = join(stage, "damai.sqlite");
    checkPrivate(sqlite);
    if (lstatSync(sqlite + "-wal", { throwIfNoEntry: false })?.size) throw bad();
    // sqlite3_close_v2 can retain a vnode under the staged WAL path until
    // Bun finalizes the statements. Publish a distinct, checkpointed inode.
    const ready = join(stage, "ready");
    copyFileSync(sqlite, ready, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    checkPrivate(ready);
    const fd = openSync(ready, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    mkdirSync(home, { mode: 0o700 });
    linkSync(ready, join(home, "damai.sqlite"));
    return { ...stats, hub: checked.hub, home };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
