import {
  bindTables,
  openReplica,
  type OpenReplicaOptions,
  type Database,
  type Stream,
} from "@zsh-eng/local-sync/opfs";
import type {
  SyncV2Book,
  SyncV2ReadingCheckpoint,
  SyncV2ReadingSession,
  SyncV2Highlight,
  SyncV2ReadingSettings,
  SyncV2ReadingState,
  SyncV2Note,
} from "./db";
import { SHARED_API_ORIGIN } from "../shared-api";
import { READER_SYNC_TABLES, READER_RESTORE_PRIORITY } from "./tables";

interface ReaderRows {
  books: SyncV2Book;
  readingCheckpoints: SyncV2ReadingCheckpoint;
  readingSessions: SyncV2ReadingSession;
  highlights: SyncV2Highlight;
  readingSettings: SyncV2ReadingSettings;
  readingState: SyncV2ReadingState;
  notes: SyncV2Note;
}

// Opt-in binding for migration tests. Never opens or switches a library.
export function readerReplica(db: Database, stream: Stream) {
  if (stream.namespace !== "reader")
    throw new Error("Expected a Reader stream");
  return bindTables<ReaderRows>(db, stream, READER_SYNC_TABLES);
}

/** For a new, verified account replica. The existing Reader library stays
 * independent until its local edits and projections have been checked. */
export function openReaderReplica(
  options: Pick<OpenReplicaOptions, "scope" | "activate" | "onInvalidate">,
) {
  if (
    !SHARED_API_ORIGIN ||
    options.scope.origin !== SHARED_API_ORIGIN ||
    options.scope.namespace !== "reader"
  )
    throw new Error("Expected the configured Reader scope");
  return openReplica<ReaderRows>(
    {
      ...options,
      app: "reader",
      priority: READER_RESTORE_PRIORITY,
      createWorker: () =>
        new Worker(new URL("./replica.worker.ts", import.meta.url), {
          type: "module",
        }),
    },
    READER_SYNC_TABLES,
  );
}
