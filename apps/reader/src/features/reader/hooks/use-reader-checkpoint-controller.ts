import {
  createReadingCheckpointId,
  type ReadingCheckpoint,
  upsertCurrentDeviceReadingCheckpoint,
} from "@/lib/db";
import { getOrCreateDeviceId } from "@/lib/device";
import type { ResolvedSpread } from "@/lib/pagination-v2";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { readerCheckpointKeys, type ReaderCheckpointData } from "../data/reader-cache/queries";
import {
  CHECKPOINT_FLUSH_INTERVAL_MS,
  createReaderCheckpointSnapshotFromLocation,
  getReaderCheckpointSnapshotKey,
  type ReaderCheckpointSnapshot,
  shouldFlushCheckpointImmediately,
  shouldTrackCheckpointIntent,
} from "./reader-checkpoint-controller";
import { movement, type OpeningHandoff } from "../handoff";
import { readerLocationFromSpread, type ReaderLocation } from "../reader-location";

interface UseReaderCheckpointControllerOptions {
  /** Read from here commits even if the last spread was a relayout. */
  saveInitialPosition?: boolean;
  bookId?: string;
  anchor?: import("@/lib/pagination-v2").ContentAnchor;
  sourceFileId?: string;
  opening?: OpeningHandoff;
  openedMovement?: number;
  dateAdded?: number;
  spread: ResolvedSpread | null;
  /** Scroll mode's location; it replaces the spread while set. */
  location?: ReaderLocation | null;
  /** Page numbers are final, so the snapshot can include whole-book progress. */
  isFullyPaginated: boolean;
}

/**
 * Keeps the Reader checkpoint in sync with the current spread, or with the
 * scroll location while scroll mode is on.
 *
 * Responsibilities:
 * - derive a persistable `(chapterIndex, scrollProgress)` snapshot from the
 *   leading visible page of the current spread, plus whole-book progress once
 *   the whole book is paginated
 * - ignore non-committal navigation like scrubber preview
 * - flush immediately for committed page turns and jumps
 * - flush periodically and on lifecycle exits for restore/relayout snapshots
 *
 * Save requests optimistically update the resume cache through onMutate, then
 * TanStack Query serializes durable writes for this device and book.
 */
