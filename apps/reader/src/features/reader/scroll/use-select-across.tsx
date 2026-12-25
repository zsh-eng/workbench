import type { FontConfig, ResolvedSpread } from "@/lib/pagination-v2";
import { useEffect, useRef, type RefObject } from "react";
import type { ReaderSessionChapterAccess } from "../hooks/use-reader-session";
import { SelectionCue } from "./SelectionCue";
import {
  canonicalBlockRanges,
  usePageBreakSelection,
  type PageBreakSelection,
  type ResolvedSelectionRange,
} from "./use-page-break-selection";
import type { useReaderScrollMode } from "./use-reader-scroll-mode";

type ScrollMode = ReturnType<typeof useReaderScrollMode>;

/** A beat to see the new highlight in the column before pages return. */
const RETURN_AFTER_KEEP_MS = 520;
const RETURN_AFTER_DISMISS_MS = 160;

/**
 * A selection at a page break can extend through the sentence. Reader
 * shows the complete selection in the column and returns to pages when
 * the reader keeps or dismisses it.
 */
export function useSelectAcross({
  enabled,
  isMobile,
  scrollMode,
  stageContentRef,
  spread,
  chapterAccess,
  fontConfig,
  publisherBookStylingEnabled,
  annotation,
  notesActive,
}: {
  enabled: boolean;
  isMobile: boolean;
  scrollMode: ScrollMode;
  stageContentRef: RefObject<HTMLDivElement | null>;
  spread: ResolvedSpread | null;
  chapterAccess: ReaderSessionChapterAccess;
  fontConfig: FontConfig;
  publisherBookStylingEnabled: boolean;
  annotation: {
    kind: "idle" | "creating" | "active";
    resolveSelectionRange: (
      selection: Selection,
    ) => ResolvedSelectionRange | null;
  };
  /** A note composer or the notebook is open over the reader. */
  notesActive: boolean;
}) {
  const { preview, measure } = usePageBreakSelection({
    enabled: enabled && scrollMode.selectAcrossPagesAvailable,
    stageContentRef,
    spread,
    chapterAccess,
    fontConfig,
    publisherBookStylingEnabled,
    resolveSelectionRange: annotation.resolveSelectionRange,
  });
  // The cue belongs with the highlight tools.
  const offered = annotation.kind === "creating" ? preview : null;

  // The column is made ready while the cue shows, so a tap opens it soon.
  const { prepareColumn } = scrollMode;
  const offeredChapter = offered?.chapterIndex ?? null;
  useEffect(() => {
    prepareColumn(offeredChapter);
  }, [offeredChapter, prepareColumn]);

  // The visit to the column. It ends once the selection is a highlight or
  // a note, or is gone.
  const kept = useRef(false);
  const idle = annotation.kind === "idle" && !notesActive;
  const { canEndExcursion, endExcursion } = scrollMode;
  useEffect(() => {
    if (!canEndExcursion || !idle) return;
    const timer = window.setTimeout(
      () => endExcursion(kept.current ? "kept" : "dismissed"),
      kept.current ? RETURN_AFTER_KEEP_MS : RETURN_AFTER_DISMISS_MS,
    );
    return () => window.clearTimeout(timer);
  }, [canEndExcursion, endExcursion, idle]);

  const capture = () => {
    // The preview waits for the handles to settle. A tap can beat its timer.
    const from = measure();
    return from && from.continuation.edge === offered?.continuation.edge
      ? from
      : null;
  };
  const visit = (from: PageBreakSelection | null) => {
    if (!from) return;
    const text = chapterAccess.getCanonicalText(from.chapterIndex);
    if (!text) return;
    const { continuation } = from;
    const entered = scrollMode.enterWithSelection(from.pageIndex, {
      locators: from.locators,
      extension: {
        edge: continuation.edge,
        start: continuation.start,
        end: continuation.end,
        text: { fullText: text.fullText, blocks: canonicalBlockRanges(text) },
      },
    });
    if (entered) kept.current = false;
  };

  return {
    hideFolio: offered?.continuation.edge === "end",
    overlay: <SelectionCue offered={offered} capture={capture} visit={visit} />,
    /** Keep the tools at the opposite edge. */
    islandDock: (isMobile && offered?.continuation.edge === "end"
      ? "top"
      : "bottom") as "top" | "bottom",
    /** The visit keeps its selection: return to where it ends. */
    keep: () => {
      if (scrollMode.selectionVisit) kept.current = true;
    },
  };
}
