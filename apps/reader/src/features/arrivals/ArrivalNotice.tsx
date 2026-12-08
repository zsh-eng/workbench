import { Button } from "@/components/ui/button";
import { CopyDetailsButton } from "@/features/library/ImportOutcomes";
import { COVER_SHADOW } from "@/features/library/LibraryBooks";
import { useFileUrl } from "@/hooks/use-file-url";
import { describeImportError } from "@/lib/book-import-errors";
import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  FolderOpen,
  RotateCw,
  X,
  type LucideIcon,
} from "lucide-react";
import { motion, useIsPresent } from "motion/react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  arrivalError,
  arrivalHeadline,
  useArrival,
  useArrivalEnvironment,
  type Arrival,
} from "./arrival-store";
import { useSlowStep } from "./ArrivalTile";
import { useCoverUrl } from "./cover-url";

export interface ArrivalNoticeProps {
  arrivalKey: string;
  onOpenBook: (bookId: string, title: string) => void;
  /** Opens the file picker, for a file that cannot become a book. */
  onChooseFile?: () => void;
  /** The notice has closed. */
  onDone: () => void;
}

/**
 * The book an open notice shows, as `ArrivalNoticeKeeper` last saw it.
 */
const shown = new Map<string, Arrival>();

/**
 * Keeps the notice's book while the notice is open. The book's record
 * leaves a few seconds after its batch, and the notice leaves with the
 * Library page and comes back with it, so the import provider, which stays,
 * mounts this beside the page: it follows the book through every step and
 * keeps its last state until the notice closes.
 */
export function ArrivalNoticeKeeper({ arrivalKey }: { arrivalKey: string }) {
  const { records, source } = useArrivalEnvironment();
  const live = useArrival(arrivalKey);
  useEffect(() => {
    if (live) shown.set(arrivalKey, live);
  }, [arrivalKey, live]);
  useEffect(() => () => void shown.delete(arrivalKey), [arrivalKey]);

  // The same file again: the notice shows the copy you have, so the grid
  // needs no place for a book that is not coming.
  const isDuplicate = live?.progress.stage === "duplicate";
  useEffect(() => {
    if (!isDuplicate) return;
    records.dismiss(arrivalKey);
    source.dismiss(arrivalKey);
  }, [arrivalKey, isDuplicate, records, source]);
  return null;
}

/**
 * One book on its own, on a wide window. The book arrives in its place in
 * the grid, as a batch's do, and this notice says what arrived: the cover
 * small, the title, the author and Read now, in the surface of the
 * Reader's "Continue at p." prompt. It is not modal and takes no focus.
 * It floats at the bottom right, on the Library's right edge, away from
 * the reading shelf and the top of the covers, where a new book lands.
 * It stays until you use it or close it. The same file again offers the
 * copy you have. A file that fails says why and what to do: Try again when
 * the same file can work, Choose another file when it cannot.
 */
export function ArrivalNotice({
  arrivalKey,
  onOpenBook,
  onChooseFile,
  onDone,
}: ArrivalNoticeProps) {
  const { records, source } = useArrivalEnvironment();
  const known = useArrival(arrivalKey) ?? shown.get(arrivalKey);
  // On its way out the notice keeps its words, as the keeper has gone.
  const [last, setLast] = useState(known);
  if (known && known !== last) setLast(known);
  const arrival = known ?? last;
  const present = useIsPresent();
  // Where focus was before it came into the notice, to go back there.
  const cameFrom = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // A book the keeper never saw, as after a phone's sheet let it go.
  const missing = !arrival;
  useEffect(() => {
    if (missing) onDone();
  }, [missing, onDone]);

  if (!arrival) return null;
  const stage = arrival.progress.stage;
  const bookId =
    stage === "duplicate" ? arrival.existingBookId : arrival.bookId;
  const title = arrival.title ?? arrival.fileName.replace(/\.epub$/i, "");
  const failure =
    stage === "failed" ? describeImportError(arrivalError(arrival)) : null;
  const headline = arrivalHeadline(arrival);

  const close = (byKeyboard: boolean) => {
    // A keyboard that closed the notice goes back to where it came from.
    const back = cameFrom.current;
    onDone();
    if (byKeyboard && back?.isConnected) back.focus({ preventScroll: true });
  };
  const read = () => {
    if (!bookId) return;
    records.settle(arrivalKey);
    onOpenBook(bookId, arrival.title ?? "");
    onDone();
  };
  const retry = (byKeyboard: boolean) => {
    // Retrying swaps this button for a disabled "Read now"; keep keyboard
    // focus inside the notice so Escape and Tab still start from here.
    if (byKeyboard) closeRef.current?.focus({ preventScroll: true });
    source.retry(arrivalKey);
  };
  const chooseFile = (byKeyboard: boolean) => {
    if (!onChooseFile) return;
    const back = cameFrom.current;
    // You moved on: the file leaves no place in the grid.
    records.dismiss(arrivalKey);
    source.dismiss(arrivalKey);
    onDone();
    if (byKeyboard && back?.isConnected) back.focus({ preventScroll: true });
    onChooseFile();
  };

  const action = failure ? (
    failure.retry ? (
      <NoticeAction
        icon={RotateCw}
        onClick={(event) => retry(event.detail === 0)}
      >
        Try again
      </NoticeAction>
    ) : onChooseFile ? (
      <NoticeAction
        icon={FolderOpen}
        onClick={(event) => chooseFile(event.detail === 0)}
      >
        Choose another file
      </NoticeAction>
    ) : null
  ) : (
    <NoticeAction icon={BookOpen} disabled={!bookId} onClick={read}>
      Read now
    </NoticeAction>
  );

  return (
    <motion.section
      aria-label={headline}
      data-arrival-notice={stage}
      // On its way out it takes no more presses.
      inert={!present}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: MOTION.enter }}
      exit={{ opacity: 0, y: 4, transition: MOTION.exit }}
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof Node && event.currentTarget.contains(from)) return;
        cameFrom.current = from instanceof HTMLElement ? from : null;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        close(true);
      }}
      className={cn(
        "fixed right-4 bottom-5 z-40 w-[min(27rem,calc(100%_-_2rem))] rounded-xl border border-border/80 bg-background p-2 shadow-lg",
        // On the right edge of the Library's frame (APP_PAGE_FRAME).
        "md:right-[max(3rem,calc((100%_-_1160px)/2_+_3rem))]",
      )}
    >
      {/* Read once the import has an answer. It is on the page from the
          notice's first frame, so the answer is announced. */}
      <p role="status" className="sr-only">
        {announcement(arrival, title)}
      </p>
      <div className="flex items-center gap-3">
        <NoticeCover arrival={arrival} />
        <NoticeWords arrival={arrival} title={title} headline={headline} />
        <div className="flex shrink-0 items-center gap-0.5">
          {action}
          {action && (
            <span
              className="h-3.5 w-px shrink-0 bg-border"
              aria-hidden="true"
            />
          )}
          <Button
            ref={closeRef}
            variant="ghost"
            size="icon-sm"
            title="Close (Esc)"
            aria-label="Close"
            // A click from Enter or Space has no presses to count.
            onClick={(event) => close(event.detail === 0)}
            className="size-8 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>
      {failure && (
        // Under the words, as wide as the notice allows.
        <div className="pt-1.5 pr-2 pb-1 pl-[3.25rem]">
          <p
            className="text-[12px] leading-snug text-pretty text-muted-foreground"
            data-arrival-detail=""
          >
            {failure.title === headline
              ? failure.next
              : `${failure.what} ${failure.next}`}
          </p>
          {arrivalError(arrival).kind === "unexpected" && (
            <CopyDetailsButton
              error={arrivalError(arrival)}
              fileName={arrival.fileName}
              className="mt-1.5 -ml-2.5 h-8 gap-2 bg-transparent px-2.5 text-xs hover:bg-muted [&>span:first-child]:size-3.5 [&>span:first-child]:text-muted-foreground"
            />
          )}
        </div>
      )}
    </motion.section>
  );
}

