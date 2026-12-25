-- One snapshot for the inventory and the corrections. Only opening
-- balances change. Daily activity is never inferred from current data.
INSERT OR REPLACE INTO sync_usage_daily
  (user_id, namespace, day, live_rows, record_bytes, tombstones, live_files, file_bytes, retained_bytes, tombstone_bytes, retained_files)
SELECT * FROM sync_usage_drift;
