import { useBookLoader } from "@/hooks/use-book-loader";
import { useEpubProcessor } from "@/hooks/use-epub-processor";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import type { Book } from "@/lib/db";
import {
  DEFAULT_PARAGRAPH_SPACING,
  usePagination,
  type Block,
  type ChapterCanonicalText,
  type ContentAnchor,
  type PaginationConfig,
  type SpreadConfig,
  type SpreadIntent,
} from "@/lib/pagination-v2";
import { BOOK_LEADING_SCALE } from "@/lib/pagination-v2/shared/spacing";
import type { Highlight } from "@/types/highlight";
import { getReadingFont } from "@/lib/reading-fonts";
import type { FontFamily, ReaderSettings } from "@/types/reader.types";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReaderLocation } from "../reader-location";
import { toast } from "@/lib/toast";
import { retraceHighlight } from "../marker/retrace";
import type { ChapterEntry } from "../types";
import { resolveReaderEpubPreparation } from "./reader-epub-preparation";
import { useReaderReadingSession } from "./reading-sessions/use-reader-reading-session";
import { usePaginationKeyboardNav } from "./use-pagination-keyboard-nav";
import { useReaderChapterContent } from "./use-reader-chapter-content";
import { useReaderCheckpointController } from "./use-reader-checkpoint-controller";
import { useReaderJumpHistory } from "./use-reader-jump-history";
import { useReaderPaginationFeed } from "./use-reader-pagination-feed";

interface UseReaderCoreOptions {
  highlightId?: string;
  readerFind?: import("../search/search-protocol").ReaderFindRequest;
  bookId?: string;
  viewport: { width: number; height: number };
  spreadColumns: 1 | 2 | 3;
  paragraphSpacingFactor?: number;
  layoutReady?: boolean;
  /**
   * Scroll mode's location (prototype). While set, it replaces the spread as
   * the source of progress, sessions, history and page numbers.
   */
  scrollLocation?: ReaderLocation | null;
  /**
   * A font laid out in place of the saved one and never saved, for `?font=`
   * checks and tests (Debug mode only).
   */
  previewFontFamily?: FontFamily | null;
}

interface UseReaderCoreResult {
  book: Book | null;
  isBookLoading: boolean;
  epubProcessError: Error | null;
  /** The book is here but could not be opened: see `useReaderChapterContent`. */
  loadFailed: boolean;
  settings: ReaderSettings;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  chapterEntries: ChapterEntry[];
  bookHighlights: Highlight[];
  spreadConfig: SpreadConfig;
  paginationConfig: PaginationConfig;
  pagination: ReturnType<typeof usePagination>;
  jumpHistory: ReturnType<typeof useReaderJumpHistory>;
  opening?: import("../handoff").OpeningHandoff;
  openedMovement?: number;
  sourceLoadWallClockMs: number | null;
  sourceLoadKind: "cache-hit" | "rebuilt" | null;
  currentPage: number;
  totalPages: number;
  currentChapterIndex: number;
  /** Chapter shown as active in chrome/TOC; may differ from the first visible page in 2-up spreads. */
  displayChapterIndex: number | null;
  /** Start page for each chapter (by chapterIndex), null if not yet laid out. */
  chapterStartPages: (number | null)[];
  getChapterBlocks: (chapterIndex: number) => Block[] | null;
  getChapterCanonicalText: (chapterIndex: number) => ChapterCanonicalText | null;
  resumeBackgroundLoad: () => void;
}

