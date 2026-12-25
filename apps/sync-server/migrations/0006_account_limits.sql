-- Activate explicitly after the new Worker serves all traffic and drift is zero.
CREATE TABLE sync_policy (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  owner_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  max_rows INTEGER NOT NULL CHECK(max_rows>=0),
  max_d1_bytes INTEGER NOT NULL CHECK(max_d1_bytes>=0),
  max_r2_bytes INTEGER NOT NULL CHECK(max_r2_bytes>=0)
);
INSERT INTO sync_policy(singleton,max_rows,max_d1_bytes,max_r2_bytes)
VALUES(1,50000,67108864,268435456);

-- Deleting a record leaves a winner. Deleting a file keeps its object.
-- Account for both even when the live library is empty.
ALTER TABLE sync_usage_daily ADD COLUMN tombstone_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_usage_daily ADD COLUMN retained_files INTEGER NOT NULL DEFAULT 0;
DROP VIEW sync_usage_drift;
DROP VIEW sync_usage_baseline;
CREATE VIEW sync_usage_baseline AS
SELECT user_id, namespace, '' AS day,
  sum(live_rows) AS live_rows, sum(record_bytes) AS record_bytes,
  sum(tombstones) AS tombstones, sum(live_files) AS live_files,
  sum(file_bytes) AS file_bytes, sum(retained_bytes) AS retained_bytes,
  sum(tombstone_bytes) AS tombstone_bytes, sum(retained_files) AS retained_files
FROM (
  SELECT user_id, namespace, sum(is_deleted=0) AS live_rows,
    sum(CASE WHEN is_deleted=0 THEN length(CAST(key AS BLOB)) + length(CAST(value AS BLOB)) ELSE 0 END) AS record_bytes,
    sum(is_deleted<>0) AS tombstones, 0 AS live_files, 0 AS file_bytes, 0 AS retained_bytes,
    sum(CASE WHEN is_deleted<>0 THEN length(CAST(key AS BLOB)) + length(CAST(value AS BLOB)) ELSE 0 END) AS tombstone_bytes,
    0 AS retained_files
  FROM sync_records GROUP BY user_id, namespace
  UNION ALL
  SELECT user_id, namespace, 0, 0, 0, sum(deleted_at IS NULL),
    sum(CASE WHEN deleted_at IS NULL THEN file_size ELSE 0 END),
    sum(CASE WHEN deleted_at IS NOT NULL THEN file_size ELSE 0 END), 0, sum(deleted_at IS NOT NULL)
  FROM file_storage GROUP BY user_id, namespace
  UNION ALL
  SELECT user_id, namespace, -live_rows, -record_bytes, -tombstones,
    -live_files, -file_bytes, -retained_bytes, -tombstone_bytes, -retained_files
  FROM sync_usage_daily WHERE day <> ''
  UNION ALL
  SELECT user_id, namespace, 0, 0, 0, 0, 0, 0, 0, 0 FROM sync_usage_daily WHERE day = ''
) GROUP BY user_id, namespace;

INSERT OR REPLACE INTO sync_usage_daily
  (user_id, namespace, day, live_rows, record_bytes, tombstones, live_files, file_bytes, retained_bytes, tombstone_bytes, retained_files)
SELECT * FROM sync_usage_baseline;

-- Report only balances that need correction. New scopes with no opening
-- balance have an implicit zero. Never call this view from a request.
CREATE VIEW sync_usage_drift AS
SELECT b.* FROM sync_usage_baseline b
LEFT JOIN sync_usage_daily d USING (user_id, namespace, day)
WHERE (b.live_rows,b.record_bytes,b.tombstones,b.live_files,b.file_bytes,b.retained_bytes,b.tombstone_bytes,b.retained_files)
   <> (coalesce(d.live_rows,0),coalesce(d.record_bytes,0),coalesce(d.tombstones,0),
       coalesce(d.live_files,0),coalesce(d.file_bytes,0),coalesce(d.retained_bytes,0),
       coalesce(d.tombstone_bytes,0),coalesce(d.retained_files,0));

