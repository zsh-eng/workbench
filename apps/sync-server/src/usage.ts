import type { Context } from "hono";
import { syncRecordBytes, type SyncPushChange } from "@zsh-eng/local-sync";
import { SYNC_NEWER_SQL } from "@zsh-eng/local-sync/hono";
import type { AppEnv } from "./env";
import { uploadTarget } from "./quota";

// Join only the requested keys. Each occurs once in a validated push.
// A losing conflict contributes nothing, even on a retry after a lost reply.
export function recordUsage(
  c: Context<AppEnv>,
  changes: readonly SyncPushChange[],
  deviceId: string,
) {
  const candidates = changes.map((change) => [
    change.key,
    change.hlc.wallTimeMs,
    change.hlc.counter,
    Number(change.isDeleted),
    syncRecordBytes(change),
  ]);
  return c.env.DATABASE.prepare(`
    WITH excluded AS (
      SELECT json_extract(value,'$[0]') AS key, json_extract(value,'$[1]') AS hlc_wall_time_ms,
        json_extract(value,'$[2]') AS hlc_counter, ? AS device_id,
        json_extract(value,'$[3]') AS deleted, json_extract(value,'$[4]') AS bytes
      FROM json_each(?)
    ), winners AS (
      SELECT excluded.deleted, excluded.bytes, sync_records.is_deleted AS old_deleted,
        length(CAST(sync_records.key AS BLOB)) + length(CAST(sync_records.value AS BLOB)) AS old_bytes
      FROM excluded LEFT JOIN sync_records INDEXED BY sync_records_scope_key_unique
        ON sync_records.user_id=? AND sync_records.namespace=? AND sync_records.key=excluded.key
      WHERE sync_records.server_seq IS NULL OR ${SYNC_NEWER_SQL}
    )
    INSERT INTO sync_usage_daily
      (user_id, namespace, day, live_rows, record_bytes, tombstones, tombstone_bytes, rows_written, bytes_written)
    SELECT ?, ?, date('now'),
      sum(deleted=0) - count(*) FILTER (WHERE old_deleted=0),
      sum(iif(deleted=0, bytes, 0) - iif(old_deleted=0, old_bytes, 0)),
      sum(deleted) - count(*) FILTER (WHERE old_deleted=1),
      sum(iif(deleted=1, bytes, 0) - iif(old_deleted=1, old_bytes, 0)),
      count(*), sum(bytes)
    FROM winners HAVING count(*) > 0
    ON CONFLICT(user_id,namespace,day) DO UPDATE SET
      live_rows=live_rows+excluded.live_rows, record_bytes=record_bytes+excluded.record_bytes,
      tombstone_bytes=tombstone_bytes+excluded.tombstone_bytes,
      tombstones=tombstones+excluded.tombstones, rows_written=rows_written+excluded.rows_written,
      bytes_written=bytes_written+excluded.bytes_written
  `).bind(
    deviceId,
    JSON.stringify(candidates),
    c.get("user").id,
    c.get("namespace"),
    c.get("user").id,
    c.get("namespace"),
  );
}

