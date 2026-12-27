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
import type { Volume } from "./volumes";
import { matcher, preserveChoices, type Result } from "./match";

// Reader collapses spacing and moves note references. Estimate Play Books
// pagination from the original body, retaining Reader offsets for the ink.
function sourceLength(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const body = template.content;
  for (const element of body.querySelectorAll("script,style,svg")) element.remove();
  return (body.textContent?.length ?? 0) + body.querySelectorAll("p,h1,h2,br,div,li").length;
}

// A whole edition must be searchable before calling an occurrence unique.
// Background matching never asks the network to materialize an EPUB.
export async function indexBook(
  book: Book,
  volumes: Volume[],
  signal: AbortSignal,
  legacyChoices?: Record<string, string>,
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
  const scans = volumes.map((v) => ({
    ...v,
    paged: v.marks.some((m) => m.source === "Play Books" && m.page),
    match: matcher(book, v.work, v.required, v.marks),
  }));
  // Only a previously confirmed single-volume edition needs the original
  // review order. Preserve its explicit choice even if the new page model
  // would put the same words elsewhere.
  const v = volumes[0]!;
  const legacy =
    legacyChoices && !v.collected ? matcher(book, v.work, v.required, v.marks, false) : undefined;
  let start = performance.now();
  for (const chapter of entries) {
    if (performance.now() - start > 7) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
    signal.throwIfAborted();
    const scan = scans.find((s) => chapter.index >= s.start && chapter.index < s.end);
    if (!scan) continue;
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
    const input = {
      spineItemId: chapter.spineItemId,
      title: chapter.title,
      text: content.canonicalText.fullText,
      sourceLength: scan.paged ? sourceLength(content.bodyHtml) : undefined,
    };
    scan.match.scan(input, chapter.index);
    legacy?.scan(input, chapter.index);
  }
  const results = scans.flatMap((s) => s.match.result() ?? []);
  if (!v.collected) {
    const previous = legacy?.result();
    if (!previous || !legacyChoices) return results[0];
    return preserveChoices(results[0], previous, legacyChoices);
  }
  return {
    bookId: book.id,
    file: book.sourceFileId,
    passages: results.flatMap((r) => r.passages),
    review: results.flatMap((r) => r.review),
  } satisfies Result;
}
