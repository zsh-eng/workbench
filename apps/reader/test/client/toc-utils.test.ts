import type { Book } from "@/lib/db";
import { parseFileId } from "@/lib/files/file-id";
import { getChapterTitleFromSpine } from "@/lib/toc-utils";
import { describe, expect, it } from "vite-plus/test";

function createBook(overrides?: Partial<Book>): Book {
  return {
    id: "book-1",
    sourceFileId: parseFileId("xxh64:1111111111111111"),
    cover: null,
    title: "Book",
    author: "Author",
    fileSize: 1,
    dateAdded: Date.now(),
    metadata: {},
    manifest: [],
    spine: [],
    toc: [],
    ...overrides,
  };
}

describe("getChapterTitleFromSpine", () => {
  it("returns TOC title when TOC entry matches the spine manifest href", () => {
    const book = createBook({
      manifest: [{ id: "c1", href: "OEBPS/C01.xhtml", mediaType: "text/html" }],
      spine: [{ idref: "c1" }],
      toc: [{ label: "Prologue", href: "OEBPS/C01.xhtml" }],
    });

    expect(getChapterTitleFromSpine(book, 0)).toBe("Prologue");
  });

  it("names an explicit cover wrapper without overriding a book's own label", () => {
    const href = "OEBPS/wrap0000.xhtml";
    const id = "coverpage-wrapper";
    const book = createBook({
      manifest: [{ id, href, mediaType: "application/xhtml+xml" }],
      spine: [{ idref: id }],
    });
    expect(getChapterTitleFromSpine(book, 0)).toBe("Cover");
    expect(getChapterTitleFromSpine({ ...book, toc: [{ href, label: "Frontispiece" }] }, 0)).toBe(
      "Frontispiece",
    );
    expect(
      getChapterTitleFromSpine(
        { ...book, manifest: [{ ...book.manifest[0], id: "c1" }], spine: [{ idref: "c1" }] },
        0,
      ),
    ).toBe("Wrap 0000");
  });

  it("falls back to filename when TOC entry is missing", () => {
    const book = createBook({
      manifest: [
        {
          id: "synopsis",
          href: "Text/sinopsis.xhtml",
          mediaType: "text/html",
        },
      ],
      spine: [{ idref: "synopsis" }],
      toc: [],
    });

    expect(getChapterTitleFromSpine(book, 0)).toBe("Sinopsis");
  });

  it("normalizes fallback title from encoded filename", () => {
    const book = createBook({
      manifest: [
        {
          id: "title",
          href: "Text/the-way_of%20kings.xhtml#anchor",
          mediaType: "text/html",
        },
      ],
      spine: [{ idref: "title" }],
      toc: [],
    });

    expect(getChapterTitleFromSpine(book, 0)).toBe("The Way Of Kings");
  });

  it("falls back to chapter number when manifest lookup fails", () => {
    const book = createBook({
      manifest: [],
      spine: [{ idref: "missing-id" }],
      toc: [],
    });

    expect(getChapterTitleFromSpine(book, 0)).toBe("Chapter 1");
  });
});
