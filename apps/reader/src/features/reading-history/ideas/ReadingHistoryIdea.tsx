import { DetentSheet } from "@/components/ui/detent-sheet";
import {
  SAMPLE_CHAPTER_ENTRIES,
  SAMPLE_CHAPTER_START_PAGES,
} from "@/features/elements/specimens/sample-book-fixture";
import {
  SAMPLE_BOOK_TITLE,
  SamplePage,
} from "@/features/elements/specimens/SamplePage";
import { ReaderControlMenu } from "@/features/reader/ReaderControlMenu";
import { MEDIUM_DETENT } from "@/features/reader/ReaderDetentSheets";
import { ReaderHeader } from "@/features/reader/ReaderHeader";
import { BookHistory } from "@/features/reading-history/BookHistory";
import type { Book } from "@/lib/db";
import { getReadingFont } from "@/lib/reading-fonts";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { createHistorySample } from "./history-sample";
import { HistoryArc } from "./HistoryArc";
import { HistoryFolded, HistoryLedger, HistoryRail } from "./HistoryQuiet";
import { HistoryTrace } from "./HistoryTrace";

/** `none` is Reader tools as they ship, with no History. */
type Variant =
  | "none"
  | "rail"
  | "ledger"
  | "folded"
  | "trace"
  | "diary"
  | "arc";
const VARIANTS: readonly Variant[] = [
  "none",
  "rail",
  "ledger",
  "folded",
  "trace",
  "diary",
  "arc",
];

const SAMPLE_BOOK: Book = {
  id: "sample",
  sourceFileId: "sample" as Book["sourceFileId"],
  title: SAMPLE_BOOK_TITLE,
  author: "Lewis Carroll",
  fileSize: 0,
  dateAdded: 0,
  metadata: {},
  manifest: [],
  spine: [],
  toc: [],
  cover: null,
};

/**
 * Design ideas → Reading history. The phone Reader on the sample book with
 * Reader tools open; tools gain a History card, and History opens over them
 * as `?variant=` says: `rail`, `ledger` or `folded` (the quiet ones),
 * `trace`, `diary` or `arc`. `none` is the tools as they ship. The history
 * is made up (history-sample.ts).
 */
export function ReadingHistoryIdea() {
  const [params] = useSearchParams();
  const raw = params.get("variant") as Variant | null;
  const variant = raw && VARIANTS.includes(raw) ? raw : "trace";
  const history = useMemo(() => createHistorySample(), []);
  const [open, setOpen] = useState<"tools" | "history" | null>(null);

  // Tools first, then History over them, as a reader would get there.
  useEffect(() => {
    const timers = [window.setTimeout(() => setOpen("tools"), 300)];
    if (variant !== "none" && params.get("open") !== "tools")
      timers.push(window.setTimeout(() => setOpen("history"), 1200));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [variant, params]);

  const page =
    variant === "diary" ? (
      <BookHistory history={history} />
    ) : variant === "rail" ? (
      <HistoryRail history={history} />
    ) : variant === "ledger" ? (
      <HistoryLedger history={history} />
    ) : variant === "folded" ? (
      <HistoryFolded history={history} />
    ) : variant === "arc" ? (
      <HistoryArc history={history} />
    ) : (
      <HistoryTrace history={history} />
    );

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage
        typography={{
          fontSize: 17,
          lineHeight: 1.6,
          fontFamily: getReadingFont("lora").stack,
        }}
      />
      <ReaderHeader
        chromeVisible
        bookTitle={SAMPLE_BOOK_TITLE}
        isMobile
        onBackToLibrary={() => {}}
        isMenuOpen={open !== null}
        onOpenMenu={() => setOpen("tools")}
      />
      <DetentSheet
        isOpen={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
        title="Reader tools"
        titleHidden
      >
        <ReaderControlMenu
          book={SAMPLE_BOOK}
          status="reading"
          chapterTitle={SAMPLE_CHAPTER_ENTRIES[7].title}
          pages={{ current: history.currentPage, total: history.totalPages }}
          chapterStartPages={SAMPLE_CHAPTER_START_PAGES}
          fontFamily="lora"
          fontSize={17}
          onOpenContents={() => {}}
          onOpenBookActions={() => {}}
          onOpenSettings={() => {}}
          onOpenNotes={() => {}}
          onOpenSearch={() => {}}
          history={
            variant === "none"
              ? undefined
              : {
                  startedAt: history.startedAt,
                  activeMs: history.activeMs,
                  days: history.days,
                  now: history.now,
                }
          }
          onOpenHistory={() => setOpen("history")}
        />
      </DetentSheet>
      <DetentSheet
        isOpen={open === "history"}
        onOpenChange={(next) => {
          if (!next) setOpen("tools");
        }}
        title="History"
        snapPoints={[MEDIUM_DETENT]}
        height="tall"
        stacked
        bare
        onBack={() => setOpen("tools")}
        backLabel="Back to reader tools"
      >
        {page}
      </DetentSheet>
    </div>
  );
}
