import { useEffect, useEffectEvent, useRef } from "react";
import type { ResolvedSpread, ChapterColumnLayout, PageSlice } from "@/lib/pagination-v2";
import { readerLocationFromSpread, type ReaderLocation } from "../reader-location";

export interface ReadingSurface {
  spread: ResolvedSpread | null;
  scroll: ReaderLocation | null;
  column: ChapterColumnLayout | null;
}

interface Visit {
  chapter: number;
  page: number;
  scrolling: boolean;
  since: number;
  elapsed: number;
  advances: number;
}

function bodyText(slice: PageSlice) {
  return (
    slice.type === "text" &&
    (slice.tag === "p" || slice.tag === "blockquote" || slice.tag === "pre")
  );
}

// Measure the time on the page *left*. A timer alone can never start a book.
// Scroll mode publishes live page numbers as replacements, then one linear
// move when the user's scroll comes to rest.
export function useReadingEngagement(
  bookId: string | undefined,
  surface: ReadingSurface | undefined,
  onRead: () => void,
) {
  const visit = useRef<Visit | null>(null);
  const start = useEffectEvent(onRead);
  const { spread, scroll, column } = surface ?? {};

  useEffect(() => {
    const reset = () => {
      visit.current = null;
    };
    reset();
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("pagehide", reset);
    return () => {
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("pagehide", reset);
    };
  }, [bookId]);

  useEffect(() => {
    const location = scroll ?? readerLocationFromSpread(spread ?? null);
    if (!bookId || !location || document.hidden || location.intent.kind === "preview") {
      visit.current = null;
      return;
    }
    const { chapterIndex: chapter, pageIndexInChapter: page, intent } = location;
    const scrolling = Boolean(scroll);
    const last = visit.current;
    const sameLayout = last && last.scrolling === scrolling && last.chapter === chapter;
    if (sameLayout && intent.kind === "replace" && scrolling) return;
    if (sameLayout && last.page === page && (intent.kind === "linear" || intent.kind === "replace"))
      return;
    const body = scrolling
      ? column?.chapterIndex === chapter &&
        column.slices.some(({ pageIndex, slice }) => pageIndex === page && bodyText(slice))
      : spread?.slots.some((slot) => slot.kind === "page" && slot.page.content.some(bodyText));
    const now = performance.now();
    const next: Visit = { chapter, page, scrolling, since: now, elapsed: 0, advances: 0 };
    visit.current = body ? next : null;
    if (
      !last ||
      !body ||
      last.scrolling !== scrolling ||
      intent.kind !== "linear" ||
      intent.direction !== "forward"
    )
      return;
    const steps = scrolling ? 1 : (spread?.slots.length ?? 1);
    if (
      sameLayout
        ? page <= last.page || page - last.page > steps
        : chapter !== last.chapter + 1 || page >= steps
    )
      return;
    const dwell = now - last.since;
    if (dwell < 10_000 || dwell > 90_000) return;
    next.advances = last.advances + 1;
    next.elapsed = last.elapsed + dwell;
    if (next.advances >= 2 && next.elapsed >= 60_000) start();
  }, [bookId, spread, scroll, column]);
}
