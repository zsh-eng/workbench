import { EarlierProvider, EarlierTools, useEarlierInk } from "../earlier/Earlier";
import { useDebugEnabled } from "@/lib/debug-preference";
import { HighlightToolbarContainer } from "@/features/reader/shared/HighlightToolbarContainer";
import { useInputBehavior } from "@/features/reader/hooks/use-input-behavior";
import { useCompactWindow } from "@/hooks/use-compact-window";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { ChapterImageStage } from "./ChapterLightbox";
import { useDeviceClass } from "@workbench/elements/size-class";
import { useToast } from "@/hooks/use-toast";
import { IncomingJacketContext } from "./volume/arrival";
import { useContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { isInteractiveTapTarget } from "./hooks/use-touch-spread-tap-nav";
import { highlightNoteTarget } from "./note-locations";
import type { NoteTarget } from "@/types/note";
import type { AnnotationColor } from "@/lib/highlight-constants";
import { ReaderNotes } from "./ReaderNotes";
import { ReaderController } from "./ReaderController";
import { ReaderHeader } from "./ReaderHeader";
import { ReaderSheetHost } from "./ReaderSheetHost";
import { ReaderStateScreen } from "./ReaderStateScreen";
import { SpreadStage, type PageTurner } from "./SpreadStage";
import { PaperRow } from "./paper/PaperRow";
import { HighlightStyleGroup } from "./marker/HighlightStyle";
import { resolvePaper, usePaperPreference } from "./paper/paper-preference";
import { ReaderProgressPeek } from "./footer/ReaderProgressPeek";
import { ReaderFooter } from "./footer";
import { ReaderHistoryPageIndicator } from "./footer/ReaderHistoryPageIndicator";
import { RatingStars } from "@/components/BookRating";
import { ReadingPrompt } from "./ReadingPrompt";
import { ReaderChromeAccessory } from "./ReaderChromeAccessory";
import { NotesCapsule } from "./NotesIsland";
import { usePaginatedReaderLayout } from "./hooks/use-paginated-reader-layout";
import { PagesRow } from "./PagesRow";
import { FullscreenRow } from "./FullscreenRow";
import { leaveReadingFullscreen, resumeReadingFullscreen } from "./reading-fullscreen";
import { usePagesPreference } from "./pages-preference";
import { useResumeFullscreenOnTap } from "./hooks/use-resume-fullscreen-on-tap";
import { useReaderAnnotations, resolveHighlightCopyText } from "./hooks/use-reader-annotations";
import { useReaderChromeState } from "./hooks/use-reader-chrome-state";
import { useReaderDisplayReadiness } from "./hooks/use-reader-display-readiness";
import { useReadingPlaces, ReturnRibbon, SavedDevicePlace } from "./ReadingPlaces";
import {
  DisplayReadyCommitProbe,
  useReaderPerformanceTraceLifecycle,
  useReaderPerformanceTraceRoute,
} from "./hooks/use-reader-performance-trace";
import { useReaderSession } from "./hooks/use-reader-session";
import { useReaderStatusPrompt } from "./hooks/use-reader-status-prompt";
import { copyReaderPageDebugDump } from "./debug/copy-page-debug-dump";
import { DeferredEpubImageProvider } from "./shared/DeferredEpubImageProvider";
import type { ReaderFindRequest } from "./search/search-protocol";
import { ReaderSearchPanel } from "./search/ReaderSearchPanel";
import { ReaderSearchStepper } from "./search/ReaderSearchStepper";
import { useReaderBookSearch } from "./search/use-reader-book-search";
import type { ReaderLocation } from "./reader-location";
import { PageFurnitureProvider } from "./PageFurniture";
import { ReadingLayoutRow } from "./scroll/ReadingLayoutRow";
import { ScrollStage } from "./scroll/ScrollStage";
import { TablesRow } from "./TablesRow";
import { useSelectAcross } from "./scroll/use-select-across";
import { isReadingFontId } from "@/lib/reading-fonts";
import { useReaderScrollMode } from "./scroll/use-reader-scroll-mode";
import { useReaderSheetRequest } from "./hooks/use-reader-sheet-request";

export function Reader({ bookId }: { bookId: string }) {
  const debugEnabled = useDebugEnabled();
  const incoming = useContext(IncomingJacketContext);
  const jacket = incoming?.bookId === bookId ? incoming : undefined;
  const navigate = useNavigate();
  const route = useLocation();
  const [searchParams] = useSearchParams();
  // Freeze the opening intent for this mount. During a crossfade the router
  // can already point elsewhere, but this visit must still leave no writes.
  const [highlightId, setHighlightId] = useState(() => searchParams.get("highlight") ?? undefined);
  const [readerFind, setReaderFind] = useState<ReaderFindRequest | undefined>(
    () => route.state?.readerFind,
  );
  const [fromLibrarySearch] = useState(() => route.state?.fromLibrarySearch === true);
  const visiting = highlightId !== undefined || !!readerFind;
  const fromJournal = visiting && route.state?.fromJournal === true;
  const fromHighlights = visiting && route.state?.fromHighlights === true;
  function readFromHere() {
    const params = new URLSearchParams(searchParams);
    params.delete("highlight");
    setHighlightId(undefined);
    setReaderFind(undefined);
    // Preserve the live pagination session as the URL becomes a normal
    // reading link. A reload will open at the newly committed position.
    void navigate(
      { pathname: route.pathname, search: params.toString(), hash: route.hash },
      {
        replace: true,
        state: { adoptedHighlight: highlightId, fromLibrarySearch },
      },
    );
  }
  // `?font=` lays the book out in a reading font without saving it, for
  // checks and tests; Debug mode only.
  const fontParam = searchParams.get("font");
  const previewFontFamily = debugEnabled && isReadingFontId(fontParam) ? fontParam : null;
  // Jot on a phone is the keyboard dock. Debug mode only: `?jot=island` is
  // the composer it replaced, and `?keyboard=system` is for a test, which
  // has no on-screen keyboard to wait for.
  const jotDock =
    debugEnabled && searchParams.get("jot") === "island"
      ? false
      : debugEnabled && searchParams.get("keyboard") === "system"
        ? "system"
        : "auto";
  // Paper, in Debug mode only: the curl, grain and show-through.
  const paper = resolvePaper(debugEnabled, usePaperPreference(), searchParams);
  // Set while the curl turns pages, so a tap turns the page the same way.
  const pageTurnerRef = useRef<PageTurner | null>(null);
  const isMobile = useCompactWindow();
  const isTablet = useDeviceClass() === "tablet";
  const pagesPreference = usePagesPreference();
  const { settings: readerSettings } = useReaderSettings();
  const { toast, dismiss } = useToast();
  const [noteComposerPresent, setNoteComposerPresent] = useState(false);
  const [noteDraftPresent, setNoteDraftPresent] = useState(false);
  const [commentPosition, setCommentPosition] = useState({ top: 112, page: 1 });
  const [noteQuote, setNoteQuote] = useState<NoteTarget | null>(null);
  const [noteViewportHeight, setNoteViewportHeight] = useState<number | null>(null);
  const handleNotesActive = useCallback((active: boolean) => {
    setNoteViewportHeight(active ? window.innerHeight : null);
  }, []);

  const closeNotes = useCallback(() => handleNotesActive(false), [handleNotesActive]);

  // Full screen lasts while a book is open (reading-fullscreen.ts). Strict
  // Mode remounts the Reader in place, so leave it only off a book's route.
  useEffect(
    () => () => {
      if (!window.location.pathname.startsWith("/reader/")) leaveReadingFullscreen();
    },
    [],
  );

  const { state: chromeState, actions: chromeActions } = useReaderChromeState(isMobile);
  // The iOS Simulator reports the Mac's mouse, so a phone there reads as a
  // hover device: `?input=touch` reads it as the phone it stands for.
  // Debug mode only.
  const inputBehavior = useInputBehavior();
  const chromeInteractionMode =
    debugEnabled && searchParams.get("input") === "touch"
      ? "touch"
      : inputBehavior.chromeInteractionMode;
  useReaderPerformanceTraceRoute(bookId);

  const stageSlotRef = useRef<HTMLDivElement>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const [stageSlotElement, setStageSlotElement] = useState<HTMLDivElement | null>(null);
  const stageContentRef = useRef<HTMLDivElement>(null);

  const handleStageSlotRef = useCallback((node: HTMLDivElement | null) => {
    stageSlotRef.current = node;
    setStageSlotElement(node);
  }, []);
  useResumeFullscreenOnTap(stageSlotElement);

  const {
    resolvedSpreadColumns,
    stageViewport,
    stagePadding,
    topRailHeight,
    bottomRailHeight,
    columnGapPx,
    twoPages,
    isMeasured: isStageMeasured,
  } = usePaginatedReaderLayout({
    stageSlotElement,
    isMobile,
    isTablet,
    pages: pagesPreference,
    // The page's height follows the type and its title and number rows.
    type: {
      fontSizePx: readerSettings.fontSize,
      lineHeight: readerSettings.lineHeight,
      showNumbers: readerSettings.showPageNumbers,
      showTitles: readerSettings.showRunningTitles,
    },
  });
  const isReaderStageMeasured =
    isStageMeasured && stageSlotElement?.dataset.readerStageSlot === "content";

  // Scroll mode's place in the book; pages mode leaves it null.
  const [scrollLocation, setScrollLocation] = useState<ReaderLocation | null>(null);
  const {
    resources: sessionResources,
    state: sessionState,
    actions: sessionActions,
  } = useReaderSession({
    bookId,
    highlightId,
    readerFind,
    viewport: stageViewport,
    spreadColumns: resolvedSpreadColumns,
    layoutReady: isReaderStageMeasured,
    scrollLocation,
    previewFontFamily,
  });
  // A browser history entry may refer to a file that has been replaced.
  if (
    readerFind?.sourceFileId &&
    sessionState.book &&
    sessionState.book.sourceFileId !== readerFind.sourceFileId
  )
    setReaderFind(undefined);
  const resumeBackgroundLoad = sessionActions.resumeBackgroundLoad;
  const endHistoryGroup = sessionActions.endHistoryGroup;
  useEffect(() => {
    endHistoryGroup();
  }, [chromeState.activeReaderSheet, endHistoryGroup]);

  const { displayReady, settledPaintReady } = useReaderDisplayReadiness({
    bookId,
    contentReady: isReaderStageMeasured && sessionState.status === "ready",
    stageContentRef,
  });
  // The chrome shows before the Reader takes taps; a tool tapped then opens
  // once it does.
  const { requested: requestedSheet, requestSheet } = useReaderSheetRequest({
    bookId,
    ready: displayReady,
    openSheet: chromeActions.openReaderSheet,
  });

  // The chapter column serves both cross-page selections and continuous reading.
  const selectionHandedOver = useRef<() => void>(() => {});
  const scrollMode = useReaderScrollMode({
    bookId,
    temporary: visiting,
    layoutEnabled: true,
    touch: chromeInteractionMode === "touch",
    ready: displayReady,
    spread: sessionState.pagination.spread,
    spreadWindow: sessionState.pagination.spreadWindow,
    column: sessionState.pagination.scrollColumn,
    chapterEntries: sessionState.chapters.entries,
    chapterStartPages: sessionState.navigation.chapterStartPages,
    // The engine's count grows while the book paginates; the navigation
    // total would echo scroll mode's own report back.
    totalPages: sessionState.pagination.spread?.totalPages ?? 0,
    chapterAccess: sessionResources.chapterAccess,
    setScrollChapter: sessionActions.setScrollChapter,
    goToAnchor: sessionActions.goToAnchor,
    goToChapter: sessionActions.goToChapter,
    stageContentRef,
    onLocationChange: setScrollLocation,
    onSelectionHandedOver: () => selectionHandedOver.current(),
  });

  // Keep the toast on screen as the reader moves. Switch back at the
  // current passage, even if the starting page has since changed.
  const setMode = useRef(scrollMode.setMode);
  useLayoutEffect(() => {
    setMode.current = scrollMode.setMode;
  }, [scrollMode.setMode]);
  useEffect(() => {
    if (!scrollMode.pulledToScroll) return;
    const id = "reader-pull";
    toast({
      id,
      message: "Switched to Scroll",
      duration: 6000,
      action: {
        label: "Switch back",
        onClick: () => setMode.current("pages", { undoPull: true }),
      },
    });
    return () => dismiss(id);
  }, [scrollMode.pulledToScroll, toast, dismiss]);

  const { target: earlier, open: openEarlier } = useEarlierInk(
    bookId,
    sessionState.book?.sourceFileId,
    sessionState.highlights,
    highlightId,
    sessionActions.createHighlight,
  );
  const {
    state: annotationState,
    activeHighlight,
    activeHighlightData,
    isCreatingHighlight,
    creationPosition,
    readSelectionCopyText,
    activeHighlightCopyText,
    selectColor,
    closeCreation,
    clearActiveHighlight,
    captureSelectionNote,
    resolveSelectionRange,
    refreshSelection,
  } = useReaderAnnotations({
    bookId,
    // In scroll mode the column is the selectable surface.
    spread: scrollMode.selectionSpread ?? sessionState.pagination.spread,
    stageContentRef: scrollMode.annotationContainerRef,
    chapterEntries: sessionState.chapters.entries,
    fontConfig: sessionState.pagination.paginationConfig.fontConfig,
    publisherBookStylingEnabled:
      sessionState.pagination.paginationConfig.publisherBookStylingEnabled ?? false,
    chapterAccess: sessionResources.chapterAccess,
    highlights: sessionState.highlights,
    onEarlierClick: openEarlier,
    onCreateHighlight: sessionActions.createHighlight,
  });

  // A page selection that a page break cuts can carry on across it.
  const selectAcross = useSelectAcross({
    enabled: chromeState.activeReaderSheet === null && displayReady,
    isMobile,
    scrollMode,
    stageContentRef,
    spread: sessionState.pagination.spread,
    chapterAccess: sessionResources.chapterAccess,
    fontConfig: sessionState.pagination.paginationConfig.fontConfig,
    publisherBookStylingEnabled:
      sessionState.pagination.paginationConfig.publisherBookStylingEnabled ?? false,
    annotation: {
      kind: annotationState.kind,
      resolveSelectionRange,
    },
    notesActive: noteViewportHeight !== null || noteComposerPresent,
  });
  useLayoutEffect(() => {
    selectionHandedOver.current = refreshSelection;
  }, [refreshSelection]);

  const searchOpen = chromeState.activeReaderSheet === "search";
  // Debug mode only: `?search=` steps to the nearest match, for checks and
  // tests.
  const { search, focusRequest: searchFocusRequest } = useReaderBookSearch({
    bookId,
    session: {
      resources: sessionResources,
      state: sessionState,
      actions: sessionActions,
    },
    open: searchOpen,
    displayReady,
    settledPaintReady,
    idea: !readerFind && debugEnabled ? searchParams.get("search") : null,
    request: readerFind,
    marks: {
      containerRef: scrollMode.annotationContainerRef,
      contentKey: scrollMode.renderedRows,
    },
    onOpen: () => chromeActions.openReaderSheet("search"),
  });
  const searchActiveIndex = search.state.activeIndex;

  const places = useReadingPlaces({
    state: sessionState,
    actions: sessionActions,
    locate: sessionResources.locateAnchors,
    // A Library passage opens at the match, even if another device
    // has a newer checkpoint. Offering to undo a resume is misleading.
    enabled: !visiting && settledPaintReady,
    scrolling: !!scrollLocation,
  });
  useReaderPerformanceTraceLifecycle({
    bookId,
    book: sessionState.book,
    status: sessionState.status,
    paginationStatus: sessionState.pagination.status,
    displayReady,
    settledPaintReady,
    chapterCount: sessionState.chapters.entries.length,
    viewport: stageViewport,
    spreadColumns: resolvedSpreadColumns,
    settings: sessionState.settings,
  });
  useEffect(() => {
    if (!settledPaintReady) return;
    resumeBackgroundLoad();
  }, [resumeBackgroundLoad, settledPaintReady]);
  const statusPrompt = useReaderStatusPrompt({
    bookId: visiting ? undefined : bookId,
    inlineReceipt: isMobile,
    surface:
      !places.visible &&
      searchActiveIndex === null &&
      !chromeState.activeReaderSheet &&
      !scrollMode.selectionVisit &&
      annotationState.kind !== "active" &&
      !noteComposerPresent &&
      !isCreatingHighlight &&
      !activeHighlightData
        ? {
            spread: sessionState.pagination.spread,
            scroll: scrollLocation,
            column: sessionState.pagination.scrollColumn,
          }
        : undefined,
    isReady: displayReady,
    // Only the complete page map can identify the actual end of the book.
    isLastPage:
      sessionState.pagination.status === "ready" &&
      sessionState.navigation.totalPages > 0 &&
      sessionState.navigation.currentPage + resolvedSpreadColumns - 1 >=
        sessionState.navigation.totalPages,
  });

  if (sessionState.status === "not-found" || !bookId) {
    return (
      <ReaderStateScreen
        title="Book not found"
        action={{ label: "Back to Library", onClick: () => navigate("/") }}
      />
    );
  }

  if (sessionState.status === "file-error") {
    return (
      <ReaderStateScreen
        title="Book file unavailable"
        message="This book isn’t on this device yet. Connect to the internet to download it, or go back to the Library."
        action={{ label: "Back to Library", onClick: () => navigate("/") }}
      />
    );
  }

  if (sessionState.status === "error") {
    return (
      <ReaderStateScreen
        title="This book couldn’t open"
        message="Something went wrong while opening it on this device. Nothing was changed, and your place is kept."
        action={{ label: "Try again", onClick: () => window.location.reload() }}
      />
    );
  }

  if (!sessionState.book) {
    return (
      <div className="relative h-dvh overflow-hidden overscroll-none bg-background">
        <div
          ref={handleStageSlotRef}
          data-reader-stage-slot="measurement"
          aria-hidden="true"
          className="invisible absolute"
          style={{
            top: "env(safe-area-inset-top)",
            left: "env(safe-area-inset-left)",
            right: "env(safe-area-inset-right)",
            bottom: "max(env(safe-area-inset-bottom), 0.625rem)",
          }}
        />
      </div>
    );
  }

  const book = sessionState.book;
  const showLoadingChrome = !displayReady && !jacket;
  const incomingJacket = statusPrompt && !places.visible ? jacket : undefined;
  const currentChapterEntry =
    sessionState.chapters.entries[
      sessionState.navigation.displayChapterIndex ?? sessionState.navigation.currentChapterIndex
    ] ?? sessionState.chapters.entries[sessionState.navigation.currentChapterIndex];
  const isReaderInteractionSuppressed = chromeState.activeReaderSheet !== null || !displayReady;
  // A highlight or note from a selection cut by a page break can also
  // cover the rest of its sentence.
  // An earlier passage is a preselected range. Use the same toolbar and
  // actions as a fresh selection without writing through to the source.
  const selectionPosition = earlier?.ink ?? creationPosition;
  const selectionText = earlier
    ? () =>
        resolveHighlightCopyText(
          earlier.passage.highlight,
          sessionState.chapters.entries,
          sessionResources.chapterAccess,
        )
    : readSelectionCopyText;
  const dismissSelection = earlier?.close ?? closeCreation;
  const showingSelection = !!earlier || (isCreatingHighlight && !scrollMode.handingOver);
  const highlightSelection = (color: AnnotationColor) => {
    if (earlier) return earlier.choose(color);
    selectAcross.keep();
    return selectColor(color);
  };
  const captureSelectionTarget = () => {
    if (earlier) return earlier.passage.highlight;
    selectAcross.keep();
    return captureSelectionNote();
  };
  // The annotation panel owns the mobile bottom edge, including before focus
  // and while its notebook is open. Reading controls must not compete with it.
  const mobileAnnotationVisible =
    isMobile &&
    Boolean(
      scrollMode.selectionVisit ||
      isCreatingHighlight ||
      activeHighlightData ||
      earlier ||
      noteViewportHeight !== null ||
      noteComposerPresent ||
      chromeState.activeReaderSheet === "notes",
    );
  const shouldPrepareSwipePages = chromeInteractionMode === "touch" && displayReady;
  const swipeNavigationEnabled = shouldPrepareSwipePages && !isReaderInteractionSuppressed;
  const handleCopyDebugDump = () =>
    copyReaderPageDebugDump(
      {
        book,
        settings: sessionState.settings,
        spread: sessionState.pagination.spread,
        paginationConfig: sessionState.pagination.paginationConfig,
        spreadConfig: sessionState.pagination.spreadConfig,
        layout: {
          viewport: stageViewport,
          spreadColumns: resolvedSpreadColumns,
          columnGapPx,
          paddingTopPx: stagePadding.paddingTop,
          paddingBottomPx: stagePadding.paddingBottom,
          paddingLeftPx: stagePadding.paddingX,
          paddingRightPx: stagePadding.paddingX,
        },
        stageSlotElement: stageSlotRef.current,
        stageContentElement: stageContentRef.current,
        chapterEntries: sessionState.chapters.entries,
        getBlocks: sessionResources.chapterAccess.getBlocks,
      },
      toast,
    );

  return (
    // The Reader never scrolls as a whole: `overflow-clip`, unlike hidden,
    // makes no scroll container, so bringing a sliding header, a hidden
    // footer or a focused control into view can't shift the page.
    <div
      data-reader-root=""
      data-reader-ready={displayReady ? bookId : undefined}
      className="relative h-dvh overflow-clip overscroll-none bg-background"
    >
      {displayReady && (
        <DisplayReadyCommitProbe
          key={bookId}
          paginationStatus={sessionState.pagination.status}
          readerStatus={sessionState.status}
        />
      )}
      <EarlierProvider
        activeId={earlier?.ink.id ?? activeHighlightData?.id}
        bookId={bookId}
        file={book.sourceFileId}
        native={sessionState.highlights}
        visit={highlightId}
      >
        <ReaderController
          onNextPage={() => {
            if (!pageTurnerRef.current?.("next")) sessionActions.nextSpread();
          }}
          onPrevPage={() => {
            if (!pageTurnerRef.current?.("previous")) sessionActions.prevSpread();
          }}
          canGoPrev={sessionState.navigation.canGoPrev}
          canGoNext={sessionState.navigation.canGoNext}
          chromeInteractionMode={chromeInteractionMode}
          isChromeSuppressed={isReaderInteractionSuppressed}
          scrollMode={scrollMode.scrollGestures}
          pull={scrollMode.pull}
          onDismissSelection={isCreatingHighlight ? closeCreation : undefined}
          onDismissContentTap={
            noteViewportHeight === null &&
            !(isMobile && (isCreatingHighlight || activeHighlightData || earlier))
              ? undefined
              : () => {
                  closeNotes();
                  dismissSelection();
                  clearActiveHighlight();
                }
          }
          containerRef={stageSlotRef}
          topRailHeight={topRailHeight}
          bottomRailHeight={bottomRailHeight}
        >
          {({
            chromeVisible,
            progressPeek,
            showHoverRails,
            topRailProps,
            bottomRailProps,
            chromeSurfaceProps,
            showChrome,
            hideChrome,
          }) => (
            <div
              className="relative h-dvh overflow-clip font-sans text-foreground"
              style={noteViewportHeight === null ? undefined : { height: noteViewportHeight }}
            >
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute inset-x-0 top-0 h-40" />
                <div className="absolute inset-x-6 bottom-0 h-56 rounded-t-[3rem]" />
              </div>
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 bg-background"
                style={{ height: "env(safe-area-inset-bottom)" }}
                aria-hidden="true"
              />

              {displayReady && showHoverRails && (
                <>
                  {/* Hover rails live in the existing top/bottom non-reading bands. */}
                  <div
                    {...topRailProps}
                    className="absolute inset-x-0 z-[15]"
                    style={{
                      ...topRailProps.style,
                      top: "env(safe-area-inset-top)",
                    }}
                  />
                  <div
                    {...bottomRailProps}
                    className="absolute inset-x-0 z-[15]"
                    style={{
                      ...bottomRailProps.style,
                      bottom: "max(env(safe-area-inset-bottom), 0.625rem)",
                    }}
                  />
                </>
              )}

              {/* Reading container — offset by safe-area insets so clientHeight is safe-area-adjusted */}
              <DeferredEpubImageProvider key={bookId} bookId={bookId}>
                <ChapterImageStage
                  chapters={sessionResources.chapterAccess}
                  onClickCapture={(event) => {
                    if (
                      noteViewportHeight === null ||
                      event.defaultPrevented ||
                      isInteractiveTapTarget(event.target)
                    )
                      return;
                    if (
                      "pointerType" in event.nativeEvent &&
                      event.nativeEvent.pointerType === "touch"
                    )
                      return;
                    if (window.getSelection()?.toString()) return;
                    event.preventDefault();
                    closeNotes();
                  }}
                  ref={handleStageSlotRef}
                  data-reader-stage-slot="content"
                  className="absolute z-10"
                  style={{
                    // Full screen can put a camera cutout at any edge.
                    top: "env(safe-area-inset-top)",
                    left: "env(safe-area-inset-left)",
                    right: "env(safe-area-inset-right)",
                    bottom: "max(env(safe-area-inset-bottom), 0.625rem)",
                    // Both drag axes belong to the Reader; preserve native pinch zoom.
                    // Scroll mode gives the vertical axis back to the browser.
                    touchAction: scrollMode.scrollGestures
                      ? "pan-y pinch-zoom"
                      : chromeInteractionMode === "touch"
                        ? "pinch-zoom"
                        : "auto",
                  }}
                >
                  {scrollMode.showSpreadStage && (
                    <PageFurnitureProvider
                      book={book}
                      isTablet={isTablet}
                      showTitles={sessionState.settings.showRunningTitles}
                      showNumbers={sessionState.settings.showPageNumbers}
                      // Numbers settle once every chapter is counted.
                      numbersReady={
                        sessionState.pagination.status === "ready" && !selectAcross.hideFolio
                      }
                    >
                      <div
                        className="absolute inset-0"
                        style={{
                          // Over the column for a scrubber preview or a jump.
                          zIndex: scrollMode.spreadAboveStage ? 4 : undefined,
                          // Reopening in scroll mode: no page flash first.
                          visibility: scrollMode.hideSpreadStage ? "hidden" : undefined,
                        }}
                      >
                        <SpreadStage
                          spread={sessionState.pagination.spread}
                          previousSpread={sessionState.pagination.spreadWindow?.previous}
                          nextSpread={sessionState.pagination.spreadWindow?.next}
                          spreadConfig={sessionState.pagination.spreadConfig}
                          columnSpacingPx={columnGapPx}
                          paginationConfig={sessionState.pagination.paginationConfig}
                          stageContentRef={stageContentRef}
                          onLinkActivate={sessionActions.openInternalHref}
                          disableAnimations={!sessionState.settings.pageAnimationsEnabled}
                          renderAdjacentSpreads={shouldPrepareSwipePages}
                          swipeEnabled={swipeNavigationEnabled}
                          onSwipeStart={hideChrome}
                          onSwipeSettled={resumeReadingFullscreen}
                          onSwipeNext={sessionActions.nextSpread}
                          onSwipePrevious={sessionActions.prevSpread}
                          pageTurn={paper.pageTurn}
                          paper={paper.grain}
                          ink={paper.ink}
                          nib={paper.nib}
                          mark={paper.mark}
                          grip={paper.grip}
                          bookBlock={paper.bookBlock}
                          showThrough={paper.showThrough}
                          haptics={paper.haptics}
                          sound={paper.sound}
                          turnRef={pageTurnerRef}
                          paddingTopPx={stagePadding.paddingTop}
                          paddingBottomPx={stagePadding.paddingBottom}
                          paddingLeftPx={stagePadding.paddingX}
                          paddingRightPx={stagePadding.paddingX}
                        />
                      </div>
                    </PageFurnitureProvider>
                  )}
                  {scrollMode.stage && (
                    <ScrollStage
                      key={scrollMode.stageKey}
                      {...scrollMode.stage}
                      nib={paper.nib}
                      mark={paper.mark}
                      baseFontSize={sessionState.pagination.paginationConfig.fontConfig.baseSizePx}
                      bodyLineHeight={Math.round(
                        sessionState.pagination.paginationConfig.layoutTheme.baseFontSizePx *
                          sessionState.pagination.paginationConfig.layoutTheme.lineHeightFactor,
                      )}
                      paddingTopPx={stagePadding.paddingTop}
                      paddingLeftPx={stagePadding.paddingX}
                      paddingRightPx={stagePadding.paddingX}
                      onScrollDirection={(direction) => {
                        if (direction === "down") hideChrome();
                        else showChrome();
                      }}
                      onSnapStart={hideChrome}
                      onLinkActivate={sessionActions.openInternalHref}
                      // A phone's header and footer cover the stage's
                      // soft edges while they show.
                      chromeVisible={isMobile && noteViewportHeight === null && chromeVisible}
                    />
                  )}
                </ChapterImageStage>
              </DeferredEpubImageProvider>

              <ReturnRibbon
                key={sessionState.trail.jumps}
                ribbon={places.ribbon}
                covered={
                  !settledPaintReady ||
                  visiting ||
                  chromeVisible ||
                  places.visible ||
                  places.preview ||
                  !!statusPrompt?.onUndo ||
                  searchActiveIndex !== null ||
                  isReaderInteractionSuppressed ||
                  mobileAnnotationVisible ||
                  !!chromeState.activeReaderSheet ||
                  annotationState.kind === "active" ||
                  noteComposerPresent ||
                  !!activeHighlightData
                }
              />
              <ReaderHeader
                earlierTools={<EarlierTools bookId={bookId} />}
                accessory={
                  !isReaderInteractionSuppressed &&
                  !mobileAnnotationVisible &&
                  !(isMobile && annotationState.kind === "active") &&
                  (searchActiveIndex !== null ? (
                    <ReaderSearchStepper
                      floating={isMobile}
                      index={searchActiveIndex}
                      total={search.state.results.length}
                      truncated={search.state.truncated}
                      // Keep the controls visible while previewing matches.
                      onPrevious={() => {
                        search.previous();
                        if (chromeInteractionMode === "touch") showChrome();
                      }}
                      onNext={() => {
                        search.next();
                        if (chromeInteractionMode === "touch") showChrome();
                      }}
                      onShowResults={() => chromeActions.openReaderSheet("search")}
                      onClose={search.exit}
                    />
                  ) : visiting ? (
                    chromeVisible &&
                    (sessionState.pagination.spread?.intent.kind !== "preview" ||
                      (readerFind &&
                        sessionState.pagination.spread.intent.source === "search")) && (
                      <button
                        type="button"
                        onClick={readFromHere}
                        className="h-10 rounded-full bg-secondary px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-muted md:h-9"
                      >
                        Read from here
                      </button>
                    )
                  ) : (
                    !isMobile &&
                    !places.visible &&
                    statusPrompt &&
                    !statusPrompt.onUndo && (
                      <ReaderChromeAccessory
                        kind="reading"
                        placement="header"
                        prompt={statusPrompt}
                      />
                    )
                  ))
                }
                chromeVisible={noteViewportHeight === null && (showLoadingChrome || chromeVisible)}
                chromeSurfaceProps={chromeSurfaceProps}
                bookTitle={book.title}
                isMobile={isMobile}
                backLabel={fromJournal ? "Journal" : fromHighlights ? "Highlights" : "Library"}
                onBackToLibrary={() =>
                  fromJournal || fromHighlights || fromLibrarySearch ? navigate(-1) : navigate("/")
                }
                isMenuOpen={chromeState.activeReaderSheet !== null}
                onOpenMenu={() => requestSheet("tools")}
                onFind={() => requestSheet("search")}
                toolsTriggerRef={toolsTriggerRef}
              />

              <ReaderProgressPeek
                {...progressPeek}
                bookId={book.id}
                currentPage={sessionState.navigation.currentPage}
                totalPages={sessionState.navigation.totalPages}
                currentChapterIndex={sessionState.navigation.currentChapterIndex}
                currentChapterEndIndex={
                  sessionState.pagination.spread?.chapterIndexEnd ??
                  sessionState.navigation.currentChapterIndex
                }
                displayChapterIndex={sessionState.navigation.displayChapterIndex}
                chapterEntries={sessionState.chapters.entries}
                chapterStartPages={sessionState.navigation.chapterStartPages}
                available={
                  displayReady &&
                  sessionState.pagination.status === "ready" &&
                  sessionState.settings.showPageNumbers &&
                  !chromeVisible &&
                  !mobileAnnotationVisible &&
                  !isReaderInteractionSuppressed &&
                  noteViewportHeight === null
                }
              />

              {/* The arriving jacket owns the bottom edge during the first layout. */}
              <ReaderFooter
                receivingJacket={!!incomingJacket}
                suppressed={mobileAnnotationVisible}
                pageStep={resolvedSpreadColumns}
                pageIndicator={
                  <ReaderHistoryPageIndicator
                    key={book.id}
                    state={sessionState}
                    locateAnchors={sessionResources.locateAnchors}
                    onSelect={sessionActions.selectHistoryVisit}
                    onPreview={sessionActions.previewHistoryVisit}
                    onRestore={sessionActions.restoreHistoryVisit}
                    onExpandedChange={sessionActions.setHistoryExpanded}
                  />
                }
                isMobile={isMobile}
                chromeVisible={noteViewportHeight === null && (showLoadingChrome || chromeVisible)}
                chromeSurfaceProps={chromeSurfaceProps}
                isContentsOpen={chromeState.activeReaderSheet === "contents"}
                isContentsRequested={requestedSheet === "contents"}
                currentPage={sessionState.navigation.currentPage}
                progressLabel={
                  scrollMode.progressLabel && (
                    <p
                      data-testid="reader-scroll-progress"
                      className="-mt-0.5 pb-1 text-center text-[9px] font-numeric font-medium uppercase tracking-[0.14em] text-muted-foreground/80 tabular-nums"
                    >
                      {scrollMode.progressLabel}
                    </p>
                  )
                }
                totalPages={sessionState.navigation.totalPages}
                currentChapterIndex={sessionState.navigation.currentChapterIndex}
                currentChapterEndIndex={
                  sessionState.pagination.spread?.chapterIndexEnd ??
                  sessionState.navigation.currentChapterIndex
                }
                displayChapterIndex={sessionState.navigation.displayChapterIndex}
                chapterEntries={sessionState.chapters.entries}
                chapterStartPages={sessionState.navigation.chapterStartPages}
                onScrubPreview={sessionActions.previewPage}
                onScrubCommit={sessionActions.commitPage}
                onGoToChapter={sessionActions.goToChapter}
                onPrevChapter={sessionActions.goToPreviousChapter}
                onOpenContents={() => requestSheet("contents")}
                isLoading={!displayReady || sessionState.pagination.status !== "ready"}
                hoverChrome={showHoverRails}
                prompt={
                  searchActiveIndex === null &&
                  !isReaderInteractionSuppressed &&
                  !(isMobile && annotationState.kind === "active") &&
                  !places.visible &&
                  (places.available &&
                  chromeVisible &&
                  sessionState.historyPresentation.expanded &&
                  !places.preview ? (
                    <SavedDevicePlace place={places.available} />
                  ) : statusPrompt &&
                    (isMobile || statusPrompt.onUndo) &&
                    (chromeVisible || !places.ribbon || statusPrompt.onUndo) ? (
                    <ReadingPrompt
                      jacket={incomingJacket}
                      key={`${book.id}:${statusPrompt.targetStatus}`}
                      title={book.title}
                      book={book}
                      highlights={sessionState.highlights}
                      prompt={statusPrompt}
                      rating={<RatingStars bookId={book.id} layout="prompt" />}
                      onLibrary={() => navigate("/")}
                    />
                  ) : null)
                }
                noteAccessory={
                  isMobile && (
                    <NotesCapsule
                      bookId={book.id}
                      highlights={sessionState.highlights}
                      draft={noteDraftPresent}
                      disabled={!displayReady || sessionState.pagination.status !== "ready"}
                      onJot={() => handleNotesActive(true)}
                      // The same Notebook as Reader tools → Notebook.
                      onOpenNotebook={() => chromeActions.openReaderSheet("notes")}
                    />
                  )
                }
                showPageNumbers={sessionState.settings.showPageNumbers}
              />

              {displayReady && (
                <>
                  {selectAcross.overlay}
                  <ReaderNotes
                    key={bookId}
                    bookId={bookId}
                    mobileAnnotation={
                      isMobile && (showingSelection || activeHighlightData)
                        ? {
                            identity: earlier?.ink ?? annotationState,
                            dock: earlier ? "bottom" : selectAcross.islandDock,
                            highlightId: activeHighlightData?.id,
                            copyText: activeHighlightData
                              ? () => activeHighlightCopyText
                              : selectionText,
                            tools: (
                              <HighlightToolbarContainer
                                placement="island"
                                bookId={bookId}
                                highlights={sessionState.highlights}
                                isCreatingHighlight={showingSelection}
                                creationPosition={selectionPosition}
                                creationCopyText={selectionText}
                                onCreateColorSelect={(color) => {
                                  const highlight = highlightSelection(color);
                                  if (highlight && noteViewportHeight !== null)
                                    setNoteQuote(highlightNoteTarget(highlight, true));
                                }}
                                onHighlightChange={(highlight) => {
                                  if (noteViewportHeight !== null)
                                    setNoteQuote(highlightNoteTarget(highlight, true));
                                }}
                                onCreateClose={dismissSelection}
                                activeHighlight={activeHighlight}
                                onEditClose={clearActiveHighlight}
                              />
                            ),
                            captureTarget: () => {
                              const highlight = activeHighlightData ?? captureSelectionTarget();
                              return highlight
                                ? highlightNoteTarget(highlight, Boolean(activeHighlightData))
                                : null;
                            },
                            close: () => {
                              dismissSelection();
                              clearActiveHighlight();
                            },
                          }
                        : undefined
                    }
                    highlights={sessionState.highlights}
                    onVisitHighlight={sessionActions.goToHighlight}
                    chapters={sessionState.chapters.entries}
                    chapterAccess={sessionResources.chapterAccess}
                    pagination={
                      // Notes capture and place against what the view shows.
                      scrollMode.viewSpread
                        ? {
                            ...sessionState.pagination,
                            spread: scrollMode.viewSpread,
                          }
                        : sessionState.pagination
                    }
                    locateAnchors={sessionResources.locateAnchors}
                    open={noteViewportHeight !== null || chromeState.activeReaderSheet === "notes"}
                    currentChapterIndex={sessionState.navigation.currentChapterIndex}
                    location={{
                      page: scrollMode.visiblePages?.first ?? sessionState.navigation.currentPage,
                      chapter: currentChapterEntry?.title ?? "Current chapter",
                    }}
                    notebook={chromeState.activeReaderSheet === "notes"}
                    setNotebook={(nextOpen) => {
                      if (nextOpen) chromeActions.openReaderSheet("notes");
                      else if (chromeState.activeReaderSheet === "notes")
                        chromeActions.closeReaderSheet();
                    }}
                    embeddedNotebook={isMobile && chromeState.activeReaderSheet === "notes"}
                    jotDock={isMobile && jotDock}
                    desktop={!isMobile}
                    commentPosition={commentPosition}
                    quote={noteQuote}
                    onClearQuote={() => setNoteQuote(null)}
                    onActiveChange={handleNotesActive}
                    onMobileComposerPresenceChange={setNoteComposerPresent}
                    onDraftPresenceChange={setNoteDraftPresent}
                    onReturnToReading={hideChrome}
                    margin={{
                      // Scroll mode centres one page-wide column, so a spread
                      // layout leaves it the wider margins.
                      width:
                        scrollMode.mode === "scroll"
                          ? stagePadding.paddingX +
                            ((resolvedSpreadColumns - 1) * (stageViewport.width + columnGapPx)) / 2
                          : stagePadding.paddingX,
                      enabled: !isMobile && !isReaderInteractionSuppressed,
                      // In scroll mode notes move with their passages.
                      follow: scrollMode.mode === "scroll",
                      location: {
                        page:
                          scrollMode.visiblePages?.last ??
                          Math.min(
                            sessionState.navigation.totalPages,
                            sessionState.navigation.currentPage + resolvedSpreadColumns - 1,
                          ),
                        chapter:
                          sessionState.chapters.entries[
                            sessionState.pagination.spread?.chapterIndexEnd ??
                              sessionState.navigation.currentChapterIndex
                          ]?.title ?? "Current chapter",
                      },
                    }}
                    onVisit={sessionActions.goToNotePage}
                  >
                    {(notesPanel) => (
                      <ReaderSheetHost
                        isMobile={isMobile}
                        activeSheet={chromeState.activeReaderSheet}
                        onOpenSheet={chromeActions.openReaderSheet}
                        onCloseSheet={chromeActions.closeReaderSheet}
                        toolsTriggerRef={toolsTriggerRef}
                        book={book}
                        // Numbers settle once every chapter is counted.
                        pages={
                          sessionState.pagination.status === "ready" &&
                          sessionState.navigation.totalPages > 0
                            ? {
                                current: sessionState.navigation.currentPage,
                                total: sessionState.navigation.totalPages,
                              }
                            : null
                        }
                        settings={sessionState.settings}
                        onUpdateSettings={sessionActions.updateSettings}
                        toc={book.toc}
                        chapterEntries={sessionState.chapters.entries}
                        chapterStartPages={sessionState.navigation.chapterStartPages}
                        currentChapterHref={currentChapterEntry?.href ?? ""}
                        onNavigateToHref={sessionActions.openTocHref}
                        notesPanel={notesPanel}
                        searchPanel={
                          <ReaderSearchPanel
                            search={search}
                            isOpen={searchOpen}
                            autoFocus={isMobile ? "when-empty" : "always"}
                            focusRequest={searchFocusRequest}
                            // The tools can cover the match. The chrome
                            // stays, and with it the way back.
                            onResultOpened={chromeActions.closeReaderSheet}
                            inSheetBar={isMobile}
                            className={isMobile ? undefined : "h-full"}
                          />
                        }
                        onCopyDebugDump={
                          debugEnabled ? () => void handleCopyDebugDump() : undefined
                        }
                        layoutControl={
                          <>
                            <ReadingLayoutRow
                              value={scrollMode.preferredMode}
                              disabled={scrollMode.switchDisabled}
                              onChange={(next) => {
                                // The sheet closes while the layout changes
                                // behind it.
                                chromeActions.closeReaderSheet();
                                scrollMode.setMode(next);
                              }}
                            />
                            {scrollMode.preferredMode === "pages" && !isMobile && (
                              <PagesRow twoPages={twoPages} />
                            )}
                            <FullscreenRow />
                            {debugEnabled && <PaperRow />}
                            {debugEnabled && <TablesRow />}
                          </>
                        }
                        paperControl={<HighlightStyleGroup compact />}
                      />
                    )}
                  </ReaderNotes>

                  {!isMobile && (
                    <HighlightToolbarContainer
                      placement={isTablet ? "rail" : "floating"}
                      bookId={bookId}
                      highlights={sessionState.highlights}
                      isCreatingHighlight={showingSelection}
                      creationPosition={selectionPosition}
                      creationCopyText={selectionText}
                      activeHighlightCopyText={activeHighlightCopyText}
                      onCreateColorSelect={highlightSelection}
                      onCreateClose={dismissSelection}
                      activeHighlight={annotationState.kind === "active" ? activeHighlight : null}
                      onEditClose={clearActiveHighlight}
                      onCreateNoteSubmit={undefined}
                      onAddSelectionNote={() => {
                        const note = captureSelectionTarget();
                        if (!note) return;
                        setNoteQuote(highlightNoteTarget(note, false));
                        setCommentPosition({
                          top: selectionPosition.y,
                          page: sessionState.navigation.currentPage,
                        });
                        dismissSelection();
                        handleNotesActive(true);
                      }}
                      onAddHighlightNote={(highlight) => {
                        setCommentPosition({
                          top: activeHighlight?.position.y ?? 112,
                          page: sessionState.navigation.currentPage,
                        });
                        setNoteQuote(highlightNoteTarget(highlight, true));
                        clearActiveHighlight();
                        handleNotesActive(true);
                      }}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </ReaderController>
      </EarlierProvider>
    </div>
  );
}
