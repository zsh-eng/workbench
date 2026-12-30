import { db } from "@/data/database";
import type { Book } from "@/data/books";
import {
  getBookFilesByPaths,
  getBookChapterSourceCache,
  type BookTextCache,
} from "@/data/book-content";
import {
  buildChapterEntries,
  buildReaderChapterCachedContent,
} from "../reader/data/chapter-content-pipeline";
import { READER_BODY_CACHE_SCHEMA_VERSION } from "../reader/data/reader-cache/cache";
import type { SearchDocument, SearchPassage } from "@workbench/search";

// Break at the same block boundaries as Reader. Match offsets stay relative
// to the chapter, even for matches in the middle of a long spine item.
export function passagesForBook(cache: BookTextCache): SearchPassage[] {
  const passages: SearchPassage[] = [];
  for (const [chapter, entry] of cache.chapters.entries()) {
    const starts = entry.starts ?? [0];
    for (const [i, offset] of starts.entries()) {
      const text = entry.plainText.slice(offset, starts[i + 1]);
      if (text.trim()) passages.push({ id: chapter + "." + i, offset, text });
    }
  }
  return passages;
}

async function extract(book: Book, signal: AbortSignal): Promise<BookTextCache | undefined> {
  const entries = buildChapterEntries(book);
  if (!entries.length || entries.length !== book.spine.length) return;
  const row = await getBookChapterSourceCache(book.id);
  const bodies =
    row?.sourceFileId === book.sourceFileId && row.cacheVersion === READER_BODY_CACHE_SCHEMA_VERSION
      ? row.chaptersByPath
      : undefined;
  const missing = entries.filter((c) => !bodies?.[c.href]);
  const files = missing.length
    ? await getBookFilesByPaths(
        book.id,
        missing.map((c) => c.href),
      )
    : undefined;
  let totalCharacters = 0,
    start = performance.now();
  const chapters: BookTextCache["chapters"] = [];
  for (const chapter of entries) {
    if (performance.now() - start > 5) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
    signal.throwIfAborted();
    const file = files?.get(chapter.href);
    const content =
      bodies?.[chapter.href] ??
      (file &&
        (await buildReaderChapterCachedContent({
          chapter,
          source: await file.content.text(),
          mediaType: file.mediaType,
        })));
    if (!content) return;
    const { fullText, blockStarts } = content.canonicalText;
    const starts = [...new Set([0, ...blockStarts.values()])].sort((a, b) => a - b);
    chapters.push({
      plainText: fullText,
      path: chapter.href,
      title: chapter.title,
      startOffset: totalCharacters,
      starts,
    });
    totalCharacters += fullText.length;
  }
  return {
    bookId: book.id,
    sourceFileId: book.sourceFileId,
    version: READER_BODY_CACHE_SCHEMA_VERSION,
    extractedAt: Date.now(),
    totalCharacters,
    chapters,
  };
}

export async function localSearchDocument(
  book: Book,
  signal: AbortSignal,
): Promise<SearchDocument | undefined> {
  let cache = await db.bookTextCache.get(book.id);
  if (
    cache?.sourceFileId !== book.sourceFileId ||
    cache.version !== READER_BODY_CACHE_SCHEMA_VERSION
  ) {
    const fresh = await extract(book, signal);
    if (!fresh) return;
    signal.throwIfAborted();
    // A remove or re-import during extraction wins. The store is local to
    // the active profile and cleared with each book's materialization.
    await db
      .transaction("rw", [db.bookMaterializations, db.bookTextCache, db.books], async (tx) => {
        const row = await tx.books.get(book.id);
        const copy = await tx.bookMaterializations.get(book.id);
        if (
          !row?.isDeleted &&
          row?.sourceFileId === book.sourceFileId &&
          copy?.sourceFileId === book.sourceFileId &&
          !signal.aborted
        )
          await tx.bookTextCache.put(fresh);
      })
      .catch(() => {
        /* Storage pressure must not prevent in-memory search. */
      });
    cache = fresh;
  }
  signal.throwIfAborted();
  return { id: book.id, revision: book.sourceFileId, passages: passagesForBook(cache) };
}
