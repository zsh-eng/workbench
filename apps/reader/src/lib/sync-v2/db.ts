import { SHARED_STORAGE_SUFFIX, syncProfile } from "../shared-api";
import { getLabRuntime, getRuntimeStorage } from "@/features/sync-lab/runtime";
import type { SyncClientStateStorage } from "@/lib/sync-v2/client-state";
import type { ImportedHistory } from "@/data/journal";
import type { Book } from "@/data/books";
import type {
  BookChapterSourceCache,
  BookFile,
  BookMaterialization,
  BookStructureRow,
  BookTextCache,
} from "@/data/book-content";
import type { ReadingCheckpoint } from "@/data/reading-checkpoints";
import type { ReadingSession } from "@/data/reading-sessions";
import type { HighlightMatch } from "@/data/highlight-matches";
import type { ReadingSettings } from "@/data/reading-settings";
import { normalizeBookFileReferences } from "@/lib/book-file-references";
import { fileIdFromContentHash } from "@/lib/files/file-id";
import type { FileId, FileUploadOperation, LocalFile } from "@/lib/files/types";
import { getOrCreateDeviceId } from "@/lib/device";
import {
  getOrCreateSyncClientState,
  nextSyncHlcBatch,
  readerSyncStateStore,
} from "@/lib/sync-v2/client-state";
import {
  createIndexedScopeGuard,
  IndexedRecords,
  deleteDatabase,
  result,
} from "@zsh-eng/local-sync/indexed";
import { READER_SYNC_TABLES } from "./tables";
export { SYNC_V2_SYNCED_TABLES } from "./tables";
import type { SyncJournalEntry } from "@zsh-eng/local-sync";
import type { Highlight } from "@/types/highlight";
import type { NoteDraft, Note } from "@/types/note";
import type { ReadingState } from "@/types/reading-state";

export const SYNC_V2_DATABASE_NAME = "epub-reader-db-v2" + SHARED_STORAGE_SUFFIX;
/** The schema version this code opens. Sync Lab checks a source library against it. */
export const SYNC_V2_DATABASE_VERSION = 10;
const LEGACY_DATABASE_NAME = "epub-reader-db";

export interface SyncV2DeletionState {
  isDeleted: boolean;
}

export type SyncV2DomainRow<Row> = Row & SyncV2DeletionState;
export type SyncV2Book = SyncV2DomainRow<Book>;
export type SyncV2ReadingCheckpoint = SyncV2DomainRow<ReadingCheckpoint>;
export type SyncV2ReadingSession = SyncV2DomainRow<ReadingSession>;
export type SyncV2Highlight = SyncV2DomainRow<Highlight>;
export type SyncV2ReadingSettings = SyncV2DomainRow<ReadingSettings | HighlightMatch>;
export type SyncV2ReadingState = SyncV2DomainRow<ReadingState>;
export type SyncV2Note = SyncV2DomainRow<Note>;

/**
 * Domain indexes only. Sync ordering and delivery state live in the outbox.
 */
const SYNC_V2_STORES_WITHOUT_BOOKS = {
  readingCheckpoints: "id, bookId, deviceId, lastRead, [bookId+deviceId], [bookId+lastRead]",
  readingSessions:
    "id, bookId, deviceId, readerInstanceId, startedAt, lastActiveAt, endedAt, [bookId+startedAt], [deviceId+lastActiveAt]",
  highlights: "id, bookId, spineItemId, createdAt, [bookId+spineItemId], [bookId+createdAt]",
  readingSettings: "id",
  readingState: "id, bookId, timestamp, [bookId+timestamp]",
  notes: "id, annotationId, bookId, createdAt, [annotationId+createdAt], [bookId+spineItemId]",
  bookFiles: "id, bookId, path, [bookId+path]",
  bookTextCache: "bookId",
  bookChapterSourceCache: "bookId, updatedAt",
  _sync_outbox: "key",
} as const;

const SYNC_V2_LEGACY_SHARED_STORES = {
  books: "id, dateAdded, &fileHash",
  ...SYNC_V2_STORES_WITHOUT_BOOKS,
} as const;

const SYNC_V2_CURRENT_SHARED_STORES = {
  books: "id, dateAdded, &sourceFileId",
  ...SYNC_V2_STORES_WITHOUT_BOOKS,
} as const;

/** The schema of version 7, the last before the sync journal. */
export const SYNC_V2_VERSION_7_STORES = {
  ...SYNC_V2_CURRENT_SHARED_STORES,
  notes: "id, bookId, highlightId, createdAt",
  noteDrafts: "id, bookId",
  files: "id, remotePresent, storedAt",
  fileUploadOperations: "id, createdAt",
  bookMaterializations: "bookId, sourceFileId, recipeVersion",
  bookStructures: "bookId",
} as const;

