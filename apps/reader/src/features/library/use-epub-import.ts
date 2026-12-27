import { readerPath } from "@/lib/book-url";
import { countOutcomes, importSummary, ImportProblems, type ImportOutcome } from "./ImportOutcomes";
import { ArrivalNotice, ArrivalNoticeKeeper } from "@/features/arrivals/ArrivalNotice";
import {
  LazyArrivalSheet,
  preloadArrivals,
  preloadArrivingCover,
} from "@/features/arrivals/LazyArrivingCover";
import { IncomingJacketContext, type IncomingJacket } from "@/features/reader/volume/arrival";
import { readerCheckpointKeys } from "@/features/reader/data/reader-cache/checkpoint-keys";
import { bookKeys } from "@/hooks/use-book-loader";
import { useCompactWindow } from "@/hooks/use-compact-window";
import { useToast } from "@/hooks/use-toast";
import { markEpubPreparationReady } from "@/hooks/use-epub-processor";
import { importBooks } from "@/lib/background-activity";
import { appArrivals } from "@/lib/book-arrivals";
import { asBookImportError, BookImportError } from "@/lib/book-import-errors";
import { DuplicateBookError } from "@/lib/book-service";
import { beginReaderTrace } from "@/lib/reader-performance-trace";
import type { Book } from "@/lib/db";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { enterReadingFullscreen } from "@/features/reader/reading-fullscreen";

/** Every import says how it went in this one toast, changed in place. */
const IMPORT_TOAST = "book-import";

const isEpubName = (file: File) => file.name.toLowerCase().endsWith(".epub");

async function settle(fileName: string, work: Promise<Book>): Promise<ImportOutcome> {
  try {
    return { fileName, status: "added", book: await work };
  } catch (error) {
    if (error instanceof DuplicateBookError)
      return { fileName, status: "duplicate", book: error.existingBook };
    return { fileName, status: "failed", error: asBookImportError(error) };
  }
}

interface EpubImportContextValue {
  isProcessing: boolean;
  importFiles: (files: FileList | readonly File[]) => Promise<void>;
  openFilePicker: () => void;
  /**
   * On a wide window, the notice of one book that arrived on its own. The
   * Library places it after its header, where a keyboard soon reaches it.
   */
  arrivalNotice: ReactNode;
}

const EpubImportContext = createContext<EpubImportContextValue | null>(null);

/**
 * Coordinates EPUB imports for both the persistent sidebar and Library drop
 * target. Each file is a job, and its place in the Library shows at once.
 * One book on a phone arrives in the arrival sheet, which says how it went;
 * on a wider window it arrives in its place in the grid, and a notice says
 * how it went. Several fill the grid and end in one toast, which says why
 * a file was not added behind See why.
 */
