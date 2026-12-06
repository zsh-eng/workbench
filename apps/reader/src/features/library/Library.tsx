import { useAppShellReady } from "@/components/AppShell";
import { AddBookIcon } from "@/components/AddBookIcon";
import {
  APP_HEADER_BUTTON,
  APP_HEADER_GAP,
  APP_HEADER_ICON,
  APP_HEADER_PRIMARY,
  APP_PAGE_FRAME,
} from "@/components/app-header-styles";
import { HandUnderline } from "@/components/HandUnderline";
import { PenMark } from "@/components/PenMark";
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
import {
  prefetchReaderBook,
  prefetchReaderBooks,
} from "@/features/reader/data/reader-cache/prefetch";
import { preloadReader } from "@/features/reader/load-reader";
import { Home } from "@/features/home/Home";
import { useAuth } from "@/hooks/use-auth";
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
import { whenIdle } from "@/lib/prefetch";
import { getReadingFont } from "@/lib/reading-fonts";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { Lightbulb, SlidersHorizontal } from "lucide-react";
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
import { Link, useNavigate } from "react-router-dom";
import { BookRow, BookTile, ReadingShelf, ShelfBook } from "./LibraryBooks";
import {
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  matchesFilter,
  matchesSearch,
  readingProgress,
  readViewPreferences,
  sortBooks,
  writeViewPreferences,
  type LibraryFilter,
  type LibraryLayout,
  type LibrarySort,
  type LibraryViewPreferences,
} from "./library-view";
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

// A new filter shows its books at once: the old list goes without a fade, so
// the switch does not wait for it.
const FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: MOTION.enter },
  exit: { opacity: 0, transition: { duration: 0 } },
};

/**
 * True while a row scrolls sideways and has more to its right. The row's
 * edge fades only then, so a row that fits shows each label in full.
 */
