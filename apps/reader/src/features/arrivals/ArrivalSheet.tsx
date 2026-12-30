import { EarlierTools } from "../earlier/Earlier";
import { useQueryClient } from "@tanstack/react-query";
import { preloadReader } from "@/features/reader/load-reader";
import { warmPaginationWorker } from "@/lib/pagination-v2/worker/pagination-worker-service";
import { getReadingFont } from "@/lib/reading-fonts";
import { prefetchReaderBook } from "@/features/reader/data/reader-cache/prefetch";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { getBook } from "@/lib/db";
import { whenIdle } from "@/lib/prefetch";
import { Check, CircleAlert } from "lucide-react";
import { PrinterMark } from "@/components/PrinterMark";
import { Button } from "@/components/ui/button";
import { DetentSheet } from "@/components/ui/detent-sheet";
import { CopyDetailsButton } from "@/features/library/ImportOutcomes";
import { useBinding, VolumeCanvas, type Binding } from "@/features/reader/volume/BookVolume";
import { useFileUrl } from "@/hooks/use-file-url";
import { describeImportError } from "@/lib/book-import-errors";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  arrivalError,
  arrivalHeadline,
  useArrival,
  useArrivalEnvironment,
  type Arrival,
} from "./arrival-store";
import { TypeCover, useSlowStep } from "./ArrivalTile";
import { coverKnown } from "./arrival-progress";
import type { IncomingJacket } from "@/features/reader/volume/arrival";
import { JacketFlight } from "./JacketFlight";
import { prefersReducedMotion } from "./engine/arrival-engine";
import { useCoverUrl } from "./cover-url";

export { loadBindingSheets } from "@/features/reader/volume/bind";

export interface ArrivalSheetProps {
  arrivalKey: string;
  /** Opens the book in the Reader. */
  onOpenBook: (bookId: string, title: string, jacket?: IncomingJacket) => void;
  /** The sheet has closed and the cover is in its place. */
  onDone: () => void;
  /** Opens the file picker, for a file that cannot become a book. */
  onChooseFile?: () => void;
}

/** The sheet holds the new cover until it goes to the Library or the reading prompt. */
export function ArrivalSheet({ arrivalKey, onOpenBook, onDone, onChooseFile }: ArrivalSheetProps) {
  const { records, source } = useArrivalEnvironment();
  const live = useArrival(arrivalKey);
  // The record can leave while the sheet closes; the sheet keeps its words.
  const [last, setLast] = useState(live);
  if (live && live !== last) setLast(live);
  const arrival = live ?? last;
  const [closing, setClosing] = useState<SheetPhase | null>(null);
  const isOpen = closing === null;
  const [opening, setOpening] = useState<HTMLCanvasElement | null>(null);
  const [landed, setLanded] = useState(false);
  const [ready, setReady] = useState(false);
  const land = useCallback(() => setLanded(true), []);
  useLayoutEffect(() => {
    if (landed && ready) onDone();
  }, [landed, ready, onDone]);
  const button = useRef<HTMLButtonElement>(null);
  const stage = arrival?.progress.stage;
  const isDuplicate = stage === "duplicate";
  const bookId = isDuplicate ? arrival?.existingBookId : arrival?.bookId;
  const saved = !!bookId && (stage === "ready" || isDuplicate);
  const { binding, cover } = useArrivalBinding(arrival, saved);
  const complete = stage === "failed" || (saved && !!(binding.paint || binding.failed));
  const phase = useSheetPhase(complete, closing);
  const client = useQueryClient();
  const { fontFamily, publisherBookStylingEnabled, matchPublisherBodyTextSize } =
    useReaderSettings().settings;
  const added = arrival?.bookId;
  useEffect(() => {
    if (!isOpen || !added) return;
    return whenIdle(() => {
      // A first import keeps Home visible, so LibraryPage has not warmed Reader.
      preloadReader();
      warmPaginationWorker([getReadingFont(fontFamily).stack]);
      void getBook(added)
        .then(
          (book) =>
            book &&
            prefetchReaderBook(client, book, {
              artifactLimit: 1,
              publisherBookStylingEnabled,
              matchPublisherBodyTextSize,
            }),
        )
        .catch(() => {});
    });
  }, [added, client, fontFamily, isOpen, publisherBookStylingEnabled, matchPublisherBodyTextSize]);

  // The same file again: the sheet says so and shows the copy you have, so
  // the grid needs no place for a book that is not coming.
  useEffect(() => {
    if (!isDuplicate) return;
    records.dismiss(arrivalKey);
    source.dismiss(arrivalKey);
  }, [arrivalKey, isDuplicate, records, source]);

  const close = () => {
    if (!isOpen) return;
    setClosing(phase);
    // The parent checks the key. Finish even if rotation replaces the sheet
    // with a wide notice during the exit spring.
    window.setTimeout(onDone, 450);
  };

  if (!arrival || phase === "hidden") return null;
  const headline = phase === "waiting" ? "Adding to your library" : arrivalHeadline(arrival);
  const read = () => {
    if (!bookId || !isOpen) return;
    const canvas = button.current?.querySelector("canvas[data-painted]");
    let jacket: IncomingJacket | undefined;
    // Existing copies can reopen at any location, without a reading prompt.
    if (
      !isDuplicate &&
      canvas instanceof HTMLCanvasElement &&
      binding.paint &&
      !prefersReducedMotion()
    ) {
      setOpening(canvas);
      setClosing(phase);
      jacket = { bookId, paint: binding.paint, onReady: () => setReady(true) };
      // Release even when the prompt never mounts (rotation, error, or back).
      window.setTimeout(onDone, 1400);
    } else close();
    records.settle(arrivalKey);
    onOpenBook(bookId, arrival.title ?? "", jacket);
  };

  return (
    <>
      <DetentSheet
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (open) return;
          records.present(arrivalKey, false);
          close();
        }}
        title={headline}
        titleHidden
      >
        <div
          className="flex flex-col gap-4 px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          data-arrival-sheet={phase === "waiting" ? phase : arrival.progress.stage}
          data-releasing-jacket={opening ? "" : undefined}
        >
          {phase === "waiting" ? (
            <AddingBook arrival={arrival} />
          ) : (
            <>
              <SheetBook
                arrival={arrival}
                binding={binding}
                cover={cover}
                button={button}
                onRead={bookId && isOpen ? read : undefined}
                opening={!!opening}
              />
              {stage === "failed" ? (
                <FailedActions
                  arrival={arrival}
                  onRetry={() => source.retry(arrivalKey)}
                  onChooseFile={
                    onChooseFile &&
                    (() => {
                      // You moved on: the file leaves no place in the grid.
                      records.dismiss(arrivalKey);
                      source.dismiss(arrivalKey);
                      close();
                      onChooseFile();
                    })
                  }
                  onClose={close}
                />
              ) : (
                <Button
                  size="lg"
                  press="row"
                  className="w-full rounded-full"
                  faceClassName="h-11 w-full rounded-full text-[15px]"
                  disabled={!bookId}
                  onClick={read}
                >
                  Read now
                </Button>
              )}
            </>
          )}
        </div>
      </DetentSheet>
      {opening && <JacketFlight from={opening} onLand={land} />}
    </>
  );
}

