import { Database } from "bun:sqlite";
import {
  closeSync,
  constants,
  fsyncSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { parseEvent, references, validateParents, type JournalEvent } from "../src/journal/model";

export const maxObject = 64 * 1024 * 1024;
export class Fault extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Only content-verified objects may have another link. A crash between
// publishing an object and unlinking its temporary name leaves two.
export function privatePath(path: string, kind: "file" | "object" | "directory" = "file") {
  const info = lstatSync(path);
  if (
    (kind === "directory"
      ? !info.isDirectory()
      : !info.isFile() || (kind === "file" && info.nlink !== 1)) ||
    info.mode & 0o077 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new Fault(400, "Use a private directory (0700) and private files (0600).");
  return info;
}

// Vite can serve source files and copy public/ during a build. Check
// each existing ancestor before creating anything, including aliases
// into the workspace and paths that leave it through another symlink.
export function outsideProject(path: string) {
  const roots = ["../../..", "../public", "../dist"]
    .map((part) => resolve(import.meta.dir, part))
    .filter(existsSync)
    .map((path) => realpathSync(path));
  for (let part = resolve(path); ; part = dirname(part)) {
    if (existsSync(part)) {
      const target = realpathSync(part);
      if (roots.some((root) => target === root || target.startsWith(root + sep)))
        throw new Fault(400, "Keep journal data and keys outside the project.");
    }
    if (part === dirname(part)) break;
  }
}

function directory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  privatePath(path, "directory");
  return realpathSync(path);
}

type Row = { seq: number; payload: string };
const hash = (bytes: Uint8Array) => Bun.SHA256.hash(bytes, "hex");

export class JournalDB {
  readonly id: string;
  private db: Database;
  private objects: string;

  constructor(home: string) {
    if (!home.trim()) throw new Fault(400, "Provide a private journal directory.");
    outsideProject(home);
    const root = directory(resolve(home));
    outsideProject(root);
    this.objects = directory(join(root, "objects"));
    const path = join(root, "journal.sqlite");
    closeSync(openSync(path, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDWR, 0o600));
    privatePath(path);
    for (const suffix of ["-wal", "-shm", "-journal"])
      if (lstatSync(path + suffix, { throwIfNoEntry: false })) privatePath(path + suffix);
    const db = (this.db = new Database(path, { strict: true }));
    try {
      db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),id TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,payload TEXT NOT NULL,receipt TEXT NOT NULL);`);
      db.transaction(() => {
        if (!db.query("SELECT 1 FROM pragma_table_info('events') WHERE name='receipt'").get())
          db.exec(`ALTER TABLE events ADD COLUMN receipt TEXT NOT NULL DEFAULT '';
                   UPDATE events SET receipt=lower(hex(randomblob(16)));`);
      }).immediate();
      db.query("INSERT OR IGNORE INTO identity VALUES(1,?)").run(crypto.randomUUID());
      this.id = db.query<{ id: string }, []>("SELECT id FROM identity").get()!.id;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  // The token belongs to this commit, not its event ID. Replaying the
  // same event at the same sequence on a restored branch gets a new token.
  private history() {
    const tip = this.db
      .query<{ seq: number; receipt: string }, []>(
        "SELECT seq,receipt FROM events ORDER BY seq DESC LIMIT 1",
      )
      .get();
    return tip ? tip.seq + ":" + tip.receipt : "0";
  }

  checkHistory(value: string | null) {
    if (value === "0") return;
    if (!value) throw new Fault(428, "Journal history receipt required.");
    const match = /^([1-9]\d{0,15}):([a-f0-9]{32})$/.exec(value);
    if (!match || !Number.isSafeInteger(Number(match[1])))
      throw new Fault(400, "Invalid journal history receipt.");
    if (
      !this.db
        .query("SELECT 1 FROM events WHERE seq=? AND receipt=?")
        .get(Number(match[1]), match[2])
    )
      throw new Fault(412, "Journal history changed.");
  }

  changes(
    after: number | undefined,
    before: number | undefined,
    limit: number,
    history: string | null,
  ) {
    return this.db.transaction(() => {
      this.checkHistory(history);
      return { ...this.page(after, before, limit), history: this.history() };
    })();
  }

  private page(after: number | undefined, before: number | undefined, limit: number) {
    const ascending = after !== undefined;
    if (
      ascending &&
      after >
        this.db
          .query<{ head: number }, []>("SELECT coalesce(max(seq),0) AS head FROM events")
          .get()!.head
    )
      throw new Fault(409, "Cursor is ahead of this journal.");
    const rows = this.db
      .query<Row, [number, number]>(
        ascending
          ? "SELECT seq,payload FROM events WHERE seq>? ORDER BY seq LIMIT ?"
          : "SELECT seq,payload FROM events WHERE seq<=? ORDER BY seq DESC LIMIT ?",
      )
      .all(after ?? (before === undefined ? Number.MAX_SAFE_INTEGER : before - 1), limit + 1);
    const more = rows.length > limit;
    if (more) rows.pop();
    const first = rows[0]?.seq ?? 0,
      last = rows.at(-1)?.seq ?? 0;
    return {
      events: rows.map((row) => JSON.parse(row.payload) as JournalEvent),
      low: Math.min(first, last),
      high: Math.max(first, last),
      more,
    };
  }

  append(values: unknown, history: string | null) {
    if (!Array.isArray(values) || values.length > 128)
      throw new Fault(400, "Expected up to 128 journal events.");
    let events: JournalEvent[];
    try {
      events = values.map(parseEvent);
    } catch {
      throw new Fault(400, "Invalid journal event.");
    }
    // Objects are immutable. Check each distinct file before taking the SQLite lock.
    const checked = new Map<string, number>();
    for (const event of events) {
      for (const { digest, size } of references(event)) {
        if (!checked.has(digest)) checked.set(digest, this.verifiedSize(digest, 409));
        if (checked.get(digest) !== size) throw new Fault(409, "Journal object size mismatch.");
      }
    }
    const find = this.db.query<{ payload: string }, [string]>(
      "SELECT payload FROM events WHERE id=?",
    );
    const add = this.db.query(
      "INSERT INTO events(id,payload,receipt) VALUES(?,?,lower(hex(randomblob(16))))",
    );
    return this.db
      .transaction(() => {
        this.checkHistory(history);
        for (const event of events) {
          const payload = JSON.stringify(event);
          const old = find.get(event.id);
          if (old) {
            if (old.payload !== payload) throw new Fault(409, "Journal event ID already in use.");
            continue;
          }
          const parents = event.parents.map((id) => {
            const parent = find.get(id);
            if (!parent) throw new Fault(409, "Missing parent revision.");
            return JSON.parse(parent.payload) as JournalEvent;
          });
          try {
            validateParents(event, parents);
          } catch {
            throw new Fault(409, "Incompatible parent revisions.");
          }
          const added = add.run(event.id, payload);
          if (!Number.isSafeInteger(Number(added.lastInsertRowid)))
            throw new Fault(500, "Journal sequence exhausted.");
        }
        return this.history();
      })
      .immediate();
  }

  private objectPath(digest: string) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Fault(400, "Invalid digest.");
    privatePath(this.objects, "directory");
    return join(this.objects, digest);
  }

  // HEAD and metadata retries can share verification for an unchanged
  // file. A new process, inode, write or metadata change forces a recheck.
  // Always hash the actual response bytes on GET.
  private verified = new Map<string, string>();

  verifiedSize(digest: string, missing = 404) {
    const path = this.objectPath(digest);
    const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!info) throw new Fault(missing, "Journal object is missing.");
    const stamp = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
    if (info.mtimeNs === undefined || info.ctimeNs === undefined)
      return this.object(digest).byteLength;
    if (this.verified.get(digest) !== stamp) {
      const size = this.object(digest).byteLength;
      if (this.verified.size >= 256) this.verified.delete(this.verified.keys().next().value!);
      this.verified.set(digest, stamp);
      return size;
    }
    return Number(info.size);
  }
  object(digest: string) {
    const path = this.objectPath(digest);
    if (!lstatSync(path, { throwIfNoEntry: false }))
      throw new Fault(404, "Journal object is missing.");
    if (privatePath(path, "object").size > maxObject)
      throw new Fault(422, "Invalid journal object size.");
    const bytes = readFileSync(path);
    if (hash(bytes) !== digest) throw new Fault(422, "Journal object verification failed.");
    return bytes;
  }

  put(digest: string, bytes: Uint8Array) {
    const path = this.objectPath(digest);
    if (bytes.length > maxObject) throw new Fault(413, "Object exceeds 64 MiB.");
    if (hash(bytes) !== digest) throw new Fault(400, "Journal object digest mismatch.");
    if (lstatSync(path, { throwIfNoEntry: false })) {
      if (!this.object(digest).equals(bytes))
        throw new Fault(409, "Journal object already exists.");
      return;
    }
    // A crash cannot leave a partial object at its permanent name. A racing
    // upload may win the link, but never replace a previously stored file.
    const temp = join(this.objects, "." + crypto.randomUUID());
    const fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
      try {
        linkSync(temp, path);
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== "EEXIST" ||
          !this.object(digest).equals(bytes)
        )
          throw error;
      }
    } finally {
      closeSync(fd);
      unlinkSync(temp);
    }
    const dir = openSync(this.objects, "r");
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  }
}