-- One durable claim per object until the catalogue transaction succeeds.
-- An interrupted PUT can retry the same ID without taking a second slot.
CREATE TABLE sync_uploads (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  namespace TEXT NOT NULL, id TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>=0), created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,namespace,id)
) WITHOUT ROWID;

-- A retry can reach an older Worker during rollout. Whichever writer
-- creates the catalogue row also finishes the claim in that transaction.
CREATE TRIGGER sync_finish_upload AFTER INSERT ON file_storage
BEGIN
  DELETE FROM sync_uploads WHERE user_id=NEW.user_id AND namespace=NEW.namespace
    AND id=NEW.id AND bytes=NEW.file_size;
END;

-- Always constrain by user_id. All sums use the left prefix of a primary key.
CREATE VIEW sync_capacity AS
SELECT u.id AS user_id, p.max_rows, p.max_d1_bytes, p.max_r2_bytes,
  coalesce((SELECT sum(live_rows+tombstones+live_files+retained_files)
            FROM sync_usage_daily WHERE user_id=u.id),0)
    + (SELECT count(*) FROM sync_uploads WHERE user_id=u.id) AS stored_rows,
  coalesce((SELECT sum(record_bytes+tombstone_bytes)
            FROM sync_usage_daily WHERE user_id=u.id),0) AS d1_bytes,
  coalesce((SELECT sum(file_bytes+retained_bytes)
            FROM sync_usage_daily WHERE user_id=u.id),0)
    + coalesce((SELECT sum(bytes) FROM sync_uploads WHERE user_id=u.id),0) AS r2_bytes
FROM user u JOIN sync_policy p ON p.singleton=1
WHERE p.enabled=1 AND u.id IS NOT p.owner_id;

-- BEFORE INSERT sees the incoming delta even on the DO UPDATE arm of an
-- upsert. Abort the D1 transaction before any winner or usage row commits.
CREATE TRIGGER sync_check_push BEFORE INSERT ON sync_usage_daily
WHEN NEW.day<>'' AND NEW.rows_written>0
BEGIN
  SELECT CASE
    WHEN NEW.live_rows+NEW.tombstones>0 AND stored_rows+NEW.live_rows+NEW.tombstones>max_rows
      THEN RAISE(ABORT,'sync_quota_rows')
    WHEN NEW.record_bytes+NEW.tombstone_bytes>0 AND d1_bytes+NEW.record_bytes+NEW.tombstone_bytes>max_d1_bytes
      THEN RAISE(ABORT,'sync_quota_d1_bytes')
  END FROM sync_capacity WHERE user_id=NEW.user_id;
END;

CREATE TRIGGER sync_check_upload BEFORE INSERT ON sync_uploads
BEGIN
  SELECT CASE
    WHEN stored_rows>=max_rows THEN RAISE(ABORT,'sync_quota_rows')
    WHEN NEW.bytes>0 AND r2_bytes+NEW.bytes>max_r2_bytes THEN RAISE(ABORT,'sync_quota_r2_bytes')
  END FROM sync_capacity WHERE user_id=NEW.user_id;
END;

-- Device IDs are client-controlled bookkeeping. Ignore new IDs beyond
-- the cap without blocking restore, or updating an existing device.
CREATE TRIGGER sync_bound_devices BEFORE INSERT ON client_devices
WHEN EXISTS (SELECT 1 FROM sync_policy WHERE enabled=1 AND owner_id IS NOT NEW.user_id)
  AND NOT EXISTS (SELECT 1 FROM client_devices WHERE user_id=NEW.user_id AND namespace=NEW.namespace AND client_id=NEW.client_id)
  AND (SELECT count(*) FROM client_devices WHERE user_id=NEW.user_id)>=128
BEGIN
  SELECT RAISE(IGNORE);
END;
