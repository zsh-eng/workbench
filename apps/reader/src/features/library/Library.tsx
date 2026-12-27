import { readerPath } from "@/lib/book-url";
import { useAppShellReady } from "@/components/AppShell";
import { RatingStars } from "@/components/BookRating";
import { DetentSheet } from "@/components/ui/detent-sheet";
import { AddBookIcon } from "@/components/AddBookIcon";
import {
  APP_CONTENT_TOP,
  APP_HEADER_BUTTON,
  APP_HEADER_GAP,
  APP_HEADER_ICON,
  APP_HEADER_PRIMARY,
  APP_PAGE_FRAME,
} from "@/components/app-header-styles";
import { PlaceHeader, usePlaceSearch } from "@/components/PlaceHeader";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { prefetchReaderBook } from "@/features/reader/data/reader-cache/prefetch";
import { ensureEpubPreparationReady } from "@/hooks/use-epub-processor";
import { preloadReader } from "@/features/reader/load-reader";
import { Home } from "@/features/home/Home";
import { EmptyLibrary } from "./EmptyLibrary";
import { useAuth } from "@/hooks/use-auth";
import { useArrivalPlaces } from "@/features/arrivals/arrival-store";
import { useBooksWithStatuses } from "@/hooks/use-books-with-statuses";
import { useLibraryCoverUrls } from "@/hooks/use-library-cover-urls";
import { useLocalBookPreparationRepair } from "@/hooks/use-local-book-preparation-repair";
import { useDebugEnabled } from "@/lib/debug-preference";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { useSync } from "@/hooks/use-sync";
import { files } from "@/lib/files";
import { syncService } from "@/lib/sync-service";
import { useSyncStatus } from "@zsh-eng/local-sync/react";
import { useToast } from "@/hooks/use-toast";
import type { Book } from "@/lib/db";
import { compareBooksByLastReadDesc } from "@/lib/library-sort";
import { MOTION } from "@/lib/motion";
import { warmPaginationWorker } from "@/lib/pagination-v2/worker/pagination-worker-service";
import { warmPlaces } from "@/hooks/place-queries";
import { whenIdle } from "@/lib/prefetch";
import { getReadingFont } from "@/lib/reading-fonts";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
} from "react";
import { useViewParams } from "@/hooks/use-view-params";
import { useNavigate } from "react-router-dom";
import { installCoverHover } from "./cover-hover";
import { BookCover, BookRow, BookTile, ReadingShelf, ShelfBook } from "./LibraryBooks";
import {
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  matchesFilter,
  matchesSearch,
  readingProgress,
  readViewPreferences,
  sortBooks,
  writeViewPreferences,
  type LibraryLayout,
  type LibrarySort,
  type LibraryViewPreferences,
} from "./library-view";
import { useShelfInsertion } from "./use-shelf-insertion";
import { useEpubImport } from "./use-epub-import";
import {
  ArrivalTile,
  useArrivalGrid,
  usePendingArrivalCount,
} from "@/features/arrivals/ArrivalTile";
import {
  DownloadAllForOffline,
  LibraryActivity,
  ON_DEVICE_FILTER,
  useBooksOnDevice,
  useOnDeviceFilter,
} from "@/features/background-activity/LibraryActivity";
import { useRestoreUnfinished } from "@/features/background-activity/LibraryRestoreIsland";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";

const filters = [
  LIBRARY_FILTERS[0]!,
  { value: "archive", label: "Archive" } as const,
  ...LIBRARY_FILTERS.slice(1),
  ON_DEVICE_FILTER,
];

const FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: MOTION.viewFade },
  exit: { opacity: 0, transition: { duration: 0 } },
};

/**
 * True while a row scrolls sideways and has more to its right. The row's
 * edge fades only then, so a row that fits shows each label in full.
 */