export function buildPaginationConfig(
  settings: Pick<
    ReaderSettings,
    "fontFamily" | "fontSize" | "lineHeight" | "textAlign" | "publisherBookStylingEnabled"
  >,
  paragraphSpacingFactor: number,
  viewport: { width: number; height: number },
  language?: string,
  spreadColumns: 1 | 2 | 3 = 1,
): PaginationConfig {
  const readingFont = getReadingFont(settings.fontFamily).stack;
  const bookRhythm = spreadColumns === 2;
  return {
    fontConfig: {
      bodyFamily: readingFont,
      headingFamily: readingFont,
      codeFamily: `"Courier New", Menlo, Monaco, monospace`,
      baseSizePx: settings.fontSize,
    },
    layoutTheme: {
      baseFontSizePx: settings.fontSize,
      lineHeightFactor: bookRhythm ? settings.lineHeight * BOOK_LEADING_SCALE : settings.lineHeight,
      paragraphSpacingFactor,
      textAlign: settings.textAlign,
      ...(language ? { language } : {}),
      ...(bookRhythm ? { bookRhythm } : {}),
    },
    publisherBookStylingEnabled: settings.publisherBookStylingEnabled,
    viewport,
  };
}

export function buildSpreadConfig(columns: 1 | 2 | 3): SpreadConfig {
  return {
    columns,
    chapterFlow: "continuous",
  };
}