type SheetPhase = "hidden" | "waiting" | "complete";

// Fast imports enter once. If progress has started to slide in, let that
// spring settle before the sheet changes height. Freeze the phase on exit.
function useSheetPhase(complete: boolean, closing: SheetPhase | null): SheetPhase {
  const [progress, setProgress] = useState<"quiet" | "entering" | "settled">("quiet");
  // A retry keeps the existing sheet instead of replaying the entrance.
  if (complete && progress === "quiet") setProgress("settled");
  const pending = !complete && progress === "quiet";
  useEffect(() => {
    if (closing) return;
    if (progress === "entering") {
      const timer = window.setTimeout(() => setProgress("settled"), 450);
      return () => window.clearTimeout(timer);
    }
    if (!pending) return;
    const timer = window.setTimeout(() => setProgress("entering"), 650);
    return () => window.clearTimeout(timer);
  }, [pending, closing, progress]);

  if (closing) return closing;
  if (progress === "entering") return "waiting";
  if (complete) return "complete";
  return progress === "quiet" ? "hidden" : "waiting";
}

function AddingBook({ arrival }: { arrival: Arrival }) {
  const slowStep = useSlowStep(arrival);
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-3 text-sm font-medium">
      <PrinterMark mark="book" selected className="size-6 motion-safe:animate-pulse" />
      {slowStep ?? "Adding to your library"}
    </div>
  );
}

const SHEET_BUTTON = "h-11 rounded-full text-[15px]";

