-- One row per active UTC day and namespace. The empty day is the opening
-- balance. Storage columns are signed deltas. Activity never goes backwards.
CREATE TABLE sync_usage_daily (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  namespace TEXT NOT NULL,
  day TEXT NOT NULL,
  live_rows INTEGER NOT NULL DEFAULT 0,
  record_bytes INTEGER NOT NULL DEFAULT 0,
  tombstones INTEGER NOT NULL DEFAULT 0,
  live_files INTEGER NOT NULL DEFAULT 0,
  file_bytes INTEGER NOT NULL DEFAULT 0,
  retained_bytes INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  bytes_written INTEGER NOT NULL DEFAULT 0,
  uploads INTEGER NOT NULL DEFAULT 0,
  uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  file_deletes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, namespace, day)
) WITHOUT ROWID;

-- Offline only. Subtract the measured deltas from today's inventory, so
-- re-seeding after an import or a rolling deployment preserves history.
CREATE VIEW sync_usage_baseline AS
SELECT user_id, namespace, '' AS day,
  sum(live_rows) AS live_rows, sum(record_bytes) AS record_bytes,
  sum(tombstones) AS tombstones, sum(live_files) AS live_files,
  sum(file_bytes) AS file_bytes, sum(retained_bytes) AS retained_bytes
FROM (
  SELECT user_id, namespace, sum(is_deleted=0) AS live_rows,
    sum(CASE WHEN is_deleted=0 THEN length(CAST(key AS BLOB)) + length(CAST(value AS BLOB)) ELSE 0 END) AS record_bytes,
    sum(is_deleted<>0) AS tombstones, 0 AS live_files, 0 AS file_bytes, 0 AS retained_bytes
  FROM sync_records GROUP BY user_id, namespace
  UNION ALL
  SELECT user_id, namespace, 0, 0, 0, sum(deleted_at IS NULL),
    sum(CASE WHEN deleted_at IS NULL THEN file_size ELSE 0 END),
    sum(CASE WHEN deleted_at IS NOT NULL THEN file_size ELSE 0 END)
  FROM file_storage GROUP BY user_id, namespace
  UNION ALL
  SELECT user_id, namespace, -live_rows, -record_bytes, -tombstones,
    -live_files, -file_bytes, -retained_bytes
  FROM sync_usage_daily WHERE day <> ''
  UNION ALL
  SELECT user_id, namespace, 0, 0, 0, 0, 0, 0 FROM sync_usage_daily WHERE day = ''
) GROUP BY user_id, namespace;

INSERT INTO sync_usage_daily
  (user_id, namespace, day, live_rows, record_bytes, tombstones, live_files, file_bytes, retained_bytes)
SELECT * FROM sync_usage_baseline;

-- Report only balances that need correction. New scopes with no opening
-- balance have an implicit zero. Never call this view from a request.
CREATE VIEW sync_usage_drift AS
SELECT b.* FROM sync_usage_baseline b
LEFT JOIN sync_usage_daily d USING (user_id, namespace, day)
WHERE (b.live_rows,b.record_bytes,b.tombstones,b.live_files,b.file_bytes,b.retained_bytes)
   <> (coalesce(d.live_rows,0),coalesce(d.record_bytes,0),coalesce(d.tombstones,0),
       coalesce(d.live_files,0),coalesce(d.file_bytes,0),coalesce(d.retained_bytes,0));