export const SYNC_V2_STORES = {
  ...SYNC_V2_VERSION_7_STORES,
  // What each sync pass moved, on this device only: never synced.
  _sync_journal: "id",
  _sync_metadata: "key",
  journalImports: "id",
} as const;

export const SYNC_V2_VERSION_4_STORES = {
  ...SYNC_V2_CURRENT_SHARED_STORES,
  files: "id, remotePresent, storedAt",
  fileUploadOperations: "id, createdAt",
} as const;

export const SYNC_V2_VERSION_3_STORES = {
  ...SYNC_V2_LEGACY_SHARED_STORES,
  files: "id, remotePresent, storedAt",
  fileUploadOperations: "id, createdAt",
} as const;

export const SYNC_V2_VERSION_2_STORES = {
  ...SYNC_V2_LEGACY_SHARED_STORES,
  files: "id, contentHash, fileType, [fileType+contentHash]",
  transferQueue:
    "id, status, priority, createdAt, [status+priority], [contentHash+fileType+direction]",
} as const;

interface LegacyStoredFile {
  id: string;
  contentHash: string;
  fileType: "epub" | "cover";
  blob: Blob;
  mediaType: string;
  size: number;
  storedAt: number;
}

interface LegacyTransferTask {
  id: string;
  direction: "upload" | "download";
  contentHash: string;
  fileType: "epub" | "cover";
  status: "pending" | "processing" | "completed" | "failed";
  priority: number;
  createdAt: number;
  retryCount: number;
  maxRetries: number;
  lastAttempt?: number;
  error?: string;
}

export const SYNC_V2_VERSION_1_STORES = {
  ...SYNC_V2_VERSION_2_STORES,
  readingProgress: "id, bookId, lastRead, [bookId+lastRead]",
} as const;

function fileIdFromLegacyHash(contentHash: string): FileId {
  return fileIdFromContentHash(contentHash);
}

/** Convert type-specific v2 rows into opaque files and upload operations. */
async function migrateFilesV3(transaction: IDBTransaction): Promise<void> {
  const legacyFiles: LegacyStoredFile[] = await result(transaction.objectStore("files").getAll());
  const legacyTransfers: LegacyTransferTask[] = await result(
    transaction.objectStore("transferQueue").getAll(),
  );
  const knownRemoteHashes = new Set(
    legacyTransfers.filter((task) => task.status === "completed").map((task) => task.contentHash),
  );
  const pendingUploads = new Map<string, LegacyTransferTask>();

  for (const task of legacyTransfers) {
    if (task.direction !== "upload" || task.status === "completed") continue;

    const existing = pendingUploads.get(task.contentHash);
    if (!existing || task.createdAt > existing.createdAt) {
      pendingUploads.set(task.contentHash, task);
    }
  }

  const filesById = new Map<FileId, LocalFile>();
  for (const legacyFile of legacyFiles) {
    const id = fileIdFromLegacyHash(legacyFile.contentHash);
    const existing = filesById.get(id);
    const remotePresent = knownRemoteHashes.has(legacyFile.contentHash);

    if (existing && existing.storedAt > legacyFile.storedAt) {
      existing.remotePresent ||= remotePresent;
      continue;
    }

    filesById.set(id, {
      id,
      blob: legacyFile.blob,
      mediaType: legacyFile.mediaType,
      size: legacyFile.size,
      storedAt: legacyFile.storedAt,
      remotePresent: remotePresent || existing?.remotePresent === true,
    });
  }

  const uploadOperations: FileUploadOperation[] = [];
  for (const file of filesById.values()) {
    if (file.remotePresent) continue;

    const contentHash = file.id.slice("xxh64:".length);
    const legacyUpload = pendingUploads.get(contentHash);
    uploadOperations.push({
      id: file.id,
      createdAt: legacyUpload?.createdAt ?? file.storedAt,
      retryCount: legacyUpload?.retryCount ?? 0,
      lastFailure:
        legacyUpload?.status === "failed" && legacyUpload.error
          ? {
              kind: "failed",
              message: legacyUpload.error,
              failedAt: legacyUpload.lastAttempt ?? legacyUpload.createdAt,
            }
          : { kind: "none" },
    });
  }

  const filesTable = transaction.objectStore("files");
  const uploadsTable = transaction.objectStore("fileUploadOperations");
  filesTable.clear();
  for (const file of filesById.values()) filesTable.put(file);
  for (const upload of uploadOperations) uploadsTable.put(upload);
}