/** What a failed file offers: another try only where it can work. */
function FailedActions({
  arrival,
  onRetry,
  onChooseFile,
  onClose,
}: {
  arrival: Arrival;
  onRetry: () => void;
  onChooseFile: (() => void) | undefined;
  onClose: () => void;
}) {
  const error = arrivalError(arrival);
  if (!describeImportError(error).retry)
    return (
      <Button size="lg" className={cn(SHEET_BUTTON, "w-full")} onClick={onChooseFile ?? onClose}>
        {onChooseFile ? "Choose another file" : "Close"}
      </Button>
    );
  return (
    <div className="flex gap-3">
      {error.kind === "unexpected" && (
        <CopyDetailsButton
          error={error}
          fileName={arrival.fileName}
          className={cn(SHEET_BUTTON, "flex-1")}
        />
      )}
      <Button size="lg" className={cn(SHEET_BUTTON, "flex-1")} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function chapterCount(arrival: Arrival) {
  return arrival.chapters
    ? `${arrival.chapters} chapter${arrival.chapters === 1 ? "" : "s"}`
    : undefined;
}

function useArrivalBinding(arrival: Arrival | undefined, savedBook: boolean) {
  const saved = useFileUrl(arrival?.existingCover ?? undefined, { skip: !arrival?.existingCover });
  const imported = useCoverUrl(arrival?.cover ?? null);
  const duplicate = arrival?.progress.stage === "duplicate";
  const cover = duplicate ? saved.url : (imported ?? undefined);
  const known = duplicate
    ? !arrival.existingCover || !!saved.url || !!saved.error
    : arrival && coverKnown(arrival.progress.stage);
  // Bind once the publisher's artwork is known. A file name is never a jacket.
  const binding = useBinding(
    known && arrival
      ? {
          title: arrival.title ?? "",
          author: arrival.author ?? "",
          chapter: chapterCount(arrival),
          cover,
        }
      : null,
  );
  // A stalled texture or font must never prevent reading a saved book.
  // Once the flat cover is visible, keep it even if the texture arrives late.
  const [expired, setExpired] = useState(false);
  const waiting = savedBook && !binding.paint && !binding.failed;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setExpired(true), 2500);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  return { binding: expired ? { failed: true, paint: undefined } : binding, cover };
}

function SheetBook({
  arrival,
  binding,
  cover,
  button,
  onRead,
  opening,
}: {
  arrival: Arrival;
  binding: Binding;
  cover?: string;
  button: React.RefObject<HTMLButtonElement | null>;
  onRead?: () => void;
  opening: boolean;
}) {
  const stage = arrival.progress.stage;
  const title = arrival.title ?? arrival.fileName.replace(/\.epub$/i, "");
  const author = arrival.author ?? "";
  const chapters = chapterCount(arrival);
  const failure = stage === "failed" ? describeImportError(arrivalError(arrival)) : null;
  const duplicate = stage === "duplicate";
  return (
    <div className="text-center">
      <div role="status" className="flex items-center justify-center gap-1.5 text-sm font-medium">
        {(stage === "ready" || duplicate) && (
          <Check aria-hidden size={16} className="text-green-700 dark:text-green-400" />
        )}
        {failure && <CircleAlert aria-hidden size={16} />}
        {arrivalHeadline(arrival)}
      </div>
      {!failure && (
        <button
          type="button"
          aria-label={`Open ${title}`}
          ref={button}
          disabled={!onRead}
          onClick={onRead}
          className={cn(
            "mx-auto my-2 grid size-[clamp(7.5rem,calc(50dvh-16rem),12rem)] touch-manipulation place-items-center rounded-xl focus-visible:ring-2 focus-visible:ring-ring",
            opening && "invisible",
          )}
        >
          <VolumeCanvas
            binding={binding}
            initiallyOpen={false}
            open={false}
            delay={0}
            openOffset={0}
            size={384}
            className="arrival-jacket size-full drop-shadow-[0_2px_2px_#0002,0_8px_8px_#0002]"
            fallback={
              cover ? (
                <img src={cover} alt="" className="h-4/5 rounded-sm shadow-md" />
              ) : (
                <TypeCover
                  title={title}
                  author={author}
                  className="aspect-[2/3] h-4/5 rounded-sm shadow-md"
                />
              )
            }
          />
        </button>
      )}
      <h2
        className={cn(
          "line-clamp-2 font-serif text-[23px] leading-[1.38] text-balance wrap-anywhere",
          failure && "mt-5",
        )}
      >
        {title}
      </h2>
      {failure ? (
        <>
          <p className="mt-2 text-sm font-medium">{failure.title}</p>
          <p className="mt-1 text-sm text-muted-foreground" data-arrival-detail="">
            {failure.what} {failure.next}
          </p>
        </>
      ) : (
        <p className="mt-0.5 flex min-h-[1lh] justify-center gap-1.5 text-sm text-muted-foreground">
          <span className="truncate">{author}</span>
          {author && chapters && <span aria-hidden>·</span>}
          <span className="shrink-0" data-arrival-detail="">
            {chapters}
          </span>
        </p>
      )}
      {!failure && (
        <EarlierTools arrival bookId={arrival.bookId ?? arrival.existingBookId ?? undefined} />
      )}
    </div>
  );
}
