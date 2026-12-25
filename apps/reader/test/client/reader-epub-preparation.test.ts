import { resolveReaderEpubPreparation } from "@/features/reader/hooks/reader-epub-preparation";
import type { Book } from "@/lib/db";
import { parseFileId } from "@/lib/files/file-id";
import { describe, expect, it } from "vite-plus/test";

const book = {
  id: "book-1",
  sourceFileId: parseFileId("xxh64:1111111111111111"),
  cover: null,
  title: "Synced Metadata Only",
  author: "Test Author",
  fileSize: 1234,
  dateAdded: 1,
  metadata: {},
  manifest: [],
  spine: [],
  toc: [],
} satisfies Book;

describe("resolveReaderEpubPreparation", () => {
  it("keeps chapter loading disabled while the EPUB is being prepared", () => {
    const result = resolveReaderEpubPreparation({
      bookId: book.id,
      book,
      isBookLoading: false,
      epubProcessor: {
        isReady: false,
        error: null,
      },
    });

    expect(result).toEqual({
      chapterContentBookId: undefined,
      chapterContentBook: null,
      isBookLoading: true,
      epubProcessError: null,
    });
  });

  it("enables chapter loading after the EPUB is ready", () => {
    const result = resolveReaderEpubPreparation({
      bookId: book.id,
      book,
      isBookLoading: false,
      epubProcessor: {
        isReady: true,
        error: null,
      },
    });

    expect(result).toEqual({
      chapterContentBookId: book.id,
      chapterContentBook: book,
      isBookLoading: false,
      epubProcessError: null,
    });
  });

  it("surfaces EPUB preparation errors instead of keeping the reader loading", () => {
    const error = new Error("File not found on server");
    const result = resolveReaderEpubPreparation({
      bookId: book.id,
      book,
      isBookLoading: false,
      epubProcessor: {
        isReady: false,
        error,
      },
    });

    expect(result).toEqual({
      chapterContentBookId: undefined,
      chapterContentBook: null,
      isBookLoading: false,
      epubProcessError: error,
    });
  });
});
