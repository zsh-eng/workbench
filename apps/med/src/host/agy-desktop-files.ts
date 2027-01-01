import { readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { database } from "./vault/database";

export async function desktopIndex(home: string) {
  const path = join(home, ".gemini", "antigravity", "conversation_summaries.db");
  // A closed WAL database without sidecars fails read-only in Bun. Open
  // the settled file without creating sidecars. For live indexes read the WAL.
  const wal = await stat(path + "-wal").catch(() => undefined);
  return (
    wal
      ? database(path, true)
      : database(pathToFileURL(path).href + "?mode=ro&immutable=1", "immutable")
  ).catch(() => undefined);
}

const id = z.uuid();
export const desktopBrain = (home: string) =>
  realpath(join(home, ".gemini", "antigravity", "brain"));

/** Usage includes every local conversation, even children that Resume hides.
 * Do not walk the tree from each parent: that would bill a child twice. */
export async function desktopFolders(home: string) {
  const root = await desktopBrain(home);
  return (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && id.safeParse(entry.name).success)
    .map((entry) => join(root, entry.name));
}

/** These are two representations of the same steps. Use exactly one. */
export async function desktopUsageLog(folder: string) {
  for (const name of ["transcript.jsonl", "transcript_full.jsonl"]) {
    const path = join(folder, ".system_generated", "logs", name);
    try {
      if ((await realpath(path)) === path) return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  return undefined;
}

/** Only the thread inspector needs lineage. UNION bounds traversal even
 * if the index contains a cycle or the same child more than once. */
export async function desktopFamily(home: string, uuid: string) {
  if (!id.safeParse(uuid).success) return [];
  const root = await desktopBrain(home);
  const folders = [join(root, uuid)];
  const db = await desktopIndex(home);
  if (!db) return folders;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=30;");
    const rows = db
      .prepare(`WITH RECURSIVE family(id) AS (
      VALUES (?) UNION SELECT c.conversation_id FROM conversation_summaries c
      JOIN family f ON c.parent_conversation_id = f.id
    ) SELECT id FROM family WHERE id <> ?`)
      .all(uuid, uuid);
    for (const row of rows) {
      const child = id.safeParse((row as { id: unknown }).id);
      if (child.success) folders.push(join(root, child.data));
    }
  } catch {
    // The local transcript still works with older or busy indexes.
  } finally {
    db.close();
  }
  return folders;
}
