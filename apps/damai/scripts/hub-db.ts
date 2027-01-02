import type { RestorePoint } from "../src/vault/archive-format";
import { Database } from "bun:sqlite";
import { closeSync, constants, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { mergeEntries, pathKey, validateEntry } from "../src/vault/records";
import { validateSettings } from "../src/vault/settings";
import type { Changes, Entry, Hub } from "../src/vault/types";

export class Problem extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const MiB = 1024 * 1024;
export const maxAsset = 128 * MiB;
export const maxPush = 32 * MiB;
export const digest = (value: string | Uint8Array) => Bun.SHA256.hash(value, "hex");

export function checkPrivate(path: string, directory = false) {
  const file = lstatSync(path);
  if (
    (directory ? !file.isDirectory() : !file.isFile() || file.nlink !== 1) ||
    file.mode & 0o077 ||
    (process.getuid && file.uid !== process.getuid())
  )
    throw new Problem(
      400,
      directory
        ? "Choose a dedicated private hub directory (0700)."
        : "Expected a private regular file (0600).",
    );
}

function openDatabase(home: string, staticRoot: string) {
  if (!home.trim()) throw new Problem(400, "Choose a private hub directory.");
  const directory = resolve(home);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkPrivate(directory, true);
  if ((realpathSync(directory) + sep).startsWith(staticRoot + sep))
    throw new Problem(400, "Keep hub data outside the static app.");
  const file = join(directory, "damai.sqlite");
  closeSync(openSync(file, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDWR, 0o600));
  checkPrivate(file);
  for (const ext of ["-wal", "-shm", "-journal"])
    if (lstatSync(file + ext, { throwIfNoEntry: false })) checkPrivate(file + ext);
  return new Database(file, { strict: true });
}

export type Stored = { entry: Entry; seq: number };
type Row = { payload: string; seq: number };
function stored(row: Row): Stored {
  return { entry: JSON.parse(row.payload) as Entry, seq: row.seq };
}
const mismatch = () => new Problem(409, "The item changed. Read its latest revision and retry.");

function settings(data: unknown) {
  try {
    return validateSettings(data);
  } catch {
    throw new Problem(400, "Invalid Damai settings.");
  }
}
async function validate(data: unknown) {
  try {
    return await validateEntry(data);
  } catch {
    throw new Problem(400, "Invalid vault entry or editing history.");
  }
}

export class HubStore {
  readonly hub: Hub;
  readonly actor: string;
  private db: Database;
  constructor(
    readonly home: string,
    staticRoot = resolve(import.meta.dir, "../dist"),
  ) {
    const db = (this.db = openDatabase(home, staticRoot));
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),hub TEXT NOT NULL,actor TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entries(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,
        path_key TEXT NOT NULL,deleted INTEGER NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS paths ON entries(path_key,deleted);
      CREATE TABLE IF NOT EXISTS blobs(digest TEXT PRIMARY KEY,bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS archive_checkpoints(id TEXT NOT NULL, at INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(id,at));
      CREATE TABLE IF NOT EXISTS config(singleton INTEGER PRIMARY KEY CHECK(singleton=1),revision INTEGER NOT NULL,settings TEXT NOT NULL);
      INSERT OR IGNORE INTO config VALUES(1,0,'{}');`);
    db.query("INSERT OR IGNORE INTO identity VALUES(1,?,?)").run(
      crypto.randomUUID(),
      crypto.randomUUID(),
    );
    const identity = db
      .query<{ hub: string; actor: string }, []>("SELECT hub,actor FROM identity")
      .get()!;
    this.hub = { id: identity.hub, label: "Damai" };
    this.actor = identity.actor;
  }
  close() {
    this.db.close();
  }

  config() {
    const row = this.db
      .query<{ revision: number; settings: string }, []>("SELECT revision,settings FROM config")
      .get()!;
    return { version: 1, revision: row.revision, settings: settings(JSON.parse(row.settings)) };
  }

  configure(value: unknown) {
    if (
      !value ||
      typeof value !== "object" ||
      !("version" in value) ||
      value.version !== 1 ||
      !("revision" in value) ||
      typeof value.revision !== "number" ||
      !Number.isSafeInteger(value.revision) ||
      value.revision < 0 ||
      !("settings" in value)
    )
      throw new Problem(400, "Expected config version 1, current revision and settings.");
    const next = settings(value.settings);
    const json = JSON.stringify(next);
    if (Buffer.byteLength(json) > 65536) throw new Problem(413, "Settings are too large.");
    const written = this.db
      .query("UPDATE config SET settings=?,revision=revision+1 WHERE revision=?")
      .run(json, value.revision);
    if (!written.changes)
      throw new Problem(409, "Settings changed. Read the latest revision and retry.");
    return { version: 1, revision: value.revision + 1, settings: next };
  }

  putBlob(id: string, bytes: Uint8Array) {
    if (bytes.byteLength > maxAsset) throw new Problem(413, "Asset exceeds 128 MiB.");
    if (digest(bytes) !== id) throw new Problem(400, "Asset digest mismatch.");
    this.db.query("INSERT OR IGNORE INTO blobs VALUES(?,?)").run(id, bytes);
  }

  blob(id: string) {
    const row = this.db
      .query<{ bytes: Uint8Array<ArrayBuffer> }, [string]>("SELECT bytes FROM blobs WHERE digest=?")
      .get(id);
    if (!row) throw new Problem(404, "Asset is unavailable.");
    if (digest(row.bytes) !== id) throw new Problem(500, "Asset verification failed.");
    return row.bytes;
  }

  // Keep a stable read transaction while a separate CLI process streams
  // the backup. An upload or rename may commit concurrently in WAL mode.
  snapshot(
    visit: (snapshot: {
      config: ReturnType<HubStore["config"]>;
      entries: Iterable<Row>;
      checkpoints: Iterable<{ payload: string }>;
      blobs: Iterable<{ digest: string; bytes: Uint8Array }>;
    }) => void,
  ) {
    this.db.transaction(() =>
      visit({
        config: this.config(),
        checkpoints: this.db
          .query<{ payload: string }, []>("SELECT payload FROM archive_checkpoints ORDER BY id,at")
          .iterate(),
        entries: this.db.query<Row, []>("SELECT seq,payload FROM entries ORDER BY seq").iterate(),
        blobs: this.db
          .query<{ digest: string; bytes: Uint8Array }, []>(
            "SELECT digest,bytes FROM blobs ORDER BY digest",
          )
          .iterate(),
      }),
    )();
  }

  // Only used in a fresh, unpublished database after validating the archive.
  // Browser recovery checkpoints travel with backups, outside the live change stream.
  restoreCheckpoint(point: RestorePoint) {
    this.db
      .query("INSERT INTO archive_checkpoints VALUES(?,?,?)")
      .run(point.id, point.at, JSON.stringify(point));
  }
  restoreConfig(revision: number, value: unknown) {
    const json = JSON.stringify(settings(value));
    if (!Number.isSafeInteger(revision) || revision < 0 || Buffer.byteLength(json) > 65536)
      throw new Problem(400, "Invalid backup settings.");
    this.db.query("UPDATE config SET settings=?,revision=? WHERE singleton=1").run(json, revision);
  }

  // The archive reader validated each Entry and checked duplicate IDs.
  // Bypass the remote merge path and its second full Loro decode.
  insertVerified(entries: Entry[]) {
    this.db
      .transaction(() => {
        for (const entry of entries) this.save(entry, false);
      })
      .immediate();
  }

  checkpointBackup() {
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }

  head() {
    return this.db
      .query<{ head: number }, []>("SELECT coalesce(max(seq),0) AS head FROM entries")
      .get()!.head;
  }

  // Coalesced entries can move between pages. Keep all pages in the same
  // read transaction so a projection never combines different file trees.
  since(cursor: number, visit: (item: Stored) => void) {
    return this.db.transaction(() => {
      const head = this.head();
      if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > head)
        throw new Problem(409, "Mirror is ahead of the hub.");
      const rows = this.db
        .query<Row, [number]>("SELECT seq,payload FROM entries WHERE seq>? ORDER BY seq")
        .iterate(cursor);
      for (const row of rows) visit(stored(row));
      return head;
    })();
  }

  all(includeTrash = false): Stored[] {
    return this.db
      .query<Row, [boolean]>(
        "SELECT seq,payload FROM entries WHERE deleted=0 OR ? ORDER BY path_key,id",
      )
      .all(includeTrash)
      .map(stored);
  }

  get(id: string) {
    const row = this.db.query<Row, [string]>("SELECT seq,payload FROM entries WHERE id=?").get(id);
    return row ? stored(row) : undefined;
  }

  find(idOrPath: string) {
    const known = this.get(idOrPath);
    if (known) return known;
    const rows = this.db
      .query<Row, [string]>(
        "SELECT seq,payload FROM entries WHERE path_key=? ORDER BY deleted LIMIT 2",
      )
      .all(pathKey(idOrPath));
    if (!rows.length) throw new Problem(404, "No item found.");
    if (rows.length > 1) throw new Problem(409, "Several items have this path. Use the item ID.");
    return stored(rows[0]!);
  }

  revision(row: Stored) {
    return this.hub.id + ":" + row.seq;
  }

  changes(after: number): Changes {
    if (!Number.isSafeInteger(after) || after < 0) throw new Problem(400, "Invalid cursor.");
    return this.db.transaction(() => {
      const head = this.head();
      if (after > head) throw new Problem(409, "Cursor is ahead of this hub.");
      const page: Changes = { items: [], cursor: after, more: false };
      let used = 0;
      const rows = this.db.query<Row, [number]>(
        "SELECT seq,payload FROM entries WHERE seq>? ORDER BY seq LIMIT 1",
      );
      // Finish each statement. Bun keeps a cached iterator busy after an early break.
      while (page.cursor < head && page.items.length < 100) {
        const row = rows.get(page.cursor)!;
        const bytes = Buffer.byteLength(row.payload);
        if (used && used + bytes > 2 * MiB) break;
        page.items.push(stored(row).entry);
        page.cursor = row.seq;
        used += bytes;
      }
      page.more = page.cursor < head;
      return page;
    })();
  }

  private save(entry: Entry, replace = true) {
    if (entry.asset) {
      const found = this.db
        .query<{ size: number }, [string]>("SELECT length(bytes) AS size FROM blobs WHERE digest=?")
        .get(entry.asset.digest);
      if (!found || found.size !== entry.asset.size)
        throw new Problem(409, "Upload the verified asset before the entry.");
    }
    // REPLACE deliberately allocates a fresh sequence. A coalesced update
    // always moves past the previous cursor, including during pagination.
    const result = this.db
      .query(
        replace
          ? "INSERT OR REPLACE INTO entries(id,path_key,deleted,payload) VALUES(?,?,?,?)"
          : "INSERT INTO entries(id,path_key,deleted,payload) VALUES(?,?,?,?)",
      )
      .run(entry.id, pathKey(entry.path), entry.deleted, JSON.stringify(entry));
    return { entry, seq: Number(result.lastInsertRowid) };
  }

  unchanged(id: string, base?: Stored) {
    return (
      this.db.query<{ seq: number }, [string]>("SELECT seq FROM entries WHERE id=?").get(id)
        ?.seq === base?.seq
    );
  }

  async commit(base: Stored | undefined, next: Entry): Promise<Stored> {
    const entry = await validate(next);
    const path = pathKey(entry.path);
    return this.db
      .transaction(() => {
        if (!this.unchanged(entry.id, base) || (base && base.entry.id !== entry.id))
          throw mismatch();
        if (
          !entry.deleted &&
          (!base || base.entry.deleted || entry.path !== base.entry.path) &&
          this.db
            .query(`SELECT 1 FROM entries WHERE deleted=0 AND id<>? AND
              (path_key=? OR instr(path_key,?||'/')=1 OR instr(?,path_key||'/')=1) LIMIT 1`)
            .get(entry.id, path, path, path)
        )
          throw new Problem(409, "Another item conflicts with that file or folder path.");
        if (base && JSON.stringify(entry) === JSON.stringify(base.entry)) return base;
        return this.save(entry);
      })
      .immediate();
  }

  async merge(items: unknown) {
    if (!Array.isArray(items) || items.length > 256)
      throw new Problem(400, "Expected up to 256 entries.");
    const entries: Entry[] = [];
    const ids = new Set<string>();
    for (const item of items) {
      const entry = await validate(item);
      if (ids.has(entry.id)) throw new Problem(400, "Duplicate entry in batch.");
      ids.add(entry.id);
      entries.push(entry);
    }
    // Never hold SQLite locks across asynchronous CRDT imports. Check
    // every input revision under the writer lock before saving the batch.
    for (let attempt = 0; attempt < 8; attempt++) {
      const planned: { base: Stored | undefined; merged: Entry }[] = [];
      for (const entry of entries) {
        const base = this.get(entry.id);
        let merged = entry;
        try {
          if (base) merged = await mergeEntries(base.entry, entry);
        } catch {
          throw new Problem(400, "Histories could not be merged.");
        }
        planned.push({ base, merged });
      }
      const committed = this.db
        .transaction(() => {
          if (!planned.every(({ base, merged }) => this.unchanged(merged.id, base))) return false;
          for (const { base, merged } of planned) if (merged !== base?.entry) this.save(merged);
          return true;
        })
        .immediate();
      if (committed) return;
    }
    throw mismatch();
  }
}
