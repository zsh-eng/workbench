import { reader } from "@zsh-eng/local-sync/workbench";
import { assertBookSyncValue, normalizeBookFileReferences } from "@/lib/book-file-references";
import { decodeSyncValue, syncTablePrefix } from "@zsh-eng/local-sync";
import type { SyncTableMap } from "@zsh-eng/local-sync";

/**
 * Reader owns the table set and its domain-specific wire conversions. The
 * writer rejects a value that one record cannot hold with a typed
 * SyncValueTooLargeError; `syncedBookRow` keeps Book rows within it.
 */
export const READER_SYNC_TABLES = {
  books: {
    schemaVersion: reader.schemas.books,
    encode(row) {
      assertBookSyncValue(row);
      return JSON.stringify(row);
    },
    decode(value) {
      return normalizeBookFileReferences(decodeSyncValue(value));
    },
  },
  readingCheckpoints: { schemaVersion: reader.schemas.readingCheckpoints },
  readingSessions: { schemaVersion: reader.schemas.readingSessions },
  highlights: { schemaVersion: reader.schemas.highlights },
  readingSettings: { schemaVersion: reader.schemas.readingSettings },
  readingState: { schemaVersion: reader.schemas.readingState },
  notes: { schemaVersion: reader.schemas.notes },
} satisfies SyncTableMap;

export const SYNC_V2_SYNCED_TABLES = Object.keys(
  READER_SYNC_TABLES,
) as (keyof typeof READER_SYNC_TABLES)[];

/**
 * What the Library's first screen reads (`useBooksWithStatuses`). A new
 * device pulls these first, then everything (local-sync PRIORITY_RESTORE.md).
 */
export const READER_RESTORE_PRIORITY = (
  ["books", "readingState", "readingCheckpoints"] satisfies Array<keyof typeof READER_SYNC_TABLES>
).map(syncTablePrefix);
