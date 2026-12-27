import { cacheEarlyImage } from "@/lib/cache-early-image";
import { APP_CONTENT_TOP } from "@/components/app-header-styles";
import { setBookArchived } from "@/data/books";
import { readerPath } from "@/lib/book-url";
import { BlurHashCanvas } from "@/components/BlurHashCanvas";
import { RatingMark } from "@/components/BookRating";
import { READING_STATUS_LABELS, READING_STATUS_OPTIONS } from "@/components/BookStatusSheet";
import {
  ReadingStatusChangeMessage,
  READING_STATUS_TOAST_ID,
} from "@/components/ReadingStatusChangeMessage";
import { RemoveBookDialog } from "@/components/RemoveBookDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLiftMenu, type LiftMenuItem } from "@/components/ui/lift-menu";
import { showLiftToast } from "@/components/ui/lift-toast";
import {
  downloadForOffline,
  DownloadForOfflineItem,
  LibraryCoverActivity,
} from "@/features/background-activity/LibraryActivity";
import { useBookArrival } from "@/features/arrivals/arrival-store";
import { LazyArrivingCover } from "@/features/arrivals/LazyArrivingCover";
import { preloadReader } from "@/features/reader/load-reader";
import { useSetReadingStatus } from "@/hooks/use-reading-status";
import { useToast } from "@/hooks/use-toast";
import type { Book, ReadingStatus } from "@/lib/db";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import { cn } from "@/lib/utils";
import { formatDistanceToNowStrict } from "date-fns";
import {
  Archive,
  ArchiveRestore,
  BookOpenText,
  CircleCheck,
  CloudDownload,
  Expand,
  MoreHorizontal,
  Star,
  OctagonX,
  Trash2,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";

import { CoverPreview } from "./CoverPreview";
import { prefetchOnDwell } from "./book-prefetch";
import { holdMenuCover } from "./cover-hover";
import type { CoverMode } from "./cover-motion";
import "./library-covers.css";

// Living covers load their engine only when Debug mode turns them on.
const LivingCover = lazy(() =>
  import("@/features/living-covers/LivingCover").then((module) => ({
    default: module.LivingCover,
  })),
);

/** What each book part needs from the Library page. */
export interface LibraryBookProps {
  onRate: () => void;
  book: Book;
  status: ReadingStatus | null;
  /** The book's file is here; false while that is not known. */
  onDevice: boolean;
  coverUrl: string | undefined;
  /** Draw the cover as a lit object (Debug mode). */
  living?: boolean;
  onCoverRequest: (book: Book) => void;
  onPrefetch: (book: Book) => void;
  onRemove: (bookId: string) => Promise<void>;
}

export const COVER_SHADOW = "shadow-[0_1px_2px_rgb(0_0_0/0.1),0_10px_22px_-14px_rgb(0_0_0/0.4)]";

/** Loads a cover once its book nears the screen. */
export function useCoverRequest(
  book: Book | undefined,
  coverUrl: string | undefined,
  onCoverRequest: (book: Book) => void,
) {
  return useCallback(
    (element: HTMLElement | null) => {
      if (coverUrl || !book?.cover || !element) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          onCoverRequest(book);
          observer.disconnect();
        },
        { rootMargin: "400px 0px" },
      );
      observer.observe(element);
      return () => observer.disconnect();
    },
    [book, coverUrl, onCoverRequest],
  );
}

interface BookCoverProps {
  book: Book;
  coverUrl: string | undefined;
  compact?: boolean;
  motion?: CoverMode;
  living?: boolean;
  className?: string;
}

/**
 * The cover image, its blurred placeholder, or the title set in type. A
 * book that is still arriving draws its arrival until it comes to rest.
 */
export function BookCover(props: BookCoverProps) {
  const arrival = useBookArrival(props.book.sourceFileId);
  if (!arrival && props.motion && !props.living)
    return (
      <span data-jacket={props.motion} className={props.className}>
        <StillBookCover {...props} className="relative size-full rounded-[3px]" />
      </span>
    );
  if (!arrival) return <StillBookCover {...props} />;
  return (
    <LazyArrivingCover
      arrival={arrival}
      plain={<StillBookCover {...props} className="size-full" />}
      plainReady={Boolean(props.coverUrl) || !props.book.cover}
      className={props.className}
    />
  );
}

