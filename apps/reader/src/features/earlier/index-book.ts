import {
  getBookChapterSourceCache,
  getBookFilesByPaths,
  getBookMaterialization,
} from "@/data/book-content";
import type { Book } from "@/data/books";
import {
  buildChapterEntries,
  buildReaderChapterCachedContent,
} from "../reader/data/chapter-content-pipeline";
import { READER_BODY_CACHE_SCHEMA_VERSION } from "../reader/data/reader-cache/cache";
import { matcher, type Work, type Mark } from "./match";

// A whole edition must be searchable before calling an occurrence unique.
// Background matching never asks the network to materialize an EPUB.
export async function indexBook(
  book: Book,
  work: Work,
  marks: Mark[],
  required: number,
  signal: AbortSignal,
) {
  const entries = buildChapterEntries(book);
  if (!entries.length || entries.length !== book.spine.length) return null;
  const cached = await getBookChapterSourceCache(book.id);
  const bodies =
    cached?.sourceFileId === book.sourceFileId &&
    cached.cacheVersion === READER_BODY_CACHE_SCHEMA_VERSION
      ? cached.chaptersByPath
      : undefined;
  if (!bodies && (await getBookMaterialization(book.id))?.sourceFileId !== book.sourceFileId)
    return;
  const missing = entries.filter((c) => !bodies?.[c.href]);
  const files = missing.length
    ? await getBookFilesByPaths(
        book.id,
        missing.map((c) => c.href),
      )
    : undefined;
  const match = matcher(book, work, required, marks);
  let start = performance.now();
  for (const chapter of entries) {
    if (performance.now() - start > 7) {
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
    match.scan(
      {
        spineItemId: chapter.spineItemId,
        title: chapter.title,
        text: content.canonicalText.fullText,
      },
      chapter.index,
    );
  }
  return match.result();
}