export function useReaderCore(options: UseReaderCoreOptions): UseReaderCoreResult {
  // Composes the reader's top-level state: settings, chapter content, and pagination.
  const {
    bookId,
    viewport,
    spreadColumns,
    paragraphSpacingFactor = DEFAULT_PARAGRAPH_SPACING,
    layoutReady = true,
    scrollLocation = null,
    previewFontFamily = null,
  } = options;
  const { settings: savedSettings, updateSettings } = useReaderSettings();
  const settings = useMemo(
    () => (previewFontFamily ? { ...savedSettings, fontFamily: previewFontFamily } : savedSettings),
    [savedSettings, previewFontFamily],
  );
  const { book, isLoading: isBookLoading } = useBookLoader(bookId);
  const epubProcessor = useEpubProcessor(book);
  const epubPreparation = resolveReaderEpubPreparation({
    bookId,
    book,
    isBookLoading,
    epubProcessor,
  });

  const { fontFamily, fontSize, lineHeight, textAlign, publisherBookStylingEnabled } = settings;
  const bookLanguage = book?.metadata?.language;
  const language = typeof bookLanguage === "string" ? bookLanguage : undefined;
  // Only layout settings can invalidate pagination. Appearance controls must
  // not hide a ready spread or move its saved reading anchor.
  const paginationConfig = useMemo(
    () =>
      buildPaginationConfig(
        {
          fontFamily,
          fontSize,
          lineHeight,
          textAlign,
          publisherBookStylingEnabled,
        },
        paragraphSpacingFactor,
        viewport,
        language,
        spreadColumns,
      ),
    [
      fontFamily,
      fontSize,
      lineHeight,
      textAlign,
      publisherBookStylingEnabled,
      paragraphSpacingFactor,
      viewport,
      language,
      spreadColumns,
    ],
  );

  const spreadConfig = useMemo(() => buildSpreadConfig(spreadColumns), [spreadColumns]);

  // Another tab can replace this EPUB under the same ID. A mounted
  // Reader still belongs to the copy whose pages it first displayed.
  const [opened, setOpened] = useState(() => book && { id: book.id, dateAdded: book.dateAdded });
  if (book && opened?.id !== book.id) setOpened({ id: book.id, dateAdded: book.dateAdded });
  const dateAdded = opened?.id === bookId ? opened?.dateAdded : undefined;
  const visiting = options.highlightId !== undefined || !!options.readerFind;
  const jumpHistory = useReaderJumpHistory(
    book?.id ?? "",
    book?.sourceFileId ?? "",
    dateAdded,
    visiting,
  );
  const {
    chapterEntries,
    bookHighlights,
    initialLocation,
    sourceLoadWallClockMs,
    sourceLoadKind,
    getChapterBlocks,
    getChapterCanonicalText,
    subscribe: subscribeToChapterArtifacts,
    resumeBackgroundLoad: resumeBackgroundChapterArtifacts,
    loadFailed: chapterLoadFailed,
  } = useReaderChapterContent({
    highlightId: options.highlightId,
    readerFind: options.readerFind,
    ignoredHandoff: jumpHistory.ignoredHandoff,
    resumeAnchor: jumpHistory.initialAnchor,
    bookId: epubPreparation.chapterContentBookId,
    book: epubPreparation.chapterContentBook,
    publisherBookStylingEnabled: settings.publisherBookStylingEnabled,
    matchPublisherBodyTextSize: settings.matchPublisherBodyTextSize,
  });

  // While scrolling, the scroll position owns history. The engine still
  // reports its own place after background layout; only its navigations
  // (contents, links, notes, history) count then.
  const scrollingRef = useRef(false);
  useLayoutEffect(() => {
    scrollingRef.current = scrollLocation !== null;
  }, [scrollLocation]);
  const recordEngineLocation = jumpHistory.record;
  const previous = initialLocation?.handoff?.previous;
  const previousPlace = useMemo(() => {
    if (jumpHistory.pendingOrigin) return jumpHistory.pendingOrigin;
    const local = initialLocation?.handoff?.local;
    return local && !previous
      ? { chapterIndex: local.currentSpineIndex, progress: local.scrollProgress }
      : undefined;
  }, [jumpHistory.pendingOrigin, initialLocation, previous]);
  const restoreOrigin = jumpHistory.restoreOrigin;
  const onLocationResolved = useCallback(
    (anchor: ContentAnchor, intent: SpreadIntent) => {
      if (scrollingRef.current && intent.kind !== "jump" && intent.kind !== "history") {
        return;
      }
      recordEngineLocation(anchor, intent, false, 1, previousPlace);
      if (previous && !previousPlace && intent.kind === "jump" && intent.source === "handoff")
        restoreOrigin(previous);
    },
    [recordEngineLocation, previous, previousPlace, restoreOrigin],
  );
  const pagination = usePagination({
    sessionKey: book ? `${book.id}:${book.sourceFileId}` : bookId,
    onLocationResolved,
    onPreviousAnchor: restoreOrigin,
    paginationConfig,
    spreadConfig,
  });

  // A lookup owns neither a session nor a checkpoint. In particular there
  // is nothing to flush when the page hides, even after linear navigation.
  const readingBookId = visiting ? undefined : bookId;
  const [openedAsLookup] = useState(visiting);
  const wasSearching = useRef(!!options.readerFind);
  const adoptedAnchor = scrollLocation?.anchor ?? pagination.spreadWindow?.anchor;
  useLayoutEffect(() => {
    if (!wasSearching.current || visiting) return;
    wasSearching.current = false;
    // The in-memory trail skips preview events. On explicit adoption,
    // make the visible page the next opening anchor as well.
    if (adoptedAnchor)
      recordEngineLocation(
        adoptedAnchor,
        { kind: "linear", direction: "forward" },
        !!scrollLocation,
      );
  }, [visiting, adoptedAnchor, recordEngineLocation, scrollLocation]);
  // Keep local Find in the Back trail, but never treat opening a result
  // as moving the saved reading position or starting to read there.
  const readingSpread = useMemo(() => {
    const spread = pagination.spread;
    return spread &&
      ((spread.intent.kind === "jump" && spread.intent.source === "search") ||
        (jumpHistory.finding &&
          (spread.intent.kind === "replace" || spread.intent.kind === "restore")))
      ? { ...spread, intent: { kind: "preview", source: "search" } as const }
      : spread;
  }, [pagination.spread, jumpHistory.finding]);
  useReaderCheckpointController({
    bookId: readingBookId,
    anchor: pagination.spreadWindow?.anchor,
    sourceFileId: book?.sourceFileId,
    saveInitialPosition: openedAsLookup,
    openedMovement: initialLocation?.openedMovement,
    opening: initialLocation?.handoff,
    dateAdded,
    spread: readingSpread,
    location: scrollLocation,
    isFullyPaginated: pagination.status === "ready",
  });

  useReaderReadingSession({
    bookId: readingBookId,
    dateAdded,
    spread: readingSpread,
    location: scrollLocation,
  });

  // Scrolling records the line at the top of the view, so history and the
  // resume point follow the scroll position without moving the paged engine.
  // Jumps reach history from the engine, as on the pages.
  const recordHistory = jumpHistory.record;
  useEffect(() => {
    if (!scrollLocation?.anchor || scrollLocation.intent.kind !== "linear") {
      return;
    }
    // The line at the top of the view, exactly; never read as a page.
    recordHistory(
      scrollLocation.anchor,
      scrollLocation.intent,
      true,
      scrollLocation.pagesMoved ?? 0,
    );
  }, [recordHistory, scrollLocation]);

  usePaginationKeyboardNav({
    onPrevSpread: pagination.prevSpread,
    onNextSpread: pagination.nextSpread,
    enabled: !scrollLocation,
  });

  const hasSpread = !!pagination.spread;
  useEffect(() => {
    if (!hasSpread || options.highlightId === undefined) return;
    if (initialLocation?.highlightId) retraceHighlight(initialLocation.highlightId);
    else toast.error("Highlight unavailable", { id: "missing-highlight" });
  }, [hasSpread, initialLocation, options.highlightId]);

  useReaderPaginationFeed({
    pagination,
    bookId: epubPreparation.chapterContentBookId,
    chapterEntries,
    getChapterBlocks,
    getChapterCanonicalText,
    subscribe: subscribeToChapterArtifacts,
    initialLocation,
    previousPlace,
    enabled: layoutReady,
  });

  const onUpdateSettings = useCallback(
    (patch: Partial<ReaderSettings>) => {
      updateSettings(patch);
    },
    [updateSettings],
  );

  // A scrubber preview shows its page over the scroll column; page numbers
  // follow it as they do on the pages.
  const shownLocation =
    pagination.spread?.intent.kind === "preview" && pagination.spread.intent.source !== "search"
      ? null
      : scrollLocation;
  const currentPage = shownLocation?.currentPage ?? pagination.spread?.currentPage ?? 1;
  const totalPages = shownLocation?.totalPages ?? pagination.spread?.totalPages ?? 0;
  const currentChapterIndex =
    shownLocation?.chapterIndex ?? pagination.spread?.chapterIndexStart ?? 0;
  // When a spread crosses a chapter boundary, prefer the later visible chapter
  // for UI identity while leaving pagination anchors and page numbers unchanged.
  const displayChapterIndex =
    shownLocation?.chapterIndex ??
    pagination.spread?.chapterIndexEnd ??
    pagination.spread?.chapterIndexStart ??
    initialLocation?.chapterIndex ??
    null;

  const chapterStartPages = useMemo<(number | null)[]>(() => {
    const result: (number | null)[] = [];
    let runningPage = 1;
    for (let i = 0; i < chapterEntries.length; i++) {
      const count = pagination.chapterPageCounts.get(i);
      if (count === undefined) {
        for (let j = i; j < chapterEntries.length; j++) result.push(null);
        break;
      }
      result.push(runningPage);
      runningPage += count;
    }
    return result;
  }, [chapterEntries.length, pagination.chapterPageCounts]);

  return {
    book,
    isBookLoading: epubPreparation.isBookLoading,
    epubProcessError: epubPreparation.epubProcessError,
    loadFailed: chapterLoadFailed || pagination.status === "failed",
    settings,
    onUpdateSettings,
    chapterEntries,
    bookHighlights,
    spreadConfig,
    paginationConfig,
    pagination,
    jumpHistory,
    openedMovement: initialLocation?.openedMovement,
    opening: initialLocation?.handoff,
    sourceLoadWallClockMs,
    sourceLoadKind,
    currentPage,
    totalPages,
    currentChapterIndex,
    displayChapterIndex,
    chapterStartPages,
    getChapterBlocks,
    getChapterCanonicalText,
    resumeBackgroundLoad: resumeBackgroundChapterArtifacts,
  };
}