async function migrateBooksV4(tx: IDBTransaction, records: IndexedRecords) {
  const books = tx.objectStore("books");
  await records
    .table("books")
    .bulkPut((await result(books.getAll())).map((book) => normalizeBookFileReferences(book)));
  tx.objectStore("bookChapterSourceCache").clear();
}

/** Keep the existing physical version (10 per release) so installed libraries
 * and other tabs can use the same file without a rewrite or a blocked upgrade. */
async function upgrade(db: IDBDatabase, tx: IDBTransaction, old: number, records: IndexedRecords) {
  if (!old) {
    if (syncProfile && db.name === SYNC_V2_DATABASE_NAME) {
      const store = readerSyncStateStore();
      const state = store.read();
      if (state && (state.bootstrapped || state.pullCursor))
        store.write({ ...state, pullCursor: 0, bootstrapped: false });
    }
    return;
  }
  if (old < 20) db.deleteObjectStore("readingProgress");
  if (old < 30) {
    await migrateFilesV3(tx);
    db.deleteObjectStore("transferQueue");
  }
  if (old < 40) await migrateBooksV4(tx, records);
}

export class EPUBReaderSyncV2DB extends IndexedRecords {
  get journalImports() {
    return this.table<
      | { id: "history" | "account"; history: ImportedHistory; fileId?: string }
      | { id: "revision"; fileId: string; projection?: number; invalid?: true; history?: never }
    >("journalImports");
  }
  get books() {
    return this.table<SyncV2Book>("books");
  }
  get readingCheckpoints() {
    return this.table<SyncV2ReadingCheckpoint>("readingCheckpoints");
  }
  get readingSessions() {
    return this.table<SyncV2ReadingSession>("readingSessions");
  }
  get highlights() {
    return this.table<SyncV2Highlight>("highlights");
  }
  get readingSettings() {
    return this.table<SyncV2ReadingSettings>("readingSettings");
  }
  get readingState() {
    return this.table<SyncV2ReadingState>("readingState");
  }
  get notes() {
    return this.table<SyncV2Note>("notes");
  }
  get noteDrafts() {
    return this.table<NoteDraft>("noteDrafts");
  }
  get bookFiles() {
    return this.table<BookFile>("bookFiles");
  }
  get bookMaterializations() {
    return this.table<BookMaterialization>("bookMaterializations");
  }
  get bookStructures() {
    return this.table<BookStructureRow>("bookStructures");
  }
  get files() {
    return this.table<LocalFile>("files");
  }
  get fileUploadOperations() {
    return this.table<FileUploadOperation>("fileUploadOperations");
  }
  get bookTextCache() {
    return this.table<BookTextCache>("bookTextCache");
  }
  get bookChapterSourceCache() {
    return this.table<BookChapterSourceCache>("bookChapterSourceCache");
  }
  get _sync_journal() {
    return this.table<SyncJournalEntry>("_sync_journal");
  }
  readonly guardScope = createIndexedScopeGuard(this);
  constructor(name = SYNC_V2_DATABASE_NAME) {
    super(name, SYNC_V2_DATABASE_VERSION * 10, SYNC_V2_STORES, upgrade);
  }
}

/** Remove the pre-v2 database after the completed production cutover. */
export async function deleteLegacyClientDatabase(): Promise<void> {
  if (getLabRuntime() || SHARED_STORAGE_SUFFIX) return;
  await deleteDatabase(LEGACY_DATABASE_NAME);
}

/** Create the application-facing connection that captures local mutations. */
export function createSyncV2ApplicationDb(
  databaseName = getLabRuntime()?.databaseName ?? SYNC_V2_DATABASE_NAME,
  state?: { deviceId: string; storage: SyncClientStateStorage; now: () => number },
): EPUBReaderSyncV2DB {
  const db = new EPUBReaderSyncV2DB(databaseName);
  db.captureWrites(READER_SYNC_TABLES, (count) => {
    const storage = state?.storage ?? getRuntimeStorage();
    getOrCreateSyncClientState(state?.deviceId ?? getOrCreateDeviceId(), storage);
    return nextSyncHlcBatch(count, storage, state?.now() ?? getLabRuntime()?.now() ?? Date.now());
  });
  return db;
}

export const syncV2Db = createSyncV2ApplicationDb();

/** The sync engine uses this raw connection to avoid producing new changes. */
export const syncV2SyncDb = new EPUBReaderSyncV2DB(syncV2Db.name);
