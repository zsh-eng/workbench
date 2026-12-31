// bun --no-env-file apps/damai/scripts/journal-audit.ts --snapshot /private/copy.sqlite
// Use a standalone, closed SQLite backup. No journal store, token, bot or media access.
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { planLegacy, type LegacyAsset, type LegacyRow } from "./journal-legacy";

function snapshot(path: string) {
  if (!isAbsolute(path) || !path.endsWith(".sqlite")) throw Error();
  const standalone = () => {
    for (const suffix of ["-wal", "-shm", "-journal"])
      if (lstatSync(path + suffix, { throwIfNoEntry: false })) throw Error();
  };
  standalone();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.uid !== process.getuid?.() ||
      stat.size > 256 * 1024 * 1024
    )
      throw Error();
    // Deserialize in memory so SQLite cannot create or update source sidecars.
    const bytes = readFileSync(fd);
    standalone();
    if (
      bytes.length !== stat.size ||
      fstatSync(fd).mtimeMs !== stat.mtimeMs ||
      bytes.subarray(0, 16).toString() !== "SQLite format 3\0"
    )
      throw Error();
    return Database.deserialize(bytes, { readonly: true, strict: true });
  } finally {
    closeSync(fd);
  }
}

export function auditSnapshot(path: string) {
  const db = snapshot(path);
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON;");
    const tables = db
      .query(`SELECT name FROM pragma_table_list
      WHERE schema='main' AND type='table' AND name IN ('captures','task_events','media_assets')`)
      .all();
    if (tables.length !== 3) throw Error();
    const journal = "c.capture_environment='production' AND c.capture_channel='journal'";
    // The export projection filters old messages and keeps only the latest
    // edit. Read original captures plus *all* revision markers instead.
    const rows = db
      .query<LegacyRow, []>(`
      SELECT c.id, c.telegram_chat_id AS chat, c.telegram_message_id AS message,
        c.telegram_update_id AS seq, c.received_at AS received, c.raw_update_json AS raw,
        c.processing_state='ignored' AS ignored, t.source_capture_id IS NOT NULL AS revision
      FROM captures c LEFT JOIN (
        SELECT DISTINCT source_capture_id FROM task_events WHERE event_type='journal_revision'
      ) t ON c.id=t.source_capture_id WHERE ${journal}`)
      .iterate();
    const assets = db
      .query<LegacyAsset, []>(`
      SELECT a.source_capture_id AS capture, a.telegram_file_unique_id AS file,
        a.transcript_text AS transcript, a.duration_seconds AS duration,
        (a.state IN ('downloaded','exported') AND
          (length(coalesce(a.local_path,''))>0 OR length(coalesce(a.vault_path,''))>0)) AS recorded
      FROM media_assets a JOIN captures c ON c.id=a.source_capture_id
      WHERE ${journal} AND a.telegram_file_unique_id IS NOT NULL`)
      .iterate();
    // The CLI never accepts, stores or emits a key. Counts don't depend on it.
    return planLegacy(rows, assets, randomBytes(32)).report;
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const [flag, path, ...extra] = Bun.argv.slice(2);
  if (flag !== "--snapshot" || !path || extra.length) {
    console.error("Usage: journal-audit.ts --snapshot /absolute/private/copy.sqlite");
    process.exitCode = 1;
  } else {
    try {
      console.log(JSON.stringify(auditSnapshot(path), null, 2));
    } catch {
      // Never echo raw SQL errors, paths, row values or arguments.
      console.error(
        "Could not audit the snapshot. Supply a closed standalone capture backup (0600, up to 256 MiB).",
      );
      process.exitCode = 1;
    }
  }
}
