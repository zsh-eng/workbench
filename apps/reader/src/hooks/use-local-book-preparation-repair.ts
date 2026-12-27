import { bookKeys } from "@/hooks/use-book-loader";
import { subscribeRuntimeOnline } from "@/features/sync-lab/runtime";
import { prepareBook, repairDeferredCover } from "@/lib/book-preparation";
import type { Book } from "@/lib/db";
import { files } from "@/lib/files";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

/** Rebuild missing artifacts only for source EPUBs already on this device. */
export function useLocalBookPreparationRepair(books: readonly Book[], enabled: boolean): void {
  const queryClient = useQueryClient();
  const repairKey = useMemo(
    () =>
      books
        .map((book) => `${book.id}:${book.sourceFileId}:${book.cover?.blurHash ?? "none"}`)
        .join("|"),
    [books],
  );
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    const deferred = new Set<Book>();
    const schedule = (subset: readonly Book[]) =>
      scheduleBackgroundWork(() => {
        void repairLocalBookPreparations(subset, () => cancelled, deferred).then((bookChanged) => {
          if (!cancelled && bookChanged) {
            void queryClient.invalidateQueries({ queryKey: bookKeys.all });
          }
        });
      });

    let cancelSchedule = schedule(books);
    const unsubscribe = subscribeRuntimeOnline((online) => {
      if (!online || !deferred.size) return;
      cancelSchedule();
      cancelSchedule = schedule([...deferred]);
    });
    return () => {
      unsubscribe();
      cancelled = true;
      cancelSchedule();
    };
  }, [books, enabled, queryClient, repairKey]);
}

export async function repairLocalBookPreparations(
  books: readonly Book[],
  isCancelled: () => boolean = () => false,
  deferred = new Set<Book>(),
): Promise<boolean> {
  let bookChanged = false;

  for (const book of books) {
    if (isCancelled()) return bookChanged;
    if (!(await files.hasLocal(book.sourceFileId))) continue;

    try {
      const result = await prepareBook(book);
      bookChanged ||= result.bookChanged;
      if (result.deferredCoverPath && !isCancelled()) {
        deferred.add(book);
        const repaired = await repairDeferredCover(result.book, result.deferredCoverPath);
        if (repaired) deferred.delete(book);
        bookChanged ||= repaired;
      }
    } catch (error) {
      console.error(`Could not prepare local book ${book.id}:`, error);
    }
  }

  return bookChanged;
}

function scheduleBackgroundWork(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: 2_000 });
    return () => window.cancelIdleCallback(id);
  }

  const id = window.setTimeout(callback, 250);
  return () => window.clearTimeout(id);
}
