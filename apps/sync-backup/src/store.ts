import { Database } from "bun:sqlite";
import { mkdirSync, chmodSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type SyncRecord,
  type SyncScope,
  createSyncClientState,
  type SyncClientState,
  type SyncClientStateStore,
} from "@zsh-eng/local-sync";

/** Namespaces this backup reads. Arctic syncs records only; its files stay on devices. */
// `arctic-content` holds the article text that Arctic's web app reads;
// `arctic-annotations` and `arctic-reading` hold highlights, notes and
// reading sessions (records only).
export const NAMESPACES = [
  "reader",
  "spaced",
  "arctic",
  "arctic-content",
  "arctic-annotations",
  "arctic-reading",
];
export const FILE_NAMESPACES = ["reader", "spaced", "arctic-content"];

export class Store {
  db: Database;
  directory: string;
  path: string;
  constructor(directory: string) {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.path = join(this.directory, "mirror.sqlite");
    this.db = new Database(this.path, { create: true, strict: true });
    chmodSync(this.path, 0o600);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scopes(namespace TEXT PRIMARY KEY,origin TEXT NOT NULL,user_id TEXT NOT NULL,epoch TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cursors(namespace TEXT NOT NULL,selection TEXT NOT NULL,state TEXT NOT NULL,last_success TEXT,PRIMARY KEY(namespace,selection));
      CREATE TABLE IF NOT EXISTS records(namespace TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,schema_version INTEGER NOT NULL,wall_time INTEGER NOT NULL,counter INTEGER NOT NULL,device_id TEXT NOT NULL,server_seq INTEGER NOT NULL,is_deleted INTEGER NOT NULL,table_name TEXT,record_id TEXT,PRIMARY KEY(namespace,key));
      CREATE INDEX IF NOT EXISTS records_table ON records(namespace,table_name,is_deleted);
      CREATE INDEX IF NOT EXISTS records_seq ON records(namespace,server_seq);
      CREATE TABLE IF NOT EXISTS reaction_cursors(name TEXT NOT NULL,namespace TEXT NOT NULL,cursor INTEGER NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(name,namespace));
      CREATE TABLE IF NOT EXISTS reaction_backoff(name TEXT NOT NULL,item_key TEXT NOT NULL,tries INTEGER NOT NULL,retry_at INTEGER NOT NULL,reason TEXT,PRIMARY KEY(name,item_key));
      CREATE TABLE IF NOT EXISTS files(namespace TEXT NOT NULL,id TEXT NOT NULL,size INTEGER NOT NULL,media_type TEXT NOT NULL,created_at INTEGER NOT NULL,active INTEGER NOT NULL,sha256 TEXT,verified_at TEXT,PRIMARY KEY(namespace,id));
      CREATE TABLE IF NOT EXISTS file_scans(namespace TEXT PRIMARY KEY,last_success TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY,started_at TEXT NOT NULL,result TEXT NOT NULL);
      CREATE VIEW IF NOT EXISTS live_records AS SELECT * FROM records WHERE is_deleted=0;
      CREATE VIEW IF NOT EXISTS table_counts AS SELECT namespace,table_name,count(*) AS records,sum(is_deleted) AS tombstones FROM records GROUP BY namespace,table_name;
      CREATE VIEW IF NOT EXISTS reader_books AS SELECT record_id,value,json_extract(CASE WHEN json_valid(value) THEN value ELSE '{}' END,'$.title') AS title FROM live_records WHERE namespace='reader' AND table_name='books';
      CREATE VIEW IF NOT EXISTS spaced_operations AS SELECT record_id,value,json_extract(CASE WHEN json_valid(value) THEN value ELSE '{}' END,'$.type') AS operation_type FROM live_records WHERE namespace='spaced';
      CREATE VIEW IF NOT EXISTS arctic_articles AS SELECT a.record_id,json_extract(a.v,'$.url') AS url,json_extract(a.v,'$.title') AS title,json_extract(l.v,'$.saved') AS saved,json_extract(l.v,'$.archived') AS archived,json_extract(l.v,'$.favourite') AS favourite,json_extract(l.v,'$.read') AS read,datetime(json_extract(l.v,'$.savedAt')+978307200,'unixepoch') AS saved_at,json_extract(t.v,'$.names') AS tags
        FROM (SELECT record_id,CASE WHEN json_valid(value) THEN value ELSE '{}' END AS v FROM live_records WHERE namespace='arctic' AND table_name='article') a
        LEFT JOIN (SELECT record_id,CASE WHEN json_valid(value) THEN value ELSE '{}' END AS v FROM live_records WHERE namespace='arctic' AND table_name='library') l USING(record_id)
        LEFT JOIN (SELECT record_id,CASE WHEN json_valid(value) THEN value ELSE '{}' END AS v FROM live_records WHERE namespace='arctic' AND table_name='tags') t USING(record_id);`);
  }
  bindIdentity(origin: string, userId: string) {
    const value = JSON.stringify({ origin, userId });
    const prior = this.db
      .query<{ value: string }, []>(
        "SELECT value FROM metadata WHERE key='identity'",
      )
      .get();
    if (prior && prior.value !== value)
      throw Error(
        "Account or server changed. Use a new --data-dir; the existing mirror is preserved.",
      );
    this.db
      .query("INSERT OR IGNORE INTO metadata VALUES('identity',?)")
      .run(value);
  }
  state(namespace: string, selection: string): SyncClientStateStore {
    const get = this.db.query<{ state: string }, [string, string]>(
      "SELECT state FROM cursors WHERE namespace=? AND selection=?",
    );
    const set = this.db.query(
      "INSERT INTO cursors(namespace,selection,state) VALUES(?,?,?) ON CONFLICT(namespace,selection) DO UPDATE SET state=excluded.state",
    );
    if (!get.get(namespace, selection))
      set.run(
        namespace,
        selection,
        JSON.stringify(
          createSyncClientState(
            `wb_${crypto.randomUUID().replaceAll("-", "")}`,
          ),
        ),
      );
    return {
      read: () => JSON.parse(get.get(namespace, selection)!.state),
      write: (s: SyncClientState) => {
        if (s.scope) this.bindScope(s.scope);
        set.run(namespace, selection, JSON.stringify(s));
      },
    };
  }
  bindScope(s: SyncScope) {
    this.bindIdentity(s.origin, s.userId);
    const prior = this.db
      .query<{ epoch: string }, [string]>(
        "SELECT epoch FROM scopes WHERE namespace=?",
      )
      .get(s.namespace);
    if (prior && prior.epoch !== s.epoch)
      throw Error(
        "Stream epoch changed. Use a new --data-dir; the existing mirror is preserved.",
      );
    this.db
      .query("INSERT OR IGNORE INTO scopes VALUES(?,?,?,?)")
      .run(s.namespace, s.origin, s.userId, s.epoch);
  }
  apply(
    namespace: string,
    records: SyncRecord[],
    stateStore: SyncClientStateStore,
    cursor: number,
  ) {
    const insert = this.db.query(
      `INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET value=excluded.value,schema_version=excluded.schema_version,wall_time=excluded.wall_time,counter=excluded.counter,device_id=excluded.device_id,server_seq=excluded.server_seq,is_deleted=excluded.is_deleted,table_name=excluded.table_name,record_id=excluded.record_id WHERE excluded.server_seq>records.server_seq`,
    );
    this.db
      .transaction(() => {
        for (const r of records) {
          const [table, id] = keyParts(r.key);
          insert.run(
            namespace,
            r.key,
            r.value,
            r.schemaVersion,
            r.hlc.wallTimeMs,
            r.hlc.counter,
            r.deviceId,
            r.serverSeq,
            Number(r.isDeleted),
            table,
            id,
          );
        }
        stateStore.write({ ...stateStore.read()!, pullCursor: cursor });
      })
      .immediate();
  }
  finish(
    namespace: string,
    selection: string,
    stateStore: SyncClientStateStore,
  ) {
    this.db
      .transaction(() => {
        stateStore.write({ ...stateStore.read()!, bootstrapped: true });
        this.db
          .query(
            "UPDATE cursors SET last_success=? WHERE namespace=? AND selection=?",
          )
          .run(new Date().toISOString(), namespace, selection);
      })
      .immediate();
  }
  summary() {
    return {
      identity: this.db
        .query("SELECT value FROM metadata WHERE key='identity'")
        .get(),
      scopes: this.db.query("SELECT * FROM scopes").all(),
      tables: this.db
        .query("SELECT * FROM table_counts ORDER BY namespace,table_name")
        .all(),
      cursors: this.db
        .query(
          "SELECT namespace,selection,json_extract(state,'$.pullCursor') AS cursor,json_extract(state,'$.bootstrapped') AS complete,last_success FROM cursors",
        )
        .all(),
      files: this.db
        .query(
          "SELECT namespace,count(*) AS catalogued,sum(sha256 IS NOT NULL) AS downloaded FROM files WHERE active=1 GROUP BY namespace",
        )
        .all(),
      fileScans: this.db.query("SELECT * FROM file_scans").all(),
    };
  }
  maxSeq(namespace: string): number {
    const row = this.db
      .query<{ seq: number | null }, [string]>(
        "SELECT MAX(server_seq) AS seq FROM records WHERE namespace=?",
      )
      .get(namespace);
    return row?.seq ?? 0;
  }
  recordsSince(
    namespace: string,
    afterSeq: number,
    limit = 500,
  ): StoredRecord[] {
    return this.db
      .query<
        {
          namespace: string;
          key: string;
          value: string;
          schema_version: number;
          wall_time: number;
          counter: number;
          device_id: string;
          server_seq: number;
          is_deleted: number;
          table_name: string | null;
          record_id: string | null;
        },
        [string, number, number]
      >(
        "SELECT namespace,key,value,schema_version,wall_time,counter,device_id,server_seq,is_deleted,table_name,record_id FROM records WHERE namespace=? AND server_seq>? ORDER BY server_seq ASC LIMIT ?",
      )
      .all(namespace, afterSeq, limit)
      .map((row) => ({
        namespace: row.namespace,
        key: row.key,
        value: row.value,
        schemaVersion: row.schema_version,
        wallTimeMs: row.wall_time,
        counter: row.counter,
        deviceId: row.device_id,
        serverSeq: row.server_seq,
        isDeleted: row.is_deleted !== 0,
        tableName: row.table_name,
        recordId: row.record_id,
      }));
  }
  liveRecord(namespace: string, key: string): string | undefined {
    const row = this.db
      .query<{ value: string }, [string, string]>(
        "SELECT value FROM records WHERE namespace=? AND key=? AND is_deleted=0",
      )
      .get(namespace, key);
    return row?.value;
  }
  getReactionCursor(name: string, namespace: string): number | null {
    const row = this.db
      .query<{ cursor: number }, [string, string]>(
        "SELECT cursor FROM reaction_cursors WHERE name=? AND namespace=?",
      )
      .get(name, namespace);
    return row ? row.cursor : null;
  }
  setReactionCursor(name: string, namespace: string, cursor: number): void {
    this.db
      .query(
        "INSERT INTO reaction_cursors(name,namespace,cursor,updated_at) VALUES(?,?,?,?) ON CONFLICT(name,namespace) DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at",
      )
      .run(name, namespace, cursor, new Date().toISOString());
  }
  getBackoff(
    name: string,
    itemKey: string,
  ): { tries: number; retryAt: number; reason: string | null } | null {
    const row = this.db
      .query<{ tries: number; retry_at: number; reason: string | null }, [string, string]>(
        "SELECT tries,retry_at,reason FROM reaction_backoff WHERE name=? AND item_key=?",
      )
      .get(name, itemKey);
    return row
      ? { tries: row.tries, retryAt: row.retry_at, reason: row.reason }
      : null;
  }
  recordBackoff(
    name: string,
    itemKey: string,
    retryAt: number,
    reason?: string,
  ): number {
    const prior = this.getBackoff(name, itemKey);
    const tries = (prior?.tries ?? 0) + 1;
    this.db
      .query(
        "INSERT INTO reaction_backoff(name,item_key,tries,retry_at,reason) VALUES(?,?,?,?,?) ON CONFLICT(name,item_key) DO UPDATE SET tries=excluded.tries,retry_at=excluded.retry_at,reason=excluded.reason",
      )
      .run(name, itemKey, tries, retryAt, reason ?? null);
    return tries;
  }
  clearBackoff(name: string, itemKey: string): void {
    this.db
      .query("DELETE FROM reaction_backoff WHERE name=? AND item_key=?")
      .run(name, itemKey);
  }
  close() {
    this.db.close();
  }
}

export interface StoredRecord {
  namespace: string;
  key: string;
  value: string;
  schemaVersion: number;
  wallTimeMs: number;
  counter: number;
  deviceId: string;
  serverSeq: number;
  isDeleted: boolean;
  tableName: string | null;
  recordId: string | null;
}
export function keyParts(key: string): [string | null, string | null] {
  // Arctic keys are "family/id"; Reader and Spaced keys are JSON pairs.
  const plain = /^([a-z]+)\/([^/]+)$/.exec(key);
  if (plain) return [plain[1]!, plain[2]!];
  try {
    const x = JSON.parse(key);
    return Array.isArray(x) &&
      x.length === 2 &&
      x.every((v) => typeof v === "string")
      ? [x[0], x[1]]
      : [null, null];
  } catch {
    return [null, null];
  }
}
export function objectPath(directory: string, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid object hash");
  return join(directory, "objects", hash);
}
export function hasObject(directory: string, hash: string | null) {
  return !!hash && existsSync(objectPath(directory, hash));
}
