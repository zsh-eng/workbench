import type { EPUBReaderSyncV2DB } from "@/lib/sync-v2/db";

// One setting per source mark. The hash covers the EPUB, volume boundaries
// and source revision. No account IDs, source IDs or excerpts travel with it.
export interface HighlightMatch {
  id: string;
  position: string;
}

export type Positions = Record<string, string>;
const prefix = "match-v1:";
export async function readMatches(db: EPUBReaderSyncV2DB) {
  const byRevision = new Map<string, Positions>();
  for (const row of await db.readingSettings.toArray()) {
    if (row.isDeleted || !("position" in row) || typeof row.position !== "string") continue;
    const match = /^match-v1:([a-f0-9]{32}):([ml]?\d+)$/.exec(row.id);
    if (!match) continue;
    const revision = match[1]!;
    const positions = byRevision.get(revision) ?? {};
    positions[match[2]!] = row.position;
    byRevision.set(revision, positions);
  }
  return byRevision;
}

export async function writeMatches(
  db: EPUBReaderSyncV2DB,
  historyId: string,
  revision: string,
  positions: Positions,
) {
  await db.transaction("rw", [db.journalImports, db.readingSettings], async (tx) => {
    const current = await tx.journalImports.get("revision");
    if (current?.id !== "revision" || current.invalid || current.fileId !== historyId)
      throw Error("Imported history changed");
    for (const [index, position] of Object.entries(positions)) {
      const id = prefix + revision + ":" + index;
      // An explicit empty position wins over any old device-only choice.
      await tx.readingSettings.put({ id, position, isDeleted: false });
    }
  });
}

// An explicit edit or removal always wins over an old choice copied from
// another device, even if the copy arrived later while the device was offline.
export function confirmedPosition(positions: Positions, index: string) {
  return positions[index] ?? positions["l" + index.slice(1)];
}

export function positionUpdate(
  index: string,
  position: string,
  legacyIndex?: number,
  hint?: string,
  copy = false,
): Positions {
  const changes: Positions = { [copy ? "l" + index.slice(1) : index]: position };
  // A new peer might already have auto-placed this mark. Recreate its
  // original options before projecting the stable mark key. Numeric keys
  // are scan hints only, never a choice or a fallback for a cleared row.
  if (legacyIndex !== undefined && hint) changes[legacyIndex] = hint;
  return changes;
}