/** What a screen reader hears once the import has an answer. */
function announcement(arrival: Arrival, title: string): string {
  switch (arrival.progress.stage) {
    case "ready":
      return `${title} is in your library.`;
    case "duplicate":
      return `${title} is already in your library.`;
    case "failed": {
      const failure = describeImportError(arrivalError(arrival));
      return `Couldn’t add ${title}. ${failure.what} ${failure.next}`;
    }
    default:
      return "";
  }
}

/** The prompt's action: a quiet button with its icon, as "Continue at p.". */
function NoticeAction({
  icon: Icon,
  disabled,
  onClick,
  children,
}: {
  icon: LucideIcon;
  disabled?: boolean;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      className="h-8 gap-2 rounded-full pr-3 pl-2.5 text-xs hover:bg-muted"
    >
      <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
      {children}
    </Button>
  );
}

function NoticeWords({
  arrival,
  title,
  headline,
}: {
  arrival: Arrival;
  title: string;
  headline: string;
}) {
  const slowStep = useSlowStep(arrival);
  const failure =
    arrival.progress.stage === "failed"
      ? describeImportError(arrivalError(arrival))
      : null;
  // An unexpected failure is titled as the headline is; its line says
  // what happened instead.
  const line = failure
    ? failure.title === headline
      ? failure.what
      : failure.title
    : (slowStep ?? arrival.author ?? " ");
  return (
    <div className="min-w-0 flex-1">
      <p className="truncate text-[12px] leading-4 text-muted-foreground">
        {headline}
      </p>
      <p
        data-arrival-title=""
        className={cn(
          "truncate font-serif text-[15px] leading-5",
          arrival.title === null && "text-muted-foreground",
        )}
      >
        {title}
      </p>
      <p
        className={cn(
          "truncate text-[12px] leading-4 text-muted-foreground",
          failure && "font-medium text-foreground",
        )}
      >
        {line}
      </p>
    </div>
  );
}

/**
 * The cover, small: the EPUB's own once it is read, or the copy you have.
 * The grid draws the arrival; here the cover simply appears.
 */
function NoticeCover({ arrival }: { arrival: Arrival }) {
  const stage = arrival.progress.stage;
  const duplicate = stage === "duplicate";
  // A file that failed is no book yet: paper, as its place in the grid.
  const own = useCoverUrl(
    duplicate || stage === "failed" ? null : arrival.cover,
  );
  const { url: existing } = useFileUrl(arrival.existingCover ?? undefined, {
    skip: !duplicate || !arrival.existingCover,
  });
  const url = duplicate ? existing : own;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block h-[60px] w-10 shrink-0 overflow-hidden rounded-[3px] bg-secondary",
        COVER_SHADOW,
        stage === "failed" && "opacity-45",
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="size-full object-cover select-none"
        />
      ) : arrival.title !== null && stage !== "failed" ? (
        // The title set in type, as the Library draws a small cover.
        <span className="line-clamp-5 p-1 font-serif text-[6px] leading-[0.95] font-medium tracking-tight text-secondary-foreground">
          {arrival.title}
        </span>
      ) : null}
    </span>
  );
}