export function EpubImportProvider({ children }: { children: ReactNode }) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [problems, setProblems] = useState<readonly ImportOutcome[] | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  // The book that arrives on its own, in the sheet or the notice.
  const [singleBook, setSingleBook] = useState<{ key: string; jacket?: IncomingJacket } | null>(
    null,
  );
  const arrivalKey = singleBook?.key ?? null;
  // The phone layout of the shared size classes: below 600 px one book
  // arrives in a sheet. The choice follows the window, also mid-arrival.
  const compact = useCompactWindow();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const archive =
    location.pathname === "/" && new URLSearchParams(location.search).get("filter") === "archive";
  const { toast, dismiss } = useToast();

  // Each book stands in its place on the shelf as soon as it is ready,
  // also after Try again, not when the batch ends.
  useEffect(() => {
    const shelved = new Set<string>();
    return appArrivals.subscribe(() => {
      for (const { key, bookId } of appArrivals.getSnapshot()) {
        if (!bookId || shelved.has(key)) continue;
        shelved.add(key);
        // A reimport reuses the ID. Drop the old position and any failed
        // lookup before the Reader captures its initial page, also on retry.
        for (const queryKey of [
          bookKeys.detail(bookId),
          readerCheckpointKeys.currentDevice(bookId),
          readerCheckpointKeys.book(bookId),
        ]) {
          if (queryClient.getQueryState(queryKey))
            queryClient.removeQueries({ queryKey, exact: true, type: "inactive" });
        }
        void queryClient.invalidateQueries({ queryKey: bookKeys.list() });
      }
    });
  }, [queryClient]);

  const importFiles = useCallback(
    async (chosen: FileList | readonly File[]) => {
      if (isProcessing || chosen.length === 0) return;

      const allFiles = Array.from(chosen);
      const epubFiles = allFiles.filter(isEpubName);

      if (epubFiles.length === 0) {
        toast({
          id: IMPORT_TOAST,
          message: "Only EPUB files can be added.",
          variant: "destructive",
        });
        return;
      }

      dismiss("book-removed");
      setIsProcessing(true);
      const arrivals = importBooks(epubFiles, archive);
      // One file on its own arrives in a sheet or a notice; several fill
      // the grid, and a file that is not an EPUB is one of several, so the
      // toast says so.
      const single = allFiles.length === 1;
      if (compact && single) preloadArrivals();
      else preloadArrivingCover();
      if (archive) void navigate("/?filter=archive", { replace: true });
      else void navigate("/");
      if (single) {
        setSingleBook({ key: arrivals.keys[0]! });
      } else if (!compact) {
        // A batch takes the place of the last book's notice.
        setSingleBook(null);
      }

      try {
        // In the order chosen. A file without an .epub name is not tried.
        const outcomes: ImportOutcome[] = [];
        for (const file of allFiles) {
          const index = epubFiles.indexOf(file);
          const outcome =
            index === -1
              ? ({
                  fileName: file.name,
                  status: "failed",
                  error: new BookImportError({
                    kind: "not-epub",
                    format: "name",
                  }),
                } as const)
              : await settle(file.name, arrivals.outcomes[index]!);
          if (outcome.status === "added") markEpubPreparationReady(queryClient, outcome.book);
          outcomes.push(outcome);
        }

        // The sheet or the notice says how it went, and offers Read now.
        if (single) return;

        const counts = countOutcomes(outcomes);
        if (counts.added > 0) {
          await queryClient.invalidateQueries({ queryKey: ["books"] });
          // You may have opened a book since the places came; the
          // confirmation comes with the last cover.
          await arrivals.rested();
        }

        const notAdded = outcomes.filter((outcome) => outcome.status !== "added");
        const bookToOpen =
          counts.added === 1 ? outcomes.find((outcome) => outcome.status === "added")!.book : null;
        toast({
          id: IMPORT_TOAST,
          message: importSummary(counts),
          variant: counts.added === 0 && counts.failed > 0 ? "destructive" : "default",
          ...(counts.failed > 0
            ? {
                duration: 10000,
                action: {
                  label: "See why",
                  onClick: () => {
                    setProblems(notAdded);
                    setShowProblems(true);
                  },
                },
              }
            : bookToOpen
              ? {
                  duration: 10000,
                  action: {
                    label: "Open book",
                    onClick: () => {
                      enterReadingFullscreen();
                      void navigate(readerPath(bookToOpen.id, bookToOpen.title));
                    },
                  },
                }
              : {}),
        });
      } finally {
        arrivals.end();
        setIsProcessing(false);
      }
    },
    [archive, compact, dismiss, isProcessing, navigate, queryClient, toast],
  );

  const openFilePicker = useCallback(() => {
    if (isProcessing) return;
    if (compact) preloadArrivals();
    else preloadArrivingCover();

    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".epub";
    input.multiple = true;
    input.style.position = "absolute";
    input.style.opacity = "0";
    input.style.pointerEvents = "none";
    document.body.appendChild(input);

    const removeInput = () => {
      if (input.isConnected) input.remove();
    };

    input.onchange = () => {
      if (input.files) void importFiles(input.files);
      removeInput();
    };
    input.addEventListener("cancel", removeInput, { once: true });
    input.click();
  }, [compact, importFiles, isProcessing]);

  const arrival = useMemo(
    () =>
      arrivalKey === null
        ? null
        : {
            key: arrivalKey,
            arrivalKey,
            onOpenBook: (bookId: string, title: string, jacket?: IncomingJacket) => {
              if (jacket)
                setSingleBook((current) =>
                  current?.key === arrivalKey ? { ...current, jacket } : current,
                );
              enterReadingFullscreen();
              beginReaderTrace({
                bookId,
                bookTitle: title,
                source: compact ? "arrival-sheet" : "arrival-notice",
              });
              void navigate(readerPath(bookId, title));
            },
            onChooseFile: openFilePicker,
            // A sheet or notice closing late leaves a newer book's open.
            onDone: () =>
              setSingleBook((current) => (current?.key === arrivalKey ? null : current)),
          },
    [arrivalKey, compact, navigate, openFilePicker],
  );

  // Rotating out of compact mode during a flight must not reopen the sheet.
  if (!compact && singleBook?.jacket) setSingleBook(null);

  const arrivalNotice = useMemo(
    () =>
      createElement(
        AnimatePresence,
        { mode: "wait" },
        arrival && !compact ? createElement(ArrivalNotice, arrival) : null,
      ),
    [arrival, compact],
  );

  const value = useMemo<EpubImportContextValue>(
    () => ({ isProcessing, importFiles, openFilePicker, arrivalNotice }),
    [arrivalNotice, importFiles, isProcessing, openFilePicker],
  );

  return createElement(
    EpubImportContext.Provider,
    { value },
    createElement(
      IncomingJacketContext.Provider,
      { value: compact ? singleBook?.jacket : undefined },
      children,
    ),
    arrival && compact ? createElement(LazyArrivalSheet, arrival) : null,
    // The notice shows with the Library page; its book is kept here.
    arrival && !compact
      ? createElement(ArrivalNoticeKeeper, {
          key: arrival.key,
          arrivalKey: arrival.arrivalKey,
        })
      : null,
    problems
      ? createElement(ImportProblems, {
          outcomes: problems,
          isOpen: showProblems,
          onOpenChange: setShowProblems,
        })
      : null,
  );
}

export function useEpubImport(): EpubImportContextValue {
  const context = useContext(EpubImportContext);
  if (!context) {
    throw new Error("useEpubImport must be used within EpubImportProvider");
  }
  return context;
}
