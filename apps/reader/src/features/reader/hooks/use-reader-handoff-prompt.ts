import { movement, newestRemote, validCheckpoint, version } from "../handoff";
import { useSyncDeviceNames } from "@/features/sync-history/device-names";
import type { ReadingCheckpoint } from "@/lib/db";
import { getOrCreateDeviceId } from "@/lib/device";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useReaderCheckpointsQuery } from "../data/reader-cache/hooks";
import type { ReaderHandoffPrompt } from "../types";

const EMPTY_READING_CHECKPOINTS: readonly ReadingCheckpoint[] = [];

export interface ReaderHandoffSessionStart {
  bookId: string;
  currentDeviceId: string;
  currentDeviceCheckpoint: ReadingCheckpoint | null;
  startedAt: number;
}

export interface ReaderHandoffPromptState {
  show: boolean;
  checkpoint: ReadingCheckpoint | null;
}

export interface UseReaderHandoffPromptOptions {
  bookId?: string;
  enabled?: boolean;
  currentDeviceId?: string;
  sourceFileId?: string;
  ignoredHandoff?: string;
  openedMovement?: number;
  /**
   * Stable session start timestamp. Passing this from the caller keeps the
   * handoff baseline tied to reader-open time instead of hook render timing.
   */
  sessionStartedAt?: number;
  chapterStartPages?: (number | null)[];
  totalPages?: number;
  /** The first page on screen, and how many show beside it. */
  currentPage?: number;
  pagesShown?: number;
  onJumpToPage?: (page: number) => void;
}

export interface UseReaderHandoffPromptResult {
  promptState: ReaderHandoffPromptState;
  prompt: ReaderHandoffPrompt | undefined;
  dismissPrompt: () => void;
  latest: ReadingCheckpoint | null;
}

function useStableSessionStartedAt(explicitStartedAt: number | undefined) {
  const [fallbackStartedAt] = useState(() => explicitStartedAt ?? Date.now());

  return explicitStartedAt ?? fallbackStartedAt;
}

function useCurrentDeviceId(explicitDeviceId: string | undefined): string {
  const [fallbackDeviceId] = useState(() => explicitDeviceId ?? getOrCreateDeviceId());

  return explicitDeviceId ?? fallbackDeviceId;
}

function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function getLatestRemoteReadingCheckpoint(
  checkpoints: readonly ReadingCheckpoint[],
  currentDeviceId: string,
): ReadingCheckpoint | null {
  return newestRemote(checkpoints, currentDeviceId) ?? null;
}

export function captureReaderHandoffSessionStart(options: {
  bookId: string;
  checkpoints: readonly ReadingCheckpoint[];
  currentDeviceId: string;
  startedAt: number;
}): ReaderHandoffSessionStart {
  const currentDeviceCheckpoint =
    options.checkpoints.find((checkpoint) => checkpoint.deviceId === options.currentDeviceId) ??
    null;

  return {
    bookId: options.bookId,
    currentDeviceId: options.currentDeviceId,
    currentDeviceCheckpoint,
    startedAt: options.startedAt,
  };
}

export function getLatestUnreadRemoteReadingCheckpoint(
  checkpoints: readonly ReadingCheckpoint[],
  sessionStart: ReaderHandoffSessionStart,
): ReadingCheckpoint | null {
  const latestRemoteCheckpoint = getLatestRemoteReadingCheckpoint(
    checkpoints,
    sessionStart.currentDeviceId,
  );
  if (latestRemoteCheckpoint === null) return null;

  if (
    sessionStart.currentDeviceCheckpoint !== null &&
    movement(latestRemoteCheckpoint) <= movement(sessionStart.currentDeviceCheckpoint)
  ) {
    return null;
  }

  return latestRemoteCheckpoint;
}

function shouldShowPrompt(
  checkpoint: ReadingCheckpoint | null,
  dismissedCheckpointVersion: number | null,
): boolean {
  if (checkpoint === null) return false;
  if (dismissedCheckpointVersion === null) return true;

  return movement(checkpoint) > dismissedCheckpointVersion;
}

/**
 * Converts a synced chapter checkpoint into the global page number used by the
 * paginated reader footer. The prompt stays hidden until chapter page starts
 * are known, which avoids showing a jump control before it has a real target.
 */
export function resolveHandoffCheckpointPage(
  checkpoint: ReadingCheckpoint,
  chapterStartPages: (number | null)[],
  totalPages: number,
): number | null {
  const chapterIndex = checkpoint.currentSpineIndex;
  const chapterStartPage = chapterStartPages[chapterIndex];
  if (chapterStartPage === null || chapterStartPage === undefined) return null;
  if (totalPages <= 0 || chapterStartPage > totalPages) return null;

  const nextChapterStartPage =
    chapterStartPages
      .slice(chapterIndex + 1)
      .find((startPage): startPage is number => startPage !== null) ?? null;
  const chapterEndExclusive = nextChapterStartPage ?? totalPages + 1;
  const chapterPageCount = chapterEndExclusive - chapterStartPage;
  if (chapterPageCount <= 0) return null;

  const progress = clampPercentage(checkpoint.scrollProgress);
  const localPageOffset = Math.round((progress / 100) * (chapterPageCount - 1));

  return Math.min(totalPages, chapterStartPage + localPageOffset);
}

/**
 * Derives the reader handoff prompt from the book's per-device checkpoints.
 *
 * React Query remains the source of truth for loading and invalidation. This
 * hook only captures the current device's checkpoint at session start, then
 * resolves a newer remote checkpoint into a jump prompt for the footer.
 */