// The next statement in the transaction changes the catalogue. A null
// upload is a deletion. Keep retained R2 bytes separate from live storage.
export function fileUsage(
  c: Context<AppEnv>,
  id: string,
  upload: { size: number; key: string; historyType?: string } | null,
) {
  const scope = [c.get("user").id, c.get("namespace"), id];
  return c.env.DATABASE.prepare(`
    WITH incoming(user_id,namespace,id,size) AS (VALUES(?,?,?,?)),
    delta AS (
      SELECT incoming.*, iif(deleted_at IS NULL, file_size, NULL) AS live,
        iif(deleted_at IS NULL, NULL, file_size) AS retained
      FROM incoming LEFT JOIN file_storage USING(user_id,namespace,id)
    )
    INSERT INTO sync_usage_daily
      (user_id,namespace,day,live_files,file_bytes,retained_bytes,retained_files,uploads,uploaded_bytes,file_deletes)
    SELECT user_id,namespace,date('now'),(size IS NOT NULL)-(live IS NOT NULL),
      coalesce(size,0)-coalesce(live,0), iif(size IS NULL,live,-coalesce(retained,0)),
      (size IS NULL)-(retained IS NOT NULL), size IS NOT NULL, coalesce(size,0), size IS NULL
    FROM delta WHERE ${upload ? `EXISTS (${uploadTarget(!!upload.historyType)})` : "live IS NOT NULL"}
    ON CONFLICT(user_id,namespace,day) DO UPDATE SET
      live_files=live_files+excluded.live_files, file_bytes=file_bytes+excluded.file_bytes,
      retained_files=retained_files+excluded.retained_files,
      retained_bytes=retained_bytes+excluded.retained_bytes, uploads=uploads+excluded.uploads,
      uploaded_bytes=uploaded_bytes+excluded.uploaded_bytes, file_deletes=file_deletes+excluded.file_deletes
  `).bind(
    ...scope,
    upload?.size ?? null,
    ...(upload ? [...scope, upload.key] : []),
    ...(upload?.historyType ? [upload.historyType, upload.historyType] : []),
  );
}

type Storage = {
  liveRows: number;
  recordBytes: number;
  tombstones: number;
  liveFiles: number;
  fileBytes: number;
  retainedBytes: number;
};
type Activity = {
  day: string;
  rowsWritten: number;
  bytesWritten: number;
  uploads: number;
  uploadedBytes: number;
  fileDeletes: number;
};

function emptyStorage(): Storage {
  return {
    liveRows: 0,
    recordBytes: 0,
    tombstones: 0,
    liveFiles: 0,
    fileBytes: 0,
    retainedBytes: 0,
  };
}

function addStorage(total: Storage, delta: Storage) {
  total.liveRows += delta.liveRows;
  total.recordBytes += delta.recordBytes;
  total.tombstones += delta.tombstones;
  total.liveFiles += delta.liveFiles;
  total.fileBytes += delta.fileBytes;
  total.retainedBytes += delta.retainedBytes;
}

export async function accountUsage(c: Context<AppEnv>) {
  const raw = c.req.query("days") ?? "30";
  if (!/^[1-9]\d?$/.test(raw) || Number(raw) > 90)
    return c.json({ error: "Expected 1 to 90 days" }, 400);
  const days = Number(raw);
  // One snapshot. Fold older balances together in SQL and never read payloads.
  const { results } = await c.env.DATABASE.prepare(`
    SELECT namespace, CASE WHEN day >= date('now', ?) THEN day ELSE '' END AS bucket,
      sum(live_rows) AS liveRows, sum(record_bytes) AS recordBytes, sum(tombstones) AS tombstones,
      sum(live_files) AS liveFiles, sum(file_bytes) AS fileBytes, sum(retained_bytes) AS retainedBytes,
      sum(rows_written) AS rowsWritten, sum(bytes_written) AS bytesWritten,
      sum(uploads) AS uploads, sum(uploaded_bytes) AS uploadedBytes, sum(file_deletes) AS fileDeletes
    FROM sync_usage_daily WHERE user_id=?
    GROUP BY namespace, bucket ORDER BY namespace, bucket
  `)
    .bind(`${1 - days} days`, c.get("user").id)
    .all<Storage & Omit<Activity, "day"> & { namespace: string; bucket: string }>();
  const storage = emptyStorage();
  const namespaces = new Map<string, { namespace: string; storage: Storage; daily: Activity[] }>();
  for (const row of results) {
    const { namespace, bucket, rowsWritten, bytesWritten, uploads, uploadedBytes, fileDeletes } =
      row;
    const entry = namespaces.get(namespace) ?? { namespace, storage: emptyStorage(), daily: [] };
    addStorage(storage, row);
    addStorage(entry.storage, row);
    if (bucket)
      entry.daily.push({
        day: bucket,
        rowsWritten,
        bytesWritten,
        uploads,
        uploadedBytes,
        fileDeletes,
      });
    namespaces.set(namespace, entry);
  }
  return c.json({ measuredAt: Date.now(), days, storage, namespaces: [...namespaces.values()] });
}