function StillBookCover({
  book,
  coverUrl,
  compact = false,
  living = false,
  className,
}: BookCoverProps) {
  // A cover that downloads while its placeholder shows fades in over it;
  // one that is ready when the book first shows appears at once.
  const [arrivesLater, setArrivesLater] = useState(() => !coverUrl);
  if (coverUrl && living) {
    const plain = <BookCover book={book} coverUrl={coverUrl} className={className} />;
    return (
      <Suspense fallback={plain}>
        {/* The living cover draws its own shadow. */}
        <LivingCover
          coverUrl={coverUrl}
          coverFileId={book.cover?.fileId}
          className={cn(className, "shadow-none")}
        />
      </Suspense>
    );
  }
  if (coverUrl) {
    const placeholder = arrivesLater ? book.cover?.blurHash : undefined;
    return (
      <span className={cn("relative block overflow-hidden bg-secondary", className)}>
        {placeholder && (
          <BlurHashCanvas
            blurHash={placeholder}
            className="pointer-events-none absolute inset-0 size-full"
          />
        )}
        <img
          ref={
            import.meta.env.PROD && coverUrl.startsWith("/assets/") ? cacheEarlyImage : undefined
          }
          src={coverUrl}
          // Retire the underlying canvas after the fade. Each obscured
          // placeholder can otherwise retain two composited layers.
          onLoad={
            arrivesLater
              ? (event) => {
                  const finish = () => setArrivesLater(false);
                  const [fade] = event.currentTarget.getAnimations();
                  // The fade can be absent or cancelled by reduced motion.
                  if (fade) void fade.finished.then(finish, finish);
                  else finish();
                }
              : undefined
          }
          alt=""
          draggable={false}
          className={cn(
            "image-outline pointer-events-none relative size-full object-cover select-none",
            arrivesLater && "cover-arrives",
          )}
        />
      </span>
    );
  }
  if (book.cover?.blurHash) {
    return (
      <span className={cn("block overflow-hidden bg-secondary", className)}>
        <BlurHashCanvas blurHash={book.cover.blurHash} className="pointer-events-none size-full" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex flex-col justify-between overflow-hidden bg-secondary text-left text-secondary-foreground",
        compact ? "p-1" : "p-[9%]",
        className,
      )}
      style={{ containerType: "inline-size" }}
    >
      <span
        className="line-clamp-5 font-serif leading-[0.95] font-medium tracking-tight text-balance"
        style={{ fontSize: compact ? "6px" : "clamp(9px, 14cqi, 28px)" }}
      >
        {book.title}
      </span>
      {!compact && (
        <span
          className="line-clamp-2 text-muted-foreground"
          style={{ fontSize: "clamp(6px, 7cqi, 12px)" }}
        >
          {book.author}
        </span>
      )}
    </span>
  );
}

/** A thin line of reading progress. */
export function Hairline({ value, className }: { value: number; className?: string }) {
  return (
    <span
      className={cn(
        "relative block h-[2px] overflow-hidden rounded-full bg-foreground/[0.08]",
        className,
      )}
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-foreground/55"
        style={{ width: `${Math.round(value * 100)}%` }}
      />
    </span>
  );
}

/**
 * What a book's two menus do: the reading status, and the question before
 * a book is removed. One for each book, so both menus agree.
 */