export function useReaderHandoffPrompt({
  bookId,
  enabled = true,
  sourceFileId,
  ignoredHandoff,
  openedMovement,
  currentDeviceId: explicitCurrentDeviceId,
  sessionStartedAt: explicitSessionStartedAt,
  chapterStartPages,
  totalPages,
  currentPage,
  pagesShown = 1,
  onJumpToPage,
}: UseReaderHandoffPromptOptions): UseReaderHandoffPromptResult {
  const currentDeviceId = useCurrentDeviceId(explicitCurrentDeviceId);
  const sessionStartedAt = useStableSessionStartedAt(explicitSessionStartedAt);
  const [sessionStart, setSessionStart] = useState<ReaderHandoffSessionStart | null>(null);
  const [dismissedCheckpointVersion, setDismissedCheckpointVersion] = useState<number | null>(null);
  // Once sessionStart has captured the current device's initial checkpoint,
  // filter out the current device in the query selector so local page turns
  // (which write to db.readingCheckpoints and trigger IndexedDB invalidation) do
  // not re-render Reader while remote checkpoints are unchanged.
  const checkpointsQuery = useReaderCheckpointsQuery(bookId, enabled, {
    excludeDeviceId: sessionStart !== null ? currentDeviceId : null,
  });
  const all = enabled
    ? (checkpointsQuery.data?.checkpoints ?? EMPTY_READING_CHECKPOINTS)
    : EMPTY_READING_CHECKPOINTS;

  const checkpoints = useMemo(
    () =>
      bookId
        ? all.filter(
            (c) =>
              validCheckpoint(c, bookId, chapterStartPages?.length ?? Infinity, sourceFileId) &&
              (!ignoredHandoff || version(c) !== ignoredHandoff),
          )
        : [],
    [bookId, all, chapterStartPages?.length, sourceFileId, ignoredHandoff],
  );
  const latest = getLatestRemoteReadingCheckpoint(checkpoints, currentDeviceId);
  const [session, setSession] = useState({ bookId, currentDeviceId, sessionStartedAt });
  if (
    bookId !== session.bookId ||
    currentDeviceId !== session.currentDeviceId ||
    sessionStartedAt !== session.sessionStartedAt
  ) {
    setSession({ bookId, currentDeviceId, sessionStartedAt });
    setSessionStart(null);
    setDismissedCheckpointVersion(null);
  } else if (
    sessionStart === null &&
    enabled &&
    bookId &&
    currentDeviceId &&
    checkpointsQuery.isSuccess
  ) {
    setSessionStart(
      captureReaderHandoffSessionStart({
        bookId,
        checkpoints,
        currentDeviceId,
        startedAt: sessionStartedAt,
      }),
    );
  }

  const latestUnreadCheckpoint = useMemo(() => {
    if (sessionStart === null) return null;

    // The opening snapshot predates any local turns while pagination was running.
    const candidate =
      openedMovement === undefined
        ? getLatestUnreadRemoteReadingCheckpoint(checkpoints, sessionStart)
        : getLatestRemoteReadingCheckpoint(checkpoints, sessionStart.currentDeviceId);
    return candidate && openedMovement !== undefined && movement(candidate) <= openedMovement
      ? null
      : candidate;
  }, [checkpoints, sessionStart, openedMovement]);

  const promptState = useMemo<ReaderHandoffPromptState>(
    () => ({
      show: shouldShowPrompt(latestUnreadCheckpoint, dismissedCheckpointVersion),
      checkpoint: latestUnreadCheckpoint,
    }),
    [dismissedCheckpointVersion, latestUnreadCheckpoint],
  );

  const dismissPrompt = useCallback(() => {
    if (latestUnreadCheckpoint === null) return;

    setDismissedCheckpointVersion((prev) => Math.max(prev ?? 0, movement(latestUnreadCheckpoint)));
  }, [latestUnreadCheckpoint]);

  const handoffTargetPage = useMemo(() => {
    if (
      latestUnreadCheckpoint === null ||
      chapterStartPages === undefined ||
      totalPages === undefined
    ) {
      return null;
    }

    return resolveHandoffCheckpointPage(latestUnreadCheckpoint, chapterStartPages, totalPages);
  }, [chapterStartPages, latestUnreadCheckpoint, totalPages]);

  // A position already on screen needs no prompt, then or later: the
  // reader is where the other device left off.
  const alreadyThere =
    handoffTargetPage !== null &&
    currentPage !== undefined &&
    handoffTargetPage >= currentPage &&
    handoffTargetPage < currentPage + pagesShown;
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Persist dismissal when navigation reaches the remote checkpoint.
    if (alreadyThere) dismissPrompt();
  }, [alreadyThere, dismissPrompt]);

  // Named as Activity names it. The server is asked only once there is a
  // device to name; until then the remembered names serve.
  const names = useSyncDeviceNames({
    enabled: latestUnreadCheckpoint !== null || (openedMovement !== undefined && latest !== null),
  });
  const sourceDeviceId = latest?.deviceId ?? null;
  const source = useMemo(() => {
    const { words, type } = names.pill(sourceDeviceId);
    return { words, type };
  }, [names, sourceDeviceId]);

  const prompt = useMemo<ReaderHandoffPrompt | undefined>(() => {
    if (
      !promptState.show ||
      alreadyThere ||
      handoffTargetPage === null ||
      onJumpToPage === undefined
    ) {
      return undefined;
    }

    return {
      source,
      targetPage: handoffTargetPage,
      onJump: () => {
        onJumpToPage(handoffTargetPage);
        dismissPrompt();
      },
      onDismiss: dismissPrompt,
    };
  }, [alreadyThere, dismissPrompt, handoffTargetPage, onJumpToPage, promptState, source]);

  return {
    latest,

    promptState,
    prompt,
    dismissPrompt,
  };
}
