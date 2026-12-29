import { useEdition, useMatching } from "@/features/earlier/store";
import { useProjection } from "@/features/earlier/projection";
import { getOrCreateDeviceId } from "@/lib/device";
import { openingHandoff, checkpointAnchor, movement, validCheckpoint } from "../handoff";
import { useBookHighlightsQuery } from "@/hooks/use-highlights-query";
import type { Book } from "@/lib/db";
import type { ChapterCanonicalText, ContentAnchor } from "@/lib/pagination-v2";
import type { Highlight } from "@/types/highlight";
import { useCallback, useMemo } from "react";
import {
  buildChapterEntries,
  type ParsedChapterBlocks,
  type ReaderInitialLocation,
} from "../data/chapter-content-pipeline";
import {
  useReaderBodyCacheQuery,
  useReaderChapterArtifactsLoader,
  useReaderCheckpointQuery,
  type ReaderChapterArtifactSubscriber,
  type ReaderBodyCacheLoadKind,
} from "../data/reader-cache/hooks";
import type { ChapterEntry } from "../types";
import { useSessionInitialReaderLocation } from "./use-session-initial-reader-location";

interface UseReaderChapterContentOptions {
  ignoredHandoff?: string;
  resumeAnchor?: ContentAnchor;
  highlightId?: string;
  readerFind?: import("../search/search-protocol").ReaderFindRequest;
  bookId?: string;
  book: Book | null;
  publisherBookStylingEnabled: boolean;
  matchPublisherBodyTextSize: boolean;
}

interface UseReaderChapterContentResult {
  chapterEntries: ChapterEntry[];
  bookHighlights: Highlight[];
  initialLocation: ReaderInitialLocation | null;
  sourceLoadWallClockMs: number | null;
  sourceLoadKind: ReaderBodyCacheLoadKind | null;
  getChapterBlocks: (chapterIndex: number) => ParsedChapterBlocks | null;
  getChapterCanonicalText: (chapterIndex: number) => ChapterCanonicalText | null;
  subscribe: (listener: ReaderChapterArtifactSubscriber) => () => void;
  resumeBackgroundLoad: () => void;
  /**
   * Something the book needs to open could not be read: its saved place,
   * its text, its highlights or a chapter. Opening it anyway could save the
   * wrong place over the real one.
   */
  loadFailed: boolean;
}

/**
 * Composes the reader startup cache queries and exposes the artifacts needed by
 * pagination, annotations, and highlight interactions.
 */