function useBookActions(book: Book, status: ReadingStatus | null, onRate: () => void) {
  const { toast, dismiss } = useToast();
  const source = useRef<HTMLAnchorElement>(null);
  const [preview, setPreview] = useState<boolean>();
  const [menu, setMenu] = useState<{
    open: boolean;
    anchor?: { getBoundingClientRect: () => DOMRect };
  }>({ open: false });
  useLayoutEffect(() => {
    if (menu.open && menu.anchor && source.current)
      return holdMenuCover(source.current, menu.anchor.getBoundingClientRect());
  }, [menu]);
  const setStatus = useSetReadingStatus(book.id);
  // Mount the dialog on its first use and keep it for the exit transition.
  const [removeOpen, setRemoveOpen] = useState<boolean>();
  // The mutation owns the optimistic value until refreshed queries take over.
  // No status yet reads as "Want to read", as the filters and labels have it.
  const displayStatus = (setStatus.isPending ? setStatus.variables! : status) ?? "want-to-read";

  /** `lifted`: from the long press, whose toast starts with the tap. */
  const changeStatus = (next: ReadingStatus, lifted = false) => {
    if (next === displayStatus || setStatus.isPending) return;
    const message = (
      <ReadingStatusChangeMessage bookId={book.id} previousStatus={displayStatus} status={next} />
    );
    const failed = "Couldn’t change reading status.";
    const feedback = {
      id: READING_STATUS_TOAST_ID,
      message,
      duration: next === "finished" ? 8000 : undefined,
    };
    if (lifted)
      showLiftToast({
        ...feedback,
        icon: READING_STATUS_OPTIONS.find((option) => option.value === next)?.icon,
      });
    // The book can move off this shelf before the write resolves.
    void setStatus.mutateAsync(next).then(
      () => {
        if (!lifted) toast(feedback);
      },
      () => {
        if (lifted) showLiftToast({ message: failed, icon: OctagonX, tone: "error" });
        else toast({ message: failed, variant: "destructive" });
      },
    );
  };

  const archiveAction = {
    label: book.archived ? "Move to Library" : "Archive",
    icon: book.archived ? ArchiveRestore : Archive,
    onSelect: async () => {
      try {
        await setBookArchived(book.id, !book.archived);
        toast({ message: book.archived ? "Moved to Library." : "Moved to Archive." });
      } catch {
        toast({ message: "Couldn’t move this book.", variant: "destructive" });
      }
    },
  };

  return {
    archiveAction,
    source,
    preview,
    setPreview,
    menu,
    setMenu,
    showPreview: () => setPreview(true),
    displayStatus,
    pending: setStatus.isPending,
    changeStatus,
    onRate: () => {
      dismiss(READING_STATUS_TOAST_ID);
      onRate();
    },
    removeOpen,
    setRemoveOpen,
  };
}

type BookActionsState = ReturnType<typeof useBookActions>;

/**
 * A book's actions under a long press, for touch: open, download (for a
 * book that is not on this device), reading status, and remove. Returns
 * the ref for the part of the page that takes the press.
 */
function useBookLiftMenu(
  book: Book,
  actions: BookActionsState,
  { onDevice, plate = false }: { onDevice: boolean; plate?: boolean },
) {
  const navigate = useNavigate();
  const download: LiftMenuItem = {
    label: "Download for offline",
    icon: CloudDownload,
    onSelect: () => {
      // The cover shows the download. The book may have arrived meanwhile.
      void downloadForOffline(book).then((started) => {
        if (!started)
          showLiftToast({
            message: `${book.title} is on this device.`,
            icon: CircleCheck,
          });
      });
    },
  };
  const items = (): LiftMenuItem[] => [
    {
      label: actions.displayStatus === "reading" ? "Continue reading" : "Open",
      icon: BookOpenText,
      when: "leaving",
      onSelect: () => {
        enterReadingFullscreen();
        beginReaderTrace({
          bookId: book.id,
          bookTitle: book.title,
          source: "library-lift-menu",
        });
        void navigate(readerPath(book.id, book.title));
      },
    },
    { label: "Preview cover", icon: Expand, when: "closed", onSelect: actions.showPreview },
    ...(onDevice ? [] : [download]),
    { type: "separator" },
    ...READING_STATUS_OPTIONS.map((option): LiftMenuItem => ({
      label: option.label,
      icon: option.icon,
      checked: option.value === actions.displayStatus,
      disabled: actions.pending,
      onSelect: () => actions.changeStatus(option.value, true),
    })),
    { type: "separator" },
    {
      label: book.rating ? "Edit rating…" : "Rate book…",
      icon: Star,
      when: "leaving",
      onSelect: actions.onRate,
    },
    { ...actions.archiveAction, when: "closed" },
    {
      label: "Remove book…",
      icon: Trash2,
      destructive: true,
      // The question comes once the menu has gone.
      when: "closed",
      onSelect: () => actions.setRemoveOpen(true),
    },
  ];
  return useLiftMenu({ label: `Actions for ${book.title}`, items, plate });
}

// Touch uses the lift menu. Avoid mounting a second, hidden menu for
// every cover, but respond if the primary input changes.
const hover = typeof window !== "undefined" && window.matchMedia?.("(hover: hover)");
function subscribeHover(notify: () => void) {
  if (!hover) return () => {};
  hover.addEventListener("change", notify);
  return () => hover.removeEventListener("change", notify);
}
const canHover = () => !hover || hover.matches;