function useMoreToTheRight() {
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    if (!row) return;
    const update = () =>
      setMore(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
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
  const hasFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files");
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
            <p className="font-serif text-[30px] leading-tight">
              Drop to add to your library
            </p>
            <p className="mt-2 text-[14px] text-muted-foreground">
              EPUB files only
            </p>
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
  const { data } = useBooksWithStatuses();
  const arriving = usePendingArrivalCount();
  const unfinished = useRestoreUnfinished();
  const { status: authStatus } = useAuth();
  const { importFiles, isProcessing, openFilePicker } = useEpubImport();
  const drop = useFileDrop(importFiles);
  const visitor =
    authStatus === "signed-out" ||
    (authStatus === "unknown" && !syncService.controller.signingIn());
  const showHome =
    data !== undefined &&
    data.books.length === 0 &&
    arriving === 0 &&
    !unfinished &&
    visitor;
  if (!showHome) return <LibraryPage />;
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
function LibraryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { settings } = useReaderSettings();
  const { importFiles, isProcessing, openFilePicker, arrivalNotice } =
    useEpubImport();
  const { deleteBook } = useSync();
  const { data } = useBooksWithStatuses();
  const debugEnabled = useDebugEnabled();
  const drop = useFileDrop(importFiles);

  const [filter, setFilter] = useState<
    LibraryFilter | typeof ON_DEVICE_FILTER.value
  >("all");
  const onDevice = useBooksOnDevice(data?.books);
  const onDeviceIds = useOnDeviceFilter(
    onDevice,
    filter === ON_DEVICE_FILTER.value,
  );
  const filterRow = useMoreToTheRight();
  const [view, setViewState] = useState(readViewPreferences);
  const placeSearch = usePlaceSearch();
  const { terms } = placeSearch;

  const setView = (next: Partial<LibraryViewPreferences>) =>
    setViewState((current) => {
      const updated = { ...current, ...next };
      writeViewPreferences(updated);
      return updated;
    });

  const { found, reading, shown } = useMemo(() => {
    if (!data) return { found: [], reading: [], shown: [] };
    const found = terms
      ? data.books.filter((book) => matchesSearch(book, terms))
      : data.books;
    const reading = found
      .filter((book) => data.statuses.get(book.id) === "reading")
      .sort(compareBooksByLastReadDesc(data.lastReadByBook));
    const shown = sortBooks(
      found.filter((book) =>
        filter === ON_DEVICE_FILTER.value
          ? data.statuses.get(book.id) !== "reading" &&
            !!onDeviceIds?.has(book.id)
          : matchesFilter(data.statuses.get(book.id) ?? null, filter),
      ),
      view.sort,
      data.lastReadByBook,
    );
    return { found, reading, shown };
  }, [data, filter, onDeviceIds, terms, view.sort]);

  const displayedBooks = useMemo(
    () => [...reading, ...shown],
    [reading, shown],
  );
  const { coverUrls, initialCoversReady, requestCover } = useLibraryCoverUrls(
    displayedBooks,
    { loadRemainingInBackground: true },
  );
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
  useLayoutEffect(() => {
    if (booksLoaded && initialCoversReady && fontsReady) setDisplayReady(true);
  }, [booksLoaded, fontsReady, initialCoversReady]);
  useAppShellReady(displayReady);

  // Warm the app-lifetime pagination worker after the reveal has painted, with
  // the reading font. Reader routes then reuse the loaded font.
  const readingFont = getReadingFont(settings.fontFamily).stack;
  useEffect(() => {
    if (!displayReady) return;
    let secondFrame: number | null = null;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() =>
        warmPaginationWorker([readingFont]),
      );
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) cancelAnimationFrame(secondFrame);
    };
  }, [displayReady, readingFont]);

  // The Reader is the next screen. Its code loads once this page has painted
  // and is idle, so opening a book downloads and parses nothing.
  useEffect(() => {
    if (displayReady) return whenIdle(preloadReader);
  }, [displayReady]);

  // The books you are reading open at once: those whose EPUB is on this
  // device are prepared now. A new device has none of them, and downloading
  // them all at once held back the covers for many seconds. So they download
  // one at a time, the book read last first, once the restore has ended and
  // no other download, such as a cover's, is under way. The next starts when
  // the last one settles. Each is tried once while the Library is open, so a
  // failed download does not repeat at once.
  const restoring = useSyncStatus(
    syncService.controller,
    (status) => status.restoring,
  );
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
  useEffect(() => {
    const books = continueReading ?? [];
    let cancelled = false;
    void readingBooksOnDevice(books).then((local) => {
      if (cancelled) return;
      const prepared = books.filter((_, index) => local[index]);
      if (prepared.length > 0)
        void prefetchReaderBooks(queryClient, prepared, prefetchOptions);
    });
    return () => {
      cancelled = true;
    };
  }, [continueReading, prefetchOptions, queryClient]);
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
      void prefetchReaderBooks(queryClient, [next], prefetchOptions).finally(
        () => {
          downloadingBook.current = false;
          setDownloadsSettled((count) => count + 1);
        },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    continueReading,
    downloading,
    downloadsSettled,
    prefetchOptions,
    queryClient,
    restoring,
  ]);

  const handlePrefetch = useCallback(
    (book: Book) => {
      void prefetchReaderBook(queryClient, book, {
        includeArtifacts: true,
        artifactLimit: 2,
        publisherBookStylingEnabled: settings.publisherBookStylingEnabled,
        matchPublisherBodyTextSize: settings.matchPublisherBodyTextSize,
      });
    },
    [
      queryClient,
      settings.matchPublisherBodyTextSize,
      settings.publisherBookStylingEnabled,
    ],
  );

  const handleRemove = useCallback(
    async (bookId: string) => {
      await deleteBook(bookId);
      toast({ message: "Removed book from library." });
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
    navigate(`/reader/${first.id}`);
  };

  // Arriving books hold their places where they will stay: newest first,
  // among the books you want to read.
  const gridItems = useArrivalGrid(
    shown,
    view.sort === "added" &&
      (filter === "all" || filter === "want-to-read") &&
      !terms,
  );
  const arriving = usePendingArrivalCount();
  const noBooks =
    data !== undefined && data.books.length === 0 && arriving === 0;
  // A new device's restore fills the library, so until its books arrive
  // the library is not empty and asks for no files: also after a reload or
  // an offline start that left the restore unfinished.
  const unfinished = useRestoreUnfinished();
  const libraryEmpty = noBooks && !unfinished;
  const nothingFound = terms !== "" && found.length === 0;
  const showShelf = reading.length > 0;
  // A restore shows the Library's frame from the start: the filter row,
  // with the glyph that the island folds into on a phone, and quiet covers.
  const showRest =
    (!noBooks || unfinished) &&
    !nothingFound &&
    (!terms || shown.length > 0 || filter !== "all");

  // The page's main action: an icon in a filled circle, the same size as the
  // other tools, so the row reads as one set beside the titles.
  const addBooks = (
    <button
      type="button"
      aria-label="Add books"
      title="Add books"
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
            onValueChange={(value) =>
              setView({ layout: value as LibraryLayout })
            }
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
              <DropdownMenuCheckboxItem
                checked={view.livingCovers}
                onCheckedChange={(checked) =>
                  setView({ livingCovers: checked })
                }
              >
                Living covers
              </DropdownMenuCheckboxItem>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Debug mode: straight to the newest Design ideas. It goes before the
  // other controls, so they keep their places.
  const designIdeas = debugEnabled && (
    <Link
      to="/debug/ideas"
      aria-label="Design ideas"
      title="Design ideas"
      className={APP_HEADER_BUTTON}
    >
      <Lightbulb className={APP_HEADER_ICON} strokeWidth={1.6} />
    </Link>
  );

  const bookProps = (book: Book) => ({
    book,
    status: data?.statuses.get(book.id) ?? null,
    onDevice: onDevice?.has(book.id) ?? false,
    coverUrl: coverUrls.get(book.id),
    living: debugEnabled && view.livingCovers,
    onCoverRequest: requestCover,
    onPrefetch: handlePrefetch,
    onRemove: handleRemove,
  });

  return (
    <div
      className={cn("min-h-full bg-background", !displayReady && "invisible")}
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
        status={
          <>
            <LibraryActivity place="header" books={data?.books.length ?? 0} />
            {/* Design ideas comes and goes with debug mode, so it waits
                before Search with the activity glyph, and Search, Add
                books, Sort and layout and the account keep their places. */}
            {designIdeas && (
              <div className="flex items-center max-md:hidden">
                {designIdeas}
              </div>
            )}
          </>
        }
        actions={
          <div
            className={cn("flex items-center max-md:hidden", APP_HEADER_GAP)}
          >
            {addBooks}
            {viewMenu}
          </div>
        }
      />
      {/* It floats at the bottom; here, a keyboard reaches it after Add books. */}
      {arrivalNotice}

      <div className={cn(APP_PAGE_FRAME, "pb-24")}>
        {/* The icon, drawn in ink over its band. The one action is
            underlined by the pen, with a hand that points at it. */}
        {libraryEmpty && (
          <div className="flex flex-col items-center py-20 text-center md:py-28">
            <PenMark mark="icon" strokeWidth={5} className="w-24" />
            <p className="mt-6 font-serif text-[26px] leading-tight md:text-[34px]">
              Your library is empty
            </p>
            <p className="mx-auto mt-3 max-w-sm text-[14px] text-muted-foreground">
              Drop EPUB files anywhere on this page, or add them from your
              files.
            </p>
            <div className="mt-5 flex items-center gap-3">
              <PenMark mark="manicule" strokeWidth={6.5} className="w-[46px]" />
              <button
                type="button"
                onClick={openFilePicker}
                disabled={isProcessing}
                className="rounded-sm py-2.5 text-[17px] leading-snug font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50"
              >
                <HandUnderline seed="choose-epub-files">
                  Choose EPUB files
                </HandUnderline>
              </button>
            </div>
          </div>
        )}

        {nothingFound && (
          <div className="py-20 text-center">
            <p className="text-[14px] text-muted-foreground">
              No books match “{terms}”.
            </p>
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
                progress={readingProgress(
                  book,
                  "reading",
                  data?.latestCheckpoints.get(book.id),
                )}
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
                showShelf ? "mt-9 md:mt-14" : "mt-5 md:mt-8",
              )}
            >
              <div
                ref={filterRow.ref}
                role="group"
                aria-label="Show"
                data-more={filterRow.more || undefined}
                className="flex min-w-0 items-center gap-3 overflow-x-auto [scrollbar-width:none] max-md:data-[more]:[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)] md:gap-4"
              >
                {[...LIBRARY_FILTERS, ON_DEVICE_FILTER].map((option) => {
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
                {designIdeas}
                {addBooks}
                {viewMenu}
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${filter}-${view.sort}-${view.layout}`}
                className="mt-6"
                {...FADE}
              >
                {gridItems.length === 0 && unfinished && !terms ? (
                  <RestoreCovers />
                ) : gridItems.length === 0 ? (
                  <p className="py-20 text-center text-[14px] text-muted-foreground">
                    {terms
                      ? "No books here match."
                      : filter === ON_DEVICE_FILTER.value
                        ? "No books on this device yet. Sort and layout → Download all for offline."
                        : "No books here. Change a book’s status from its menu to file it here."}
                  </p>
                ) : view.layout === "covers" ? (
                  <ul className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(128px,1fr))] md:gap-x-8">
                    {gridItems.map((item) =>
                      "book" in item ? (
                        <BookTile
                          key={item.book.id}
                          {...bookProps(item.book)}
                        />
                      ) : (
                        <ArrivalTile
                          key={item.arrivalKey}
                          arrivalKey={item.arrivalKey}
                        />
                      ),
                    )}
                  </ul>
                ) : (
                  <ul>
                    {shown.map((book) => (
                      <BookRow
                        key={book.id}
                        {...bookProps(book)}
                        lastRead={data?.lastReadByBook.get(book.id)}
                      />
                    ))}
                  </ul>
                )}
              </motion.div>
            </AnimatePresence>
          </>
        )}
      </div>

      {drop.overlay}
    </div>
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
        <li
          key={index}
          aria-hidden="true"
          className="aspect-[2/3] rounded-sm bg-muted"
        />
      ))}
    </ul>
  );
}
