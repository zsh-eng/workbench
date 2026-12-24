import { Database } from "bun:sqlite";
import {
  closeSync,
  fsyncSync,
  fstatSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  readSync,
  rmdirSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  syncScopeSchema,
  type SyncRecord,
  type SyncScope,
} from "@zsh-eng/local-sync";
import { verifyCopy, type CopySource } from "@zsh-eng/local-sync/opfs";
import { cachedLogs, fileDatabase } from "@zsh-eng/local-sync/opfs/worker";
import { NAMESPACES } from "./store";

// Only this sequential diagnostic has the descriptors. Unlink before the
// first write so an interrupted run never leaves a readable replica behind.
function sandbox() {
  const files = new Map<string, number>();
  function descriptor(key: string) {
    const prior = files.get(key);
    if (prior !== undefined) return prior;
    const dir = mkdtempSync(join(tmpdir(), "wb-replica-"));
    const path = join(dir, "scratch");
    const fd = openSync(path, "wx+", 0o600);
    files.set(key, fd);
    unlinkSync(path);
    rmdirSync(dir);
    return fd;
  }
  return {
    open: () =>
      fileDatabase({
        exclusive: (_, task) => task(),
        withFile: cachedLogs(async (key) => {
          const fd = descriptor(key);
          return {
            getSize: () => fstatSync(fd).size,
            truncate: (size) => ftruncateSync(fd, size),
            flush: () => fsyncSync(fd),
            read: (bytes, { at }) => readSync(fd, bytes, 0, bytes.length, at),
            write: (bytes, { at }) => writeSync(fd, bytes, 0, bytes.length, at),
            close() {}, // sandbox owns the anonymous files across cache restarts
          };
        }),
      }),
    close() {
      for (const fd of files.values()) closeSync(fd);
    },
  };
}

function copySource(db: Database, namespace: string): CopySource {
  const scope = syncScopeSchema.parse(
    db
      .query<SyncScope, [string]>(
        "SELECT namespace,origin,user_id AS userId,epoch FROM scopes WHERE namespace=?",
      )
      .get(namespace),
  );
  const identity = db
    .query<{ value: string }, []>(
      "SELECT value FROM metadata WHERE key='identity'",
    )
    .get();
  const bound = identity && JSON.parse(identity.value);
  if (bound?.userId !== scope.userId || bound.origin !== scope.origin)
    throw Error("Mirror scope mismatch");
  const count = db
    .query<{ n: number }, [string]>(
      "SELECT count(*) AS n FROM records WHERE namespace=?",
    )
    .get(namespace)!.n;
  const query = db.query<
    Omit<SyncRecord, "hlc" | "isDeleted"> & {
      wallTimeMs: number;
      counter: number;
      deleted: number;
    },
    [string, number]
  >(
    `SELECT key,value,schema_version AS schemaVersion,wall_time AS wallTimeMs,counter,
      device_id AS deviceId,server_seq AS serverSeq,is_deleted AS deleted
      FROM records WHERE namespace=? AND server_seq>? ORDER BY server_seq LIMIT 500`,
  );
  return {
    scope,
    count,
    *pages() {
      let last = 0;
      for (;;) {
        const page = query.all(namespace, last);
        if (!page.length) break;
        last = page.at(-1)!.serverSeq;
        yield page.map(({ wallTimeMs, counter, deleted, ...row }) => {
          if (deleted !== 0 && deleted !== 1)
            throw Error("Invalid deletion flag");
          return {
            ...row,
            hlc: { wallTimeMs, counter },
            isDeleted: deleted === 1,
          };
        });
      }
    },
  };
}

export async function verifyMirror(directory: string, names?: string[]) {
  const db = new Database(join(directory, "mirror.sqlite"), {
    readonly: true,
    strict: true,
  });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    const available = db
      .query<{ namespace: string }, []>(
        "SELECT namespace FROM scopes ORDER BY namespace",
      )
      .all()
      .map((row) => row.namespace);
    if (!available.length)
      throw Error("No local namespaces. Run wb sync first.");
    const results = [];
    for (const namespace of new Set(names ?? available)) {
      if (!available.includes(namespace) || !NAMESPACES.includes(namespace))
        throw Error("Unknown or absent namespace");
      const source = copySource(db, namespace);
      const { origin, userId, epoch } = source.scope;
      const storage = sandbox();
      try {
        const client = storage.open();
        const profile = {
          app: "wb-rehearsal",
          origin,
          owner: { kind: "account" as const, id: userId },
        };
        const lease = await client({ op: "activate", profile, expected: 0 });
        results.push(
          await verifyCopy(
            client,
            { ...lease, namespace, epoch },
            source,
            storage.open,
          ),
        );
      } finally {
        storage.close();
      }
    }
    return results;
  } finally {
    db.close();
  }
}