/**
 * A book's actions: open, download (for a book that is not on this
 * device), reading status, and remove. Pointer devices show
 * a caption button and open the same menu on a right click; a touch
 * screen has them under a long press on the book (`useBookLiftMenu`), and
 * in the Reader's tools.
 */
function BookActions({
  book,
  actions,
  onDevice,
  coverUrl,
  onRemove,
  className,
}: {
  book: Book;
  actions: BookActionsState;
  onDevice: boolean;
  coverUrl: string | undefined;
  onRemove: (bookId: string) => Promise<void>;
  className?: string;
}) {
  const { displayStatus, pending, changeStatus, removeOpen, setRemoveOpen } = actions;
  const { open, anchor } = actions.menu;
  const pointer = useSyncExternalStore(subscribeHover, canHover, canHover);

  return (
    <>
      {(pointer || open) && (
        <DropdownMenu
          open={open}
          onOpenChange={(next, details) => {
            // A right-click opens from the book, outside the menu button.
            // Crossing or leaving the popup isn't a request to dismiss it.
            if (!next && details.reason === "trigger-hover") {
              details.cancel();
              return;
            }
            // Keep the right-click position while the popup fades out.
            actions.setMenu(next ? { open: true } : { open: false, anchor });
          }}
        >
          <DropdownMenuTrigger
            aria-label={`Actions for ${book.title}`}
            className={cn(
              "grid size-7 place-items-center rounded-full outline-none transition-opacity duration-150 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:opacity-100 [@media(hover:none)]:hidden",
              "hover:bg-foreground/7 data-[popup-open]:bg-foreground/7",
              className,
            )}
          >
            <MoreHorizontal className="size-[18px]" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            anchor={anchor}
            align={anchor ? "start" : "end"}
            className="neutral-menu w-[218px]"
          >
            <DropdownMenuItem
              render={<Link to={readerPath(book.id, book.title)} />}
              onFocus={preloadReader}
              onClick={() => {
                enterReadingFullscreen();
                beginReaderTrace({
                  bookId: book.id,
                  bookTitle: book.title,
                  source: "library-menu",
                });
              }}
            >
              <BookOpenText />
              {displayStatus === "reading" ? "Continue reading" : "Open"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={actions.showPreview}>
              <Expand />
              Preview cover{" "}
              <span
                aria-hidden="true"
                className="ml-auto text-xs font-normal text-muted-foreground"
              >
                Space
              </span>
            </DropdownMenuItem>
            {!onDevice && <DownloadForOfflineItem book={book} />}
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={displayStatus}
              onValueChange={(value) => changeStatus(value as ReadingStatus)}
            >
              {READING_STATUS_OPTIONS.map((option) => (
                <DropdownMenuRadioItem
                  checkmark
                  key={option.value}
                  value={option.value}
                  disabled={pending}
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={actions.onRate}>
              <Star />
              {book.rating ? "Edit rating…" : "Rate book…"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={actions.archiveAction.onSelect}>
              <actions.archiveAction.icon />
              {actions.archiveAction.label}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setRemoveOpen(true)}>
              <Trash2 />
              Remove book…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {actions.preview !== undefined && (
        <CoverPreview
          book={book}
          open={actions.preview}
          onOpenChange={actions.setPreview}
          source={actions.source}
        >
          <BookCover
            book={book}
            coverUrl={coverUrl}
            motion="hinge"
            className={cn("aspect-[2/3] w-full", COVER_SHADOW)}
          />
        </CoverPreview>
      )}
      {removeOpen !== undefined && (
        <RemoveBookDialog
          open={removeOpen}
          onOpenChange={setRemoveOpen}
          bookTitle={book.title}
          onConfirm={() => onRemove(book.id)}
        />
      )}
    </>
  );
}

/** Opens the book; shared by the shelf, the covers and the list. */
function BookLink({
  book,
  source,
  onPrefetch,
  actions,
  className,
  children,
}: {
  book: Book;
  source: string;
  onPrefetch: (book: Book) => void;
  actions: BookActionsState;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      to={readerPath(book.id, book.title)}
      aria-label={`Open ${book.title}`}
      ref={actions.source}
      aria-keyshortcuts="Space"
      onKeyDown={(event) => {
        if (
          event.key === " " &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          event.preventDefault();
          if (!event.repeat) actions.showPreview();
        }
      }}
      // A long press lifts the book; it does not pick the link up.
      draggable={false}
      onClick={() => {
        enterReadingFullscreen();
        beginReaderTrace({ bookId: book.id, bookTitle: book.title, source });
      }}
      onFocusCapture={(event) => {
        preloadReader();
        if (event.currentTarget.matches(":focus-visible")) onPrefetch(book);
      }}
      // A touch enters as it goes down: in time for the Reader's code, if
      // the Library has not loaded it yet, but not worth the book itself.
      onPointerEnter={(event) => {
        preloadReader();
        if (
          event.pointerType !== "touch" &&
          !event.buttons &&
          !actions.menu.open &&
          !actions.preview
        )
          prefetchOnDwell(event.currentTarget, event, () => onPrefetch(book));
      }}
      onContextMenu={(event) => {
        if (!canHover()) return;
        event.preventDefault();
        const { clientX: x, clientY: y } = event;
        actions.setMenu({
          open: true,
          anchor: x || y ? { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) } : undefined,
        });
      }}
      className={cn("outline-none", className)}
    >
      {children}
    </Link>
  );
}

/** The books you are reading, in one row that scrolls sideways. */
export function ReadingShelf({ count, children }: { count: number; children: ReactNode }) {
  return (
    <section aria-label="Reading" className={APP_CONTENT_TOP}>
      <h2 className="text-[12px] text-muted-foreground">
        Reading
        <span className="ml-1.5 font-numeric text-muted-foreground/60 tabular-nums">{count}</span>
      </h2>
      <div className="-mx-4 mt-1 flex gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] md:gap-12 pt-3">
        {children}
      </div>
    </section>
  );
}

/**
 * A book you are reading, on the shelf. With room: cover, title and
 * progress. On a phone: a smaller cover with the progress under it, so three
 * or four books show at once. The cover carries the title there.
 */
export function ShelfBook({
  book,
  status,
  onDevice,
  coverUrl,
  living,
  progress,
  onCoverRequest,
  onPrefetch,
  onRate,
  onRemove,
}: LibraryBookProps & { progress: number }) {
  const actions = useBookActions(book, status, onRate);
  const lift = useBookLiftMenu(book, actions, { onDevice });
  const coverRef = useCoverRequest(book, coverUrl, onCoverRequest);
  return (
    <div
      ref={lift}
      data-cover-item="shelf"
      className="group relative w-[92px] shrink-0 md:w-[300px]"
    >
      <BookLink
        book={book}
        source="library-shelf"
        onPrefetch={onPrefetch}
        actions={actions}
        className="flex flex-col rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 md:flex-row md:items-end md:gap-4"
      >
        <span ref={coverRef} data-lift-preview="" data-preview-source="" className="block shrink-0">
          <BookCover
            book={book}
            coverUrl={coverUrl}
            living={living}
            motion="quiet"
            className={cn(
              "h-[138px] w-[92px] shrink-0 rounded-[3px] md:h-[126px] md:w-[84px]",
              COVER_SHADOW,
            )}
          />
        </span>
        <span className="min-w-0 flex-1 md:pr-6 md:pb-1">
          <h3 className="line-clamp-2 font-serif text-[18px] leading-[1.15] font-normal max-md:sr-only">
            {book.title}
          </h3>
          <span className="mt-1 block truncate text-[12.5px] text-muted-foreground max-md:sr-only">
            {book.author}
          </span>
          <Hairline value={progress} className="mt-3 w-full md:max-w-[160px]" />
          <span className="mt-1.5 block font-numeric text-[11.5px] text-muted-foreground tabular-nums">
            {Math.round(progress * 100)}%{" "}
            <span className="max-md:[@media(hover:hover)]:block max-md:[@media(hover:hover)]:not-empty:mt-1.5">
              <RatingMark bookId={book.id} rating={book.rating} />
            </span>
          </span>
        </span>
      </BookLink>
      <LibraryCoverActivity
        bookId={book.id}
        className="top-0 left-0 z-10 h-[138px] w-[92px] overflow-hidden rounded-[3px] md:h-[126px] md:w-[84px]"
      />
      <div className="absolute top-[152px] -right-1 md:top-0 md:right-0">
        <BookActions
          book={book}
          actions={actions}
          onDevice={onDevice}
          coverUrl={coverUrl}
          onRemove={onRemove}
          className="text-muted-foreground hover:text-foreground"
        />
      </div>
    </div>
  );
}

/** A book in the covers layout. */
export function BookTile({
  book,
  status,
  onDevice,
  coverUrl,
  living,
  onCoverRequest,
  onPrefetch,
  onRate,
  onRemove,
}: LibraryBookProps) {
  const actions = useBookActions(book, status, onRate);
  const lift = useBookLiftMenu(book, actions, { onDevice });
  const coverRef = useCoverRequest(book, coverUrl, onCoverRequest);
  return (
    <li ref={lift} data-cover-item="tile" className="group relative min-w-0">
      <BookLink
        book={book}
        source="library-card"
        onPrefetch={onPrefetch}
        actions={actions}
        className="block"
      >
        <span ref={coverRef} data-lift-preview="" data-preview-source="" className="block">
          <BookCover
            book={book}
            coverUrl={coverUrl}
            living={living}
            motion="quiet"
            className={cn(
              "aspect-[2/3] w-full rounded-[3px] group-focus-visible:ring-2 group-focus-visible:ring-ring",
              COVER_SHADOW,
            )}
          />
        </span>
        <h3 className="mt-2 [@media(hover:hover)]:pr-6 line-clamp-2 font-serif text-[15.5px] leading-[1.36] font-normal">
          {book.title}
        </h3>
        <span className="block truncate text-[12px] text-muted-foreground">{book.author}</span>
        <RatingMark bookId={book.id} rating={book.rating} />
      </BookLink>
      <LibraryCoverActivity
        bookId={book.id}
        className="inset-x-0 top-0 z-10 aspect-[2/3] overflow-hidden rounded-[3px]"
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[2/3]">
        <BookActions
          book={book}
          actions={actions}
          onDevice={onDevice}
          coverUrl={coverUrl}
          onRemove={onRemove}
          className="pointer-events-auto absolute top-[calc(100%+4px)] -right-1.5 text-muted-foreground hover:text-foreground"
        />
      </div>
    </li>
  );
}

/** A book in the list layout. */
export function BookRow({
  book,
  status,
  onDevice,
  coverUrl,
  lastRead,
  onCoverRequest,
  onPrefetch,
  onRate,
  onRemove,
}: LibraryBookProps & { lastRead: number | undefined }) {
  const actions = useBookActions(book, status, onRate);
  // The row has no surface of its own, so it lifts on a card.
  const lift = useBookLiftMenu(book, actions, { onDevice, plate: true });
  const coverRef = useCoverRequest(book, coverUrl, onCoverRequest);
  return (
    <li
      ref={lift}
      className="group relative flex h-14 items-center gap-4 border-b border-foreground/[0.06]"
    >
      <BookLink
        book={book}
        source="library-row"
        onPrefetch={onPrefetch}
        actions={actions}
        className="flex min-w-0 flex-1 items-center gap-3 focus-visible:underline"
      >
        <span data-preview-source="" className="shrink-0">
          <BookCover
            book={book}
            coverUrl={coverUrl}
            compact
            className="h-9 w-6 shrink-0 rounded-[2px] shadow-[0_1px_2px_rgb(0_0_0/0.14)]"
          />
        </span>
        <span ref={coverRef} className="min-w-0 truncate">
          <span className="font-serif text-[16px]">{book.title}</span>
          <span className="text-[12.5px] text-muted-foreground"> · {book.author}</span>
        </span>
        <RatingMark bookId={book.id} rating={book.rating} />
      </BookLink>
      <LibraryCoverActivity bookId={book.id} compact className="top-[10px] left-0 h-9 w-6" />
      <span className="w-28 text-[12.5px] text-muted-foreground max-md:hidden">
        {READING_STATUS_LABELS[status ?? "want-to-read"]}
      </span>
      <span className="w-28 text-right text-[12.5px] text-muted-foreground max-md:hidden">
        {lastRead ? formatDistanceToNowStrict(lastRead, { addSuffix: true }) : ""}
      </span>
      <BookActions
        book={book}
        actions={actions}
        onDevice={onDevice}
        coverUrl={coverUrl}
        onRemove={onRemove}
        className="text-muted-foreground hover:text-foreground"
      />
    </li>
  );
}