function useMoreToTheRight(active: string) {
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const selected = row?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!row || !selected) return;
    const box = row.getBoundingClientRect();
    const label = selected.getBoundingClientRect();
    if (label.right > box.right - 20) row.scrollBy(label.right - box.right + 20, 0);
    else if (label.left < box.left) row.scrollBy(label.left - box.left, 0);
  }, [row, active]);
  useLayoutEffect(() => {
    if (!row) return;
    const update = () => setMore(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
    update();
    // Labels can widen when fonts load, so watch them as well as the row.
    const observer = new ResizeObserver(update);
    observer.observe(row);
    for (const child of row.children) observer.observe(child);
    row.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, [row]);
  return { ref: setRow, more };
}

/** Which of these books have their EPUB on this device. */
function readingBooksOnDevice(books: readonly Book[]): Promise<boolean[]> {
  return Promise.all(books.map((book) => files.hasLocal(book.sourceFileId)));
}

/**
 * EPUB files dropped anywhere on a page are added, as from the picker.
 * Spread `target` on the page; `overlay` says where they will go. Text or
 * a link dragged on the page is not a drop of files.
 */
function useFileDrop(importFiles: (files: FileList) => Promise<unknown>) {
  const [isDragging, setIsDragging] = useState(false);
  // Enters and leaves come in pairs from every element the drag crosses;
  // the drag has left the page only when they balance.
  const dragDepth = useRef(0);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const target = {
    onDragEnter: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current += 1;
      setIsDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    },
    onDragLeave: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setIsDragging(false);
    },
    onDrop: async (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setIsDragging(false);
      await importFiles(event.dataTransfer.files);
    },
  };
  const overlay = (
    <AnimatePresence>
      {isDragging && (
        <motion.div
          key="drop"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/85 backdrop-blur-sm"
          {...FADE}
        >
          <div className="absolute inset-4 rounded-2xl border border-dashed border-foreground/20" />
          <div className="text-center">
            <p className="font-serif text-[30px] leading-tight">Drop to add to your library</p>
            <p className="mt-2 text-[14px] text-muted-foreground">EPUB files only</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
  return { target, overlay };
}

/**
 * The Library's address. A visitor who has not signed in on this device and
 * has no books meets the home page; everyone else, the Library. The account
 * this device remembers is read at once, so the two decide together, under
 * the Library's own reveal, with no page between. Back from a sign-in
 * redirect, before the session check answers, the Library shows: it is the
 * page that the answer most often asks for.
 */
export function Library() {
  const { data: library } = useBooksWithStatuses();
  // Import commits immediately. Let the phone sheet show the new book
  // alone until dismissal, keeping Home, list and grid in their old places.
  const held = useArrivalPlaces().find((place) => place.inSheet && !place.duplicate)?.sourceFileId;
  const data = useMemo(() => {
    if (!library || !held) return library;
    return { ...library, books: library.books.filter((book) => book.sourceFileId !== held) };
  }, [library, held]);
  const arriving = usePendingArrivalCount();
  const unfinished = useRestoreUnfinished();
  const { status: authStatus } = useAuth();
  const { importFiles, isProcessing, openFilePicker } = useEpubImport();
  const drop = useFileDrop(importFiles);
  const visitor =
    authStatus === "signed-out" ||
    (authStatus === "unknown" && !syncService.controller.signingIn());
  const { params } = useViewParams();
  const showHome =
    params.get("filter") !== "archive" &&
    data !== undefined &&
    data.books.length === 0 &&
    arriving === 0 &&
    !unfinished &&
    visitor;
  if (!showHome) return <LibraryPage data={data} holdingBook={!!held} />;
  return (
    <div className="min-h-full bg-background" {...drop.target}>
      <Home onOpenBook={openFilePicker} importing={isProcessing} />
      {drop.overlay}
    </div>
  );
}

/**
 * The Library. The books you are reading come first, on a shelf with their
 * progress; every other book is in the covers or the list below. Each book
 * shows once. Search turns the page title into the query and narrows the
 * page in place: press the button, /, Cmd-F, or start typing.
 */
function LibraryPage({
  data,
  holdingBook,
}: {
  data: ReturnType<typeof useBooksWithStatuses>["data"];
  holdingBook: boolean;
}) {
  const shelf = useShelfInsertion(holdingBook);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { settings } = useReaderSettings();
  const { importFiles, isProcessing, openFilePicker, arrivalNotice } = useEpubImport();
  const { deleteBook } = useSync();
  const debugEnabled = useDebugEnabled();
  const drop = useFileDrop(importFiles);

  const { params, update } = useViewParams();
  const filter = filters.find((option) => option.value === params.get("filter"))?.value ?? "all";
  const archive = filter === "archive";
  const setFilter = (value: string) => update({ filter: value === "all" ? null : value });
  const onDevice = useBooksOnDevice(data?.books);
  const onDeviceIds = useOnDeviceFilter(onDevice, filter === ON_DEVICE_FILTER.value);
  const { ref: filterRef, more: moreFilters } = useMoreToTheRight(filter);
  // Opening a link should never change this device's saved Library defaults.
  const [preferences, setPreferences] = useState(readViewPreferences);
  const layout = params.get("layout");
  const view = {
    ...preferences,
    sort:
      LIBRARY_SORTS.find((option) => option.value === params.get("sort"))?.value ??
      preferences.sort,
    layout: layout === "list" || layout === "covers" ? layout : preferences.layout,
  };
  const [rating, setRating] = useState<{ book: Book; open: boolean }>();
  const placeSearch = usePlaceSearch();
  const { terms } = placeSearch;

  const setView = (next: Partial<LibraryViewPreferences>) => {
    const updated = { ...preferences, ...next };
    writeViewPreferences(updated);
    setPreferences(updated);
    if (next.layout) update({ layout: next.layout });
    if (next.sort) update({ sort: next.sort });
  };

  const { found, reading, shown } = useMemo(() => {
    if (!data) return { found: [], reading: [], shown: [] };
    const found = terms ? data.books.filter((book) => matchesSearch(book, terms)) : data.books;
    if (filter === "archive") {
      const archived = found.filter((book) => book.archived);
      return { found, reading: [], shown: sortBooks(archived, view.sort, data.lastReadByBook) };
    }
    const active = found.filter((book) => !book.archived);
    const reading = active
      .filter((book) => data.statuses.get(book.id) === "reading")
      .sort(compareBooksByLastReadDesc(data.lastReadByBook));
    const shown = sortBooks(
      active.filter((book) =>
        filter === ON_DEVICE_FILTER.value
          ? data.statuses.get(book.id) !== "reading" && !!onDeviceIds?.has(book.id)
          : matchesFilter(data.statuses.get(book.id) ?? null, filter),
      ),
      view.sort,
      data.lastReadByBook,
    );
    return { found, reading, shown };
  }, [data, filter, onDeviceIds, terms, view.sort]);

  const displayedBooks = useMemo(() => [...reading, ...shown], [reading, shown]);
  const { coverUrls, initialCoversReady, requestCover } = useLibraryCoverUrls(displayedBooks, {
    loadRemainingInBackground: true,
  });
  useLocalBookPreparationRepair(displayedBooks, initialCoversReady);

  // The first paint is atomic: books, the first covers and fonts together.
  // The latch does not hide the page again for search, sync or status changes.
  const booksLoaded = data !== undefined;
  const [fontsReady, setFontsReady] = useState(
    () => !("fonts" in document) || document.fonts.status === "loaded",
  );
  const [displayReady, setDisplayReady] = useState(false);
  useEffect(() => {
    if (fontsReady) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) setFontsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [fontsReady]);
  if (!displayReady && booksLoaded && initialCoversReady && fontsReady) setDisplayReady(true);
  useAppShellReady(displayReady);

  // Warm the app-lifetime pagination worker after the reveal has painted, with
  // the reading font. Reader routes then reuse the loaded font.
  const readingFont = getReadingFont(settings.fontFamily).stack;
  useEffect(() => {
    if (!displayReady) return;
    let secondFrame: number | null = null;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => warmPaginationWorker([readingFont]));
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) cancelAnimationFrame(secondFrame);
    };
  }, [displayReady, readingFont]);

  // After the first paint, prepare the local indexes and the Reader code
  // in separate idle callbacks. Neither blocks opening a book.
  useEffect(() => {
    if (displayReady) return whenIdle(() => warmPlaces(queryClient));
  }, [displayReady, queryClient]);
  useEffect(() => {
    if (displayReady) return whenIdle(preloadReader);
  }, [displayReady]);

  // Warm the most recent book for instant resume. Other Reading books
  // still download and expand for offline use, one at a time. Don't parse
  // every chapter into memory until there's intent to open that book.
  const restoring = useSyncStatus(syncService.controller, (status) => status.restoring);
  const downloading = useSyncExternalStore(
    files.subscribe,
    () => files.getSnapshot().downloading.length > 0,
  );
  const triedDownloads = useRef(new Set<string>());
  const downloadingBook = useRef(false);
  const [downloadsSettled, setDownloadsSettled] = useState(0);
  const prefetchOptions = useMemo(
    () => ({
      includeArtifacts: false,
      publisherBookStylingEnabled: settings.publisherBookStylingEnabled,
      matchPublisherBodyTextSize: settings.matchPublisherBodyTextSize,
    }),
    [settings.matchPublisherBodyTextSize, settings.publisherBookStylingEnabled],
  );
  const continueReading = data?.categorized.continueReading;
  const latest = continueReading?.[0];
  useEffect(() => {
    if (!latest || !displayReady) return;
    let cancelled = false;
    void files.hasLocal(latest.sourceFileId).then((local) => {
      if (local && !cancelled) void prefetchReaderBook(queryClient, latest, prefetchOptions);
    });
    return () => {
      cancelled = true;
    };
  }, [latest, displayReady, prefetchOptions, queryClient]);
  useEffect(() => {
    if (restoring || downloading || downloadingBook.current) return;
    const books = continueReading ?? [];
    let cancelled = false;
    void readingBooksOnDevice(books).then((local) => {
      if (cancelled || downloadingBook.current) return;
      const next = books.find(
        (book, index) => !local[index] && !triedDownloads.current.has(book.id),
      );
      if (!next) return;
      triedDownloads.current.add(next.id);
      downloadingBook.current = true;
      const download =
        next === books[0]
          ? prefetchReaderBook(queryClient, next, prefetchOptions)
          : ensureEpubPreparationReady(queryClient, next).catch(() => {
              // As with hover, opening the book owns error and retry UI.
            });
      void download.finally(() => {
        downloadingBook.current = false;
        setDownloadsSettled((count) => count + 1);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [continueReading, downloading, downloadsSettled, prefetchOptions, queryClient, restoring]);

  const handlePrefetch = useCallback(
    (book: Book) => {
      void prefetchReaderBook(queryClient, book, {
        includeArtifacts: true,
        artifactLimit: 2,
        publisherBookStylingEnabled: settings.publisherBookStylingEnabled,
        matchPublisherBodyTextSize: settings.matchPublisherBodyTextSize,
      });
    },
    [queryClient, settings.matchPublisherBodyTextSize, settings.publisherBookStylingEnabled],
  );

  const handleRemove = useCallback(
    async (bookId: string) => {
      await deleteBook(bookId);
      toast({ id: "book-removed", message: "Removed book from library." });
    },
    [deleteBook, toast],
  );

  const first = reading[0] ?? shown[0];
  const openFirstMatch = () => {
    if (!terms || !first) return;
    enterReadingFullscreen();
    beginReaderTrace({
      bookId: first.id,
      bookTitle: first.title,
      source: "library-search",
    });
    void navigate(readerPath(first.id, first.title));
  };

  // Arriving books hold their places where they will stay: newest first,
  // on the shelf the import started on.
  const gridItems = useArrivalGrid(
    shown,
    view.sort === "added" && (filter === "all" || filter === "want-to-read" || archive) && !terms,
    archive,
  );
  const arriving = usePendingArrivalCount();
  const noBooks = data !== undefined && data.books.length === 0 && arriving === 0;
  // A new device's restore fills the library, so until its books arrive
  // the library is not empty and asks for no files: also after a reload or
  // an offline start that left the restore unfinished.
  const unfinished = useRestoreUnfinished();
  const libraryEmpty = !archive && noBooks && !unfinished;
  const nothingFound = terms !== "" && found.length === 0;
  const showShelf = reading.length > 0;
  // A restore shows the Library's frame from the start: the filter row,
  // with the glyph that the island folds into on a phone, and quiet covers.
  const showRest =
    (!noBooks || unfinished || archive) &&
    !nothingFound &&
    (!terms || shown.length > 0 || filter !== "all" || found.some((book) => book.archived));

  // The page's main action: an icon in a filled circle, the same size as the
  // other tools, so the row reads as one set beside the titles.
  const addBooks = (
    <button
      type="button"
      aria-label={archive ? "Add to Archive" : "Add books"}
      title={archive ? "Add to Archive" : "Add books"}
      disabled={isProcessing}
      onClick={openFilePicker}
      className={cn(APP_HEADER_BUTTON, APP_HEADER_PRIMARY)}
    >
      {/* An open book is wide and short, so it is drawn a size up to
          stand as tall as the other icons. */}
      <AddBookIcon className="size-[18px] md:size-6" />
    </button>
  );

  const viewMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Sort and layout"
        title="Sort and layout"
        className={APP_HEADER_BUTTON}
      >
        <SlidersHorizontal className={APP_HEADER_ICON} strokeWidth={1.6} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="pt-2 pb-1 text-xs font-normal text-muted-foreground">
            Sort by
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={view.sort}
            onValueChange={(value) => setView({ sort: value as LibrarySort })}
          >
            {LIBRARY_SORTS.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="pt-2 pb-1 text-xs font-normal text-muted-foreground">
            Show as
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={view.layout}
            onValueChange={(value) => setView({ layout: value as LibraryLayout })}
          >
            <DropdownMenuRadioItem value="covers">Covers</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="list">List</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DownloadAllForOffline books={data?.books ?? []} />
        {debugEnabled && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="pt-2 pb-1 text-xs font-normal text-muted-foreground">
                Debug
              </DropdownMenuLabel>
              <LivingCoversItem
                checked={view.livingCovers}
                onCheckedChange={(checked) => setView({ livingCovers: checked })}
              />
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const bookProps = (book: Book) => ({
    book,
    status: data?.statuses.get(book.id) ?? null,
    onDevice: onDevice?.has(book.id) ?? false,
    coverUrl: coverUrls.get(book.id),
    living: debugEnabled && view.livingCovers,
    onCoverRequest: requestCover,
    onPrefetch: handlePrefetch,
    onRate: () => setRating({ book, open: true }),
    onRemove: handleRemove,
  });

  return (
    <div
      className={cn("min-h-full bg-background", !displayReady && "invisible")}
      ref={installCoverHover}
      data-cover-surface=""
      aria-busy={!displayReady}
      aria-hidden={!displayReady}
      {...drop.target}
    >
      <h1 className="sr-only">Library</h1>
      <PlaceHeader
        current="library"
        search={placeSearch}
        label="Search library"
        placeholder="Title or author"
        count={`${found.length} of ${data?.books.length ?? 0}`}
        onSubmit={openFirstMatch}
        status={<LibraryActivity place="header" books={data?.books.length ?? 0} />}
        actions={
          <div className={cn("flex items-center max-md:hidden", APP_HEADER_GAP)}>
            {addBooks}
            {viewMenu}
          </div>
        }
      />
      {/* It floats at the bottom; here, a keyboard reaches it after Add books. */}
      {arrivalNotice}

      <div className={cn(APP_PAGE_FRAME, "pb-24")}>
        {libraryEmpty && <EmptyLibrary onChooseFiles={openFilePicker} disabled={isProcessing} />}

        {nothingFound && (
          <div className="py-20 text-center">
            <p className="text-[14px] text-muted-foreground">No books match “{terms}”.</p>
            <Button
              variant="ghost"
              className="mt-3"
              onClick={() => {
                placeSearch.setSearch("");
                placeSearch.openSearch();
              }}
            >
              Clear search
            </Button>
          </div>
        )}

        {showShelf && (
          <ReadingShelf count={reading.length}>
            {reading.map((book) => (
              <ShelfBook
                key={book.id}
                {...bookProps(book)}
                progress={readingProgress(book, "reading", data?.latestCheckpoints.get(book.id))}
              />
            ))}
          </ReadingShelf>
        )}

        {showRest && (
          <>
            <h2 className="sr-only">Books</h2>
            <div
              className={cn(
                "flex items-center justify-between gap-3",
                showShelf ? "mt-9 md:mt-14" : APP_CONTENT_TOP,
              )}
            >
              <div
                ref={filterRef}
                role="group"
                aria-label="Show"
                data-more={moreFilters || undefined}
                className="flex min-w-0 items-center gap-3 overflow-x-auto [scrollbar-width:none] max-md:data-[more]:[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)] md:gap-4"
              >
                {filters.map((option) => {
                  const active = option.value === filter;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(option.value)}
                      className={cn(
                        "shrink-0 rounded-sm py-2 text-[13px] whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <span className="shrink-0 font-numeric text-[12px] text-muted-foreground tabular-nums max-md:hidden">
                {shown.length} {shown.length === 1 ? "book" : "books"}
              </span>
              {/* The glyph goes first: when it comes or goes, the buttons
                  after it keep their places. */}
              <div className="flex shrink-0 items-center md:hidden">
                <LibraryActivity place="row" books={data?.books.length ?? 0} />
                {addBooks}
                {viewMenu}
              </div>
            </div>

            <div className="mt-6">
              {gridItems.length === 0 && unfinished && !terms ? (
                <RestoreCovers />
              ) : gridItems.length === 0 ? (
                <p className="py-20 text-center text-[14px] text-muted-foreground">
                  {terms ? (
                    !archive && found.some((book) => book.archived) ? (
                      <button
                        type="button"
                        className="text-foreground underline underline-offset-4"
                        onClick={() => setFilter("archive")}
                      >
                        See matches in Archive
                      </button>
                    ) : (
                      "No books here match."
                    )
                  ) : archive ? (
                    "No archived books."
                  ) : filter === ON_DEVICE_FILTER.value ? (
                    "No books on this device yet. Sort and layout → Download all for offline."
                  ) : filter === "all" ? (
                    found.some((book) => book.archived) ? (
                      <button
                        type="button"
                        className="text-foreground underline underline-offset-4"
                        onClick={() => setFilter("archive")}
                      >
                        View Archive
                      </button>
                    ) : (
                      "No books here."
                    )
                  ) : (
                    "No books here. Change a book’s status from its menu to file it here."
                  )}
                </p>
              ) : view.layout === "covers" ? (
                <ul
                  ref={shelf}
                  className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(128px,1fr))] md:gap-x-8"
                >
                  {gridItems.map((item) =>
                    "book" in item ? (
                      <BookTile key={item.book.id} {...bookProps(item.book)} />
                    ) : (
                      <ArrivalTile key={item.arrivalKey} arrivalKey={item.arrivalKey} />
                    ),
                  )}
                </ul>
              ) : (
                <ul ref={shelf}>
                  {shown.map((book) => (
                    <BookRow
                      key={book.id}
                      {...bookProps(book)}
                      lastRead={data?.lastReadByBook.get(book.id)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>

      {rating && (
        <DetentSheet
          presentation="tray"
          title="Your rating"
          isOpen={rating.open}
          onOpenChange={(open) => setRating({ ...rating, open })}
        >
          <div
            key={rating.book.id}
            className="flex shrink-0 flex-col items-center px-5 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center"
          >
            <div className="rating-book">
              <BookCover
                book={rating.book}
                coverUrl={coverUrls.get(rating.book.id)}
                className="size-full rounded-[3px]"
              />
            </div>
            <h3 className="mt-4 line-clamp-2 text-balance font-serif text-[22px] leading-[1.12]">
              {rating.book.title}
            </h3>
            <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{rating.book.author}</p>
            <RatingStars bookId={rating.book.id} />
          </div>
        </DetentSheet>
      )}
      {drop.overlay}
    </div>
  );
}

type TiltEngine = typeof import("@/features/living-covers/engine/tilt");

/**
 * Debug's living covers. Turning them on also asks for motion access, so
 * the covers follow the phone's tilt. iOS gives it only to a call made in a
 * tap, not after one: the tilt engine loads as the menu opens, and the tap
 * that turns the covers on asks at once.
 */
function LivingCoversItem({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const tilt = useRef<TiltEngine | null>(null);
  useEffect(() => {
    let open = true;
    void import("@/features/living-covers/engine/tilt").then((engine) => {
      if (open) tilt.current = engine;
    });
    return () => {
      open = false;
    };
  }, []);
  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onCheckedChange={(next) => {
        if (next) void tilt.current?.requestTilt();
        onCheckedChange(next);
      }}
    >
      Living covers
    </DropdownMenuCheckboxItem>
  );
}

/**
 * A new device's Library before its books arrive: quiet covers in the
 * grid's shape, still, so nothing moves when the books replace them. The
 * restore island says what is happening.
 */
function RestoreCovers() {
  return (
    <ul
      aria-busy="true"
      data-restore-frame="covers"
      className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(128px,1fr))] md:gap-x-8"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <li key={index} aria-hidden="true" className="aspect-[2/3] rounded-sm bg-muted" />
      ))}
    </ul>
  );
}
