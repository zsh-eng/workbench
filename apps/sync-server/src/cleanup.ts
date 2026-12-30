import type { Bindings } from "./env";
import { objectPath } from "./quota";

const DAY = 86_400_000;
const BATCH = 200;
const PAGES = 4;
const PAGE_SIZE = 500;
const MANAGED =
  /^users\/[^/]+\/apps\/(?:reader|papers|spaced|arctic-content)\/xxh64:[0-9a-f]{16}(?:\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?$/;

type Policy = {
  mode: "off" | "audit" | "delete";
  deleted_days: number;
  abandoned_days: number;
  cursor: string | null;
};
type Candidate = {
  user_id: string;
  namespace: string;
  id: string;
  r2_key: string | null;
  bytes: number;
};

// Preflight paths before claiming them. Match the age and exact generation
// again in D1 so a concurrent restore or new reservation wins the race.
async function retire(
  env: Bindings,
  apply: boolean,
  table: "file_storage" | "sync_uploads",
  cutoff: number,
) {
  const db = env.DATABASE;
  const file = table === "file_storage";
  const time = file ? "deleted_at" : "created_at";
  const fields = "user_id,namespace,id,r2_key," + (file ? "file_size" : "bytes") + " AS bytes";
  const { results } = await db
    .prepare(
      `SELECT ${fields} FROM ${table} WHERE purging>=0 AND ${time}<=? ORDER BY ${time} LIMIT ${BATCH}`,
    )
    .bind(cutoff)
    .all<Candidate>();
  const valid: Candidate[] = [],
    invalid: Candidate[] = [];
  const path = (row: Candidate) => objectPath(row.user_id, row.namespace, row.id);
  for (const row of results) {
    const base = path(row);
    const key = row.r2_key ?? base;
    if (MANAGED.test(key) && (key === base || key.startsWith(base + "/"))) valid.push(row);
    else invalid.push(row);
  }
  const matches = `(user_id,namespace,id,coalesce(r2_key,'')) IN
      (SELECT json_extract(value,'$.user_id'),json_extract(value,'$.namespace'),
              json_extract(value,'$.id'),coalesce(json_extract(value,'$.r2_key'),'')
       FROM json_each(?))`;
  const claim = async (rows: Candidate[], flag: number) => {
    if (!apply || !rows.length) return rows;
    const { results: marked } = await db
      .prepare(`UPDATE ${table} SET purging=? WHERE ${time}<=? AND ${matches}
      AND EXISTS (SELECT 1 FROM sync_cleanup WHERE mode='delete') RETURNING ${fields}`)
      .bind(flag, cutoff, JSON.stringify(rows))
      .all<Candidate>();
    return marked;
  };
  // Quarantine malformed imports without blocking subsequent batches.
  const quarantined = await claim(invalid, -1);
  const claimed = await claim(valid, 1);
  if (apply && claimed.length) {
    // An uncertain R2 result keeps the charge and the mark. A new upload
    // gets a fresh key even when two runs retire the same generation.
    await env.FILES.delete(claimed.map((row) => row.r2_key ?? path(row)));
    await db
      .prepare(`DELETE FROM ${table} WHERE purging=1 AND ${matches}`)
      .bind(JSON.stringify(claimed))
      .run();
  }
  return {
    count: claimed.length,
    bytes: claimed.reduce((n, row) => n + row.bytes, 0),
    quarantined: quarantined.length,
  };
}

// Preserve every generation when a scoped row is quarantined or its
// catalogue path is inconsistent, even if the bad path points elsewhere.
function candidate({ key, version, size }: Pick<R2Object, "key" | "version" | "size">) {
  if (!MANAGED.test(key)) return [];
  const [, encoded, , namespace, id] = key.split("/");
  try {
    const user = decodeURIComponent(encoded);
    if (encodeURIComponent(user) !== encoded) return [];
    return [
      { key, version, bytes: size, user, namespace, id, base: objectPath(user, namespace, id) },
    ];
  } catch {
    return [];
  }
}

const UNTRACKED = `WITH candidate AS (
    SELECT json_extract(value,'$.key') AS key,json_extract(value,'$.version') AS version,
      json_extract(value,'$.bytes') AS bytes,json_extract(value,'$.user') AS user_id,
      json_extract(value,'$.namespace') AS namespace,json_extract(value,'$.id') AS id,
      json_extract(value,'$.base') AS base FROM json_each(?)
  ) SELECT key,version,bytes FROM candidate WHERE NOT EXISTS (SELECT 1 FROM file_storage f WHERE f.r2_key=candidate.key)
  AND NOT EXISTS (SELECT 1 FROM sync_uploads u WHERE u.r2_key=candidate.key)
  AND NOT EXISTS (SELECT 1 FROM sync_file_targets t WHERE t.user_id=candidate.user_id
    AND t.namespace=candidate.namespace AND t.id=candidate.id AND (
      t.purging<0 OR t.r2_key IS NULL OR (t.r2_key<>candidate.base AND
        substr(t.r2_key,1,length(candidate.base)+1)<>candidate.base||'/')
    ))`;

// Only new generation keys can enter the catalogue. An old untracked
// object cannot be reused by a retry. Pause collection for manual imports.
async function sweep(env: Bindings, policy: Policy, now: number) {
  const db = env.DATABASE;
  let cursor = policy.cursor,
    scanned = 0,
    untracked = 0;
  for (let page = 0; page < PAGES; page++) {
    const list = await env.FILES.list({
      prefix: "users/",
      limit: PAGE_SIZE,
      cursor: cursor ?? undefined,
    });
    scanned += list.objects.length;
    const objects = list.objects.flatMap(candidate);
    if (objects.length) {
      const { results } = await db
        .prepare(UNTRACKED)
        .bind(JSON.stringify(objects))
        .all<{ key: string; version: string }>();
      untracked += results.length;
      if (policy.mode === "delete" && results.length) {
        await db
          .prepare(`INSERT INTO sync_orphans(r2_key,version,first_seen)
          SELECT json_extract(value,'$.key'),json_extract(value,'$.version'),? FROM json_each(?) WHERE true
          ON CONFLICT(r2_key) DO UPDATE SET version=excluded.version,first_seen=excluded.first_seen
          WHERE version<>excluded.version`)
          .bind(now, JSON.stringify(results))
          .run();
      }
    }
    cursor = list.truncated ? list.cursor : null;
    if (!cursor) break;
  }
  if (cursor !== policy.cursor)
    await db
      .prepare("UPDATE sync_cleanup SET cursor=? WHERE singleton=1 AND cursor IS ? AND mode=?")
      .bind(cursor, policy.cursor, policy.mode)
      .run();
  return { scanned, untracked };
}

async function expireOrphans(env: Bindings, cutoff: number) {
  const db = env.DATABASE;
  const { results } = await db
    .prepare(
      "SELECT r2_key AS key,version FROM sync_orphans WHERE first_seen<=? ORDER BY first_seen LIMIT 32",
    )
    .bind(cutoff)
    .all<{ key: string; version: string }>();
  const verified = [];
  for (const row of results) {
    if (!MANAGED.test(row.key)) continue;
    const object = await env.FILES.head(row.key);
    if (object?.version === row.version) verified.push(...candidate(object));
  }
  let count = 0,
    bytes = 0;
  if (verified.length) {
    const { results: due } = await db
      .prepare(`${UNTRACKED}
      AND EXISTS (SELECT 1 FROM sync_orphans o WHERE o.r2_key=candidate.key AND o.version=candidate.version AND first_seen<=?)
      AND EXISTS (SELECT 1 FROM sync_cleanup WHERE mode='delete')`)
      .bind(JSON.stringify(verified), cutoff)
      .all<{ key: string; bytes: number }>();
    if (due.length) await env.FILES.delete(due.map((row) => row.key));
    count = due.length;
    bytes = due.reduce((sum, row) => sum + row.bytes, 0);
  }
  if (results.length)
    await db
      .prepare(`DELETE FROM sync_orphans WHERE first_seen<=? AND (r2_key,version) IN
    (SELECT json_extract(value,'$.key'),json_extract(value,'$.version') FROM json_each(?))`)
      .bind(cutoff, JSON.stringify(results))
      .run();
  return { count, bytes };
}

export async function cleanFiles(env: Bindings, now: number) {
  if (env.MIGRATION_MODE === "closed") return;
  const policy = await env.DATABASE.prepare(
    "SELECT * FROM sync_cleanup WHERE singleton=1",
  ).first<Policy>();
  if (!policy || policy.mode === "off") return;
  const apply = policy.mode === "delete";
  const abandoned = now - policy.abandoned_days * DAY;
  const deleted = await retire(env, apply, "file_storage", now - policy.deleted_days * DAY);
  const uploads = await retire(env, apply, "sync_uploads", abandoned);
  const scan = await sweep(env, policy, now);
  const orphans = apply ? await expireOrphans(env, abandoned) : undefined;
  return { mode: policy.mode, deleted, uploads, scan, orphans };
}

export async function scheduled(event: ScheduledController, env: Bindings) {
  const result = await cleanFiles(env, Math.min(event.scheduledTime, Date.now()));
  if (result) console.log("sync file cleanup", JSON.stringify(result));
}