export function useReaderChapterContent({
  bookId,
  book,
  highlightId,
  readerFind,
  ignoredHandoff,
  resumeAnchor,
  publisherBookStylingEnabled,
  matchPublisherBodyTextSize,
}: UseReaderChapterContentOptions): UseReaderChapterContentResult {
  const chapterEntries = useMemo(() => buildChapterEntries(book), [book]);
  const sourceFileId = book?.sourceFileId;

  const highlightsQuery = useBookHighlightsQuery(bookId);
  const bookHighlights = highlightsQuery.data ?? [];
  const match = useEdition(bookId);
  const edition = match?.file === sourceFileId ? match : undefined;
  const { rendered, visible } = useProjection(edition, bookHighlights, highlightId);
  const earlierVisit = !!highlightId?.startsWith("earlier-");
  const matching = useMatching(earlierVisit && !edition);
  // Resolve the chapter inside this book. An expired link, or an ID from a
  // different book, must never open an arbitrary chapter.
  const alias = earlierVisit
    ? [...visible].find(([, p]) => p.highlight.id === highlightId)?.[0]
    : undefined;
  const target = highlightId ? rendered.find((h) => h.id === (alias ?? highlightId)) : undefined;
  const targetChapterIndex = target
    ? chapterEntries.findIndex((entry) => entry.spineItemId === target.spineItemId)
    : -1;
  const checkpointQuery = useReaderCheckpointQuery(bookId, {
    freezeAfterSuccess: true,
  });
  const saved = checkpointQuery.data?.checkpoint;
  const local =
    saved && bookId && validCheckpoint(saved, bookId, chapterEntries.length, sourceFileId)
      ? saved
      : undefined;
  const handoff = useMemo(
    () =>
      bookId && !highlightId && checkpointQuery.data?.places
        ? openingHandoff(
            bookId,
            chapterEntries.length,
            sourceFileId,
            checkpointQuery.data.places,
            getOrCreateDeviceId(),
            local,
            resumeAnchor,
            ignoredHandoff,
          )
        : undefined,
    [
      bookId,
      highlightId,
      chapterEntries.length,
      sourceFileId,
      checkpointQuery.data,
      local,
      resumeAnchor,
      ignoredHandoff,
    ],
  );
  // Resolve the requested offset before first layout. A history entry
  // can outlive this edition, so coordinates must belong to the local file.
  const findLocation =
    !highlightId &&
    sourceFileId &&
    readerFind?.sourceFileId === sourceFileId &&
    readerFind.chapterIndex !== undefined &&
    chapterEntries[readerFind.chapterIndex] &&
    readerFind.start !== undefined &&
    Number.isSafeInteger(readerFind.start) &&
    readerFind.start >= 0
      ? { chapterIndex: readerFind.chapterIndex, searchOffset: readerFind.start, isRestore: false }
      : undefined;
  const initialLocation = useSessionInitialReaderLocation({
    bookId,
    totalChapters: chapterEntries.length,
    checkpoint: local,
    openedMovement: handoff ? movement(handoff.remote) : local ? movement(local) : 0,
    checkpointReady:
      checkpointQuery.isSuccess &&
      !matching &&
      (highlightId === undefined || highlightsQuery.isSuccess),
    requestedLocation:
      findLocation ??
      (target && targetChapterIndex >= 0
        ? {
            chapterIndex: targetChapterIndex,
            highlightId: target.id,
            isRestore: false,
          }
        : handoff
          ? {
              chapterIndex: handoff.remote.currentSpineIndex,
              chapterProgress: handoff.remote.scrollProgress,
              anchor: checkpointAnchor(handoff.remote),
              handoff,
              isRestore: true,
            }
          : resumeAnchor && resumeAnchor.chapterIndex < chapterEntries.length
            ? {
                chapterIndex: resumeAnchor.chapterIndex,
                anchor: resumeAnchor,
                chapterProgress: local?.scrollProgress,
                isRestore: true,
              }
            : local?.anchor
              ? {
                  anchor: checkpointAnchor(local),
                  chapterIndex: local.currentSpineIndex,
                  chapterProgress: local.scrollProgress,
                  isRestore: true,
                }
              : undefined),
  });

  const bodyCacheQuery = useReaderBodyCacheQuery({
    bookId,
    sourceFileId,
    chapterEntries,
    publisherBookStylingEnabled,
    matchPublisherBodyTextSize,
  });

  const artifactsLoader = useReaderChapterArtifactsLoader({
    bookId,
    sourceFileId,
    chapterEntries,
    baseContentByChapter: bodyCacheQuery.data?.baseContentByChapter,
    initialLocation,
    highlights: rendered,
    enabled: highlightsQuery.isSuccess,
    publisherBookStylingEnabled,
    matchPublisherBodyTextSize,
  });

  const getChapterCanonicalText = useCallback(
    (chapterIndex: number): ChapterCanonicalText | null =>
      bodyCacheQuery.data?.baseContentByChapter.get(chapterIndex)?.canonicalText ?? null,
    [bodyCacheQuery.data],
  );

  return {
    chapterEntries,
    bookHighlights,
    initialLocation,
    sourceLoadWallClockMs: bodyCacheQuery.data?.loadWallClockMs ?? null,
    sourceLoadKind: bodyCacheQuery.data?.loadKind ?? null,
    getChapterBlocks: artifactsLoader.getChapterBlocks,
    getChapterCanonicalText,
    subscribe: artifactsLoader.subscribe,
    resumeBackgroundLoad: artifactsLoader.resumeBackgroundLoad,
    loadFailed:
      checkpointQuery.isError ||
      bodyCacheQuery.isError ||
      highlightsQuery.isError ||
      artifactsLoader.failed,
  };
}
