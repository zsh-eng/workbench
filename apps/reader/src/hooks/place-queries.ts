import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { accountHistory, cachedHistory, importedHistory, journalRecords } from "@/data/journal";
import { db, getAllHighlights, getAllNotes } from "@/lib/db";
import { syncProfile } from "@/lib/shared-api";

// The active profile's storage subscription invalidates these local reads.
// Bound freshness as a fallback when a suspended tab misses a notification.
const local = {
  networkMode: "always",
  staleTime: 30_000,
  retry: false,
  structuralSharing: false,
} as const;
export const journalQuery = queryOptions({
  ...local,
  queryKey: ["journalRecords", db.name],
  queryFn: journalRecords,
});
export const annotationsQuery = queryOptions({
  ...local,
  // Back from a long read must restore both books and passages together.
  gcTime: 30 * 60 * 1000,
  queryKey: ["annotationIndex", db.name],
  queryFn: async () => {
    const [highlights, notes] = await Promise.all([getAllHighlights(), getAllNotes()]);
    return { highlights, notes };
  },
});

export function warmPlaces(client: QueryClient) {
  if (syncProfile?.signal.aborted) return;
  void client.prefetchQuery(journalQuery);
  void client.prefetchQuery(annotationsQuery);
  // Local copy only. Sync owns the signed-in file transfer and account checks.
  if (accountHistory && cachedHistory() === undefined) void importedHistory().catch(() => {}); // The page retries and reports storage errors.
}