export function useReaderCheckpointController({
  saveInitialPosition = false,
  bookId,
  anchor,
  sourceFileId,
  opening,
  openedMovement,
  dateAdded,
  spread,
  location: scrollLocation = null,
  isFullyPaginated,
}: UseReaderCheckpointControllerOptions): void {
  const queryClient = useQueryClient();
  const inherited = useRef<number | undefined>(undefined);
  const latestSnapshotRef = useRef<ReaderCheckpointSnapshot | null>(null);
  const lastRequestedRef = useRef<{
    key: string;
    checkpoint: Omit<ReadingCheckpoint, "id" | "deviceId">;
    pending: boolean;
  } | null>(null);

  // Execute durable checkpoint writes directly on the MutationCache instead of
  // subscribing Reader to useMutation() state transitions (pending -> success),
  // which otherwise force two full-tree re-renders on every page turn.
  const saveCheckpoint = useCallback(
    (checkpoint: Omit<ReadingCheckpoint, "id" | "deviceId">) => {
      const mutation = queryClient
        .getMutationCache()
        .build<string | undefined, Error, Omit<ReadingCheckpoint, "id" | "deviceId">, void>(
          queryClient,
          {
            mutationKey: [...readerCheckpointKeys.currentDevice(checkpoint.bookId), "save"],
            // Scope serializes durable writes across Reader mounts. onMutate still
            // runs immediately for each request, including requests waiting in scope.
            scope: {
              id: JSON.stringify(readerCheckpointKeys.currentDevice(checkpoint.bookId)),
            },
            networkMode: "always", // IndexedDB writes must also run while offline.
            mutationFn: (value) => upsertCurrentDeviceReadingCheckpoint(value, dateAdded),
            onMutate: (nextCheckpoint) => {
              const queryKey = readerCheckpointKeys.currentDevice(nextCheckpoint.bookId);
              const deviceId = getOrCreateDeviceId();
              // Cancellation takes effect synchronously. Publish before yielding so a
              // Reader opened in the same turn can capture the latest requested save.
              void queryClient.cancelQueries({ queryKey, exact: true });
              queryClient.setQueryData<ReaderCheckpointData>(queryKey, (old) => ({
                ...old,
                checkpoint: {
                  ...nextCheckpoint,
                  id: createReadingCheckpointId(nextCheckpoint.bookId, deviceId),
                  deviceId,
                },
              }));
            },
            onSuccess: (id, saved) => {
              // Discard an optimistic exit save rejected by a book removal.
              if (id === undefined)
                queryClient.removeQueries({
                  queryKey: readerCheckpointKeys.currentDevice(saved.bookId),
                  exact: true,
                });
            },
            onError: (error, failedCheckpoint) => {
              // A storage failure must not discard the user's in-memory position.
              // Allow the next periodic/lifecycle flush to retry the latest snapshot.
              if (lastRequestedRef.current?.checkpoint === failedCheckpoint) {
                lastRequestedRef.current = null;
              }
              console.error("Failed to save Reader checkpoint:", error);
            },
            onSettled: (_data, _error, settledCheckpoint) => {
              if (lastRequestedRef.current?.checkpoint === settledCheckpoint) {
                lastRequestedRef.current.pending = false;
              }
            },
          },
        );
      void mutation.execute(checkpoint).catch(() => undefined);
    },
    [queryClient, dateAdded],
  );

  const flushLatest = useCallback(
    (options: { force?: boolean } = {}) => {
      const snapshot = latestSnapshotRef.current;
      if (!snapshot) return;

      const key = getReaderCheckpointSnapshotKey(snapshot);
      const lastRequested = lastRequestedRef.current;
      if (lastRequested?.key === key && (!options.force || lastRequested.pending)) return;

      const now = Date.now();
      const checkpoint = {
        bookId: snapshot.bookId,
        ...(snapshot.anchor ? { anchor: snapshot.anchor } : {}),
        ...(sourceFileId ? { sourceFileId } : {}),
        currentSpineIndex: snapshot.currentSpineIndex,
        scrollProgress: snapshot.scrollProgress,
        ...(snapshot.bookProgress !== undefined ? { bookProgress: snapshot.bookProgress } : {}),
        lastRead: now,
        ...(inherited.current !== undefined ? { movedAt: Math.min(now, inherited.current) } : {}),
      };
      lastRequestedRef.current = { key, checkpoint, pending: true };
      saveCheckpoint(checkpoint);
    },
    [saveCheckpoint, sourceFileId],
  );

  useEffect(() => {
    latestSnapshotRef.current = null;
    lastRequestedRef.current = null;
  }, [bookId]);

  useEffect(() => {
    const location = scrollLocation ?? readerLocationFromSpread(spread, anchor);
    if (!bookId || !location) return;
    // Read from here can adopt the current search match before any reflow.
    const adoptingSearch =
      saveInitialPosition &&
      !latestSnapshotRef.current &&
      location.intent.kind === "preview" &&
      location.intent.source === "search";
    if (!adoptingSearch && !shouldTrackCheckpointIntent(location.intent)) return;

    const checkpoint = createReaderCheckpointSnapshotFromLocation(
      bookId,
      location,
      isFullyPaginated,
    );
    if (!checkpoint) return;
    // Passive restores and tab hides must not send a new move back to the source.
    if (!latestSnapshotRef.current)
      inherited.current = opening
        ? movement(
            location.intent.kind === "restore" && opening.local ? opening.local : opening.remote,
          )
        : !saveInitialPosition && !shouldFlushCheckpointImmediately(location.intent)
          ? openedMovement || undefined
          : undefined;
    else if (
      shouldFlushCheckpointImmediately(location.intent) &&
      (location.intent.kind !== "jump" ||
        location.intent.source !== "handoff" ||
        latestSnapshotRef.current.currentSpineIndex !== checkpoint.currentSpineIndex ||
        latestSnapshotRef.current.localPageIndex !== checkpoint.localPageIndex)
    )
      inherited.current = undefined;
    latestSnapshotRef.current = checkpoint;

    if (
      (saveInitialPosition && !lastRequestedRef.current) ||
      shouldFlushCheckpointImmediately(location.intent)
    ) {
      flushLatest();
    }
  }, [
    bookId,
    opening,
    openedMovement,
    spread,
    anchor,
    scrollLocation,
    isFullyPaginated,
    flushLatest,
    saveInitialPosition,
  ]);

  useEffect(() => {
    if (!bookId) return;

    const intervalId = window.setInterval(() => {
      flushLatest();
    }, CHECKPOINT_FLUSH_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [bookId, flushLatest]);

  useEffect(() => {
    if (!bookId) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushLatest({ force: true });
      }
    };

    const handlePageHide = () => {
      flushLatest({ force: true });
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      flushLatest({ force: true });
    };
  }, [bookId, flushLatest]);
}
