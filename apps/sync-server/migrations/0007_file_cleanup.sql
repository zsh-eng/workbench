-- Apply before the new upload writer. Keep deletion off until all writers
-- use generation keys and recheck their target at commit time.
CREATE TABLE sync_cleanup (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  mode TEXT NOT NULL DEFAULT 'audit' CHECK(mode IN ('off','audit','delete')),
  deleted_days INTEGER NOT NULL DEFAULT 30 CHECK(deleted_days>=1),
  abandoned_days INTEGER NOT NULL DEFAULT 7 CHECK(abandoned_days>=1),
  cursor TEXT
);
INSERT INTO sync_cleanup(singleton) VALUES(1);

ALTER TABLE file_storage ADD COLUMN purging INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_uploads ADD COLUMN purging INTEGER NOT NULL DEFAULT 0;
-- NULL denotes a reservation from before generation keys.
ALTER TABLE sync_uploads ADD COLUMN r2_key TEXT;
CREATE INDEX sync_deleted_age ON file_storage(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX sync_upload_age ON sync_uploads(created_at);
CREATE UNIQUE INDEX sync_file_object ON file_storage(r2_key);
CREATE UNIQUE INDEX sync_pending_object ON sync_uploads(r2_key);

-- Only the catalogue or the reservation can authorize a commit. They
-- remain charged while R2 deletion is in progress or being retried.
CREATE VIEW sync_file_targets AS
SELECT user_id,namespace,id,file_size AS bytes,r2_key,purging FROM file_storage
UNION ALL
SELECT user_id,namespace,id,bytes,r2_key,purging FROM sync_uploads;

CREATE TRIGGER sync_reclaim_file AFTER DELETE ON file_storage
WHEN OLD.purging=1 AND OLD.deleted_at IS NOT NULL
BEGIN
  INSERT INTO sync_usage_daily(user_id,namespace,day,retained_files,retained_bytes)
  VALUES(OLD.user_id,OLD.namespace,date('now'),-1,-OLD.file_size)
  ON CONFLICT(user_id,namespace,day) DO UPDATE SET
    retained_files=retained_files-1,retained_bytes=retained_bytes-OLD.file_size;
END;

-- Age an orphan from the first unreferenced observation of this version.
-- Old uploads can lose their catalogue reference during a restore.
CREATE TABLE sync_orphans (
  r2_key TEXT PRIMARY KEY, version TEXT NOT NULL, first_seen INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX sync_orphan_age ON sync_orphans(first_seen);
CREATE TRIGGER sync_relink_file AFTER INSERT ON file_storage
BEGIN
  DELETE FROM sync_orphans WHERE r2_key=NEW.r2_key;
END;
