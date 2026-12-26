import { syncV2Db, type SYNC_V2_SYNCED_TABLES } from "@/lib/sync-v2/db";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { subscribeChanges } from "@zsh-eng/local-sync/indexed";

type SyncedTable = (typeof SYNC_V2_SYNCED_TABLES)[number];

/** Query prefixes that read each domain table, including combined views. */
const TABLE_QUERY_KEYS = {
  books: [["journalRecords"], ["books"], ["highlights", "all"], ["readingSessions"]],
  readingCheckpoints: [["readingCheckpoint"], ["readingCheckpoints"], ["books", "list"]],
  readingSessions: [["journalRecords"], ["readingSessions"]],
  highlights: [["journalRecords"], ["annotationIndex"], ["highlights"]],
  // The current Reader settings use localStorage, not this legacy sync table.
  readingSettings: [],
  readingState: [
    ["journalRecords"],
    ["readingStatus"],
    ["books", "list"],
    ["readingSessions", "overview"],
  ],
  notes: [["journalRecords"], ["annotationIndex"], ["notes"]],
} satisfies Record<SyncedTable, readonly QueryKey[]>;

/**
 * Refreshes domain queries after committed local or remote writes. The
 * storage event also covers other connections and tabs. Outbox acknowledgements
 * and derived-cache writes have no dependencies here, so warm Reader data stays
 * intact. Notify once per transaction, after its data is available to readers.
 */
export function subscribeToQueryInvalidation(
  queryClient: QueryClient,
  databaseName = syncV2Db.name,
): () => void {
  return subscribeChanges(databaseName, (stores) => {
    const queryPrefixes = Object.entries(TABLE_QUERY_KEYS).flatMap(([table, keys]) =>
      stores.includes(table) ? keys : [],
    );
    if (queryPrefixes.length === 0) return;

    // Reader captures its opening position once. After a book changes in
    // another tab or through sync, a stale value can win that race before
    // refetch. Keep active readers and expensive chapter artifacts intact.
    if (stores.includes("books") || stores.includes("readingCheckpoints")) {
      queryClient.removeQueries({
        type: "inactive",
        predicate: ({ queryKey: key }) =>
          (stores.includes("books") &&
            key[0] === "books" &&
            key.length === 2 &&
            key[1] !== "list") ||
          (key[0] === "readingCheckpoint" && key[1] === "currentDevice"),
      });
    }
    const affected = (key: QueryKey) =>
      queryPrefixes.some((prefix) => prefix.every((part, index) => key[index] === part));
    // A normal invalidation can reuse an in-flight initial read. If sync
    // commits during a warm-up, discard that older result before refetching.
    void queryClient.cancelQueries({
      fetchStatus: "fetching",
      predicate: ({ queryKey: key }) =>
        (key[0] === "journalRecords" ||
          key[0] === "annotationIndex" ||
          (key[0] === "books" && key[1] === "list")) &&
        affected(key),
    });
    void queryClient.invalidateQueries({ predicate: ({ queryKey }) => affected(queryKey) });
  });
}
