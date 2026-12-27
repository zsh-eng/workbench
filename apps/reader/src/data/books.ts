/** Book metadata and deletion of all rows owned by a book. */
import type { BookCoverRef } from "@/lib/book-file-references";
import type { FileId } from "@/lib/files/types";
import { MAX_SYNC_VALUE_BYTES } from "@zsh-eng/local-sync";
import type { BookStructureRow } from "./book-content";
import { db, isNotDeleted } from "./database";

export type { BookCoverRef };

export type BookRating = 1 | 2 | 3 | 4 | 5;

/**
 * A book as the app reads it. The structure fields (manifest, spine, toc)
 * come from this device's copy of the EPUB once it is expanded (see
 * `bookStructures` in `book-content.ts`); until then, from the synced row,
 * which can hold a shortened copy (see `syncedBookRow`).
 */
export interface Book {
  id: string;
  sourceFileId: FileId;
  title: string;
  author: string;
  fileSize: number;
  dateAdded: number;
  rating?: BookRating;
  /** Shelf membership is independent of reading status and progress. */
  archived?: boolean;
  metadata: Record<string, unknown>;
  manifest: ManifestItem[];
  spine: SpineItem[];
  toc: TOCItem[];
  cover: BookCoverRef | null;
}

/** What the EPUB says about its own contents. */
export type BookStructure = Pick<Book, "manifest" | "spine" | "toc">;

export interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties?: string;
}

export interface SpineItem {
  idref: string; // References ManifestItem.id
  linear?: boolean;
  properties?: string;
}

export interface TOCItem {
  label: string;
  href: string;
  children?: TOCItem[];
}

export async function addBook(book: Book): Promise<string> {
  return db.books.add({ ...syncedBookRow(book), isDeleted: false });
}

/** Prepared EPUBs can outlive a rating change. Read the synced row directly. */
export async function getBookRating(id: string) {
  const book = await db.books.get(id);
  return book && isNotDeleted(book) ? (book.rating ?? null) : null;
}

/** Rate the current synced row, without copying local EPUB data or reviving a removed book. */
export async function setBookRating(id: string, rating: BookRating | undefined) {
  await db.transaction("rw", db.books, async (db) => {
    const book = await db.books.get(id);
    if (!book || book.isDeleted) throw new Error("Book no longer available");
    if (book.rating === rating) return;
    if (rating === undefined) delete book.rating;
    else book.rating = rating;
    await db.books.put({ ...syncedBookRow(book), isDeleted: false });
  });
}

export async function setBookArchived(id: string, archived: boolean) {
  await db.transaction("rw", db.books, async (tx) => {
    const book = await tx.books.get(id);
    if (!book || book.isDeleted) throw new Error("Book no longer available");
    if (!!book.archived === archived) return;
    if (archived) book.archived = true;
    else delete book.archived;
    await tx.books.put({ ...syncedBookRow(book), isDeleted: false });
  });
}

export async function getBook(id: string): Promise<Book | undefined> {
  const [book, structure] = await Promise.all([db.books.get(id), db.bookStructures.get(id)]);
  return book && isNotDeleted(book) ? withBookStructure(book, structure) : undefined;
}

/**
 * Filter tombstones in memory after one bulk read per store. A cursor would
 * require one callback per row on every page of a library restore.
 */
export async function getAllBooks(): Promise<Book[]> {
  const [books, structures] = await Promise.all([db.books.toArray(), db.bookStructures.toArray()]);
  const structureByBook = new Map(structures.map((structure) => [structure.bookId, structure]));
  return books
    .filter(isNotDeleted)
    .map((book) => withBookStructure(book, structureByBook.get(book.id)));
}

/** The book with this device's structure, when it was read from the same EPUB. */
export function withBookStructure<Row extends Book>(
  book: Row,
  structure: BookStructureRow | undefined,
): Row {
  if (structure?.sourceFileId !== book.sourceFileId) return book;
  return {
    ...book,
    manifest: structure.manifest,
    spine: structure.spine,
    toc: structure.toc,
  };
}

/**
 * The Book row that syncs. One synced record holds at most 64 KiB, and a
 * large technical book's table of contents alone can be several times that.
 * Each device reads the structure from its own copy of the EPUB, so the row
 * needs only the book's metadata. It keeps the whole structure while it fits,
 * though: app versions from before `bookStructures` read the manifest, spine
 * and contents from this row. For a larger book the row keeps what those
 * versions need to open it: the spine, its manifest items, and as many
 * levels of the contents as fit.
 */
export function syncedBookRow(book: Book): Book {
  if (syncedRowBytes(book) <= MAX_SYNC_VALUE_BYTES) return book;

  const inSpine = new Set(book.spine.map((item) => item.idref));
  const row: Book = {
    ...book,
    metadata: shortenedMetadata(book.metadata),
    manifest: book.manifest.filter((item) => inSpine.has(item.id)),
    toc: [],
  };
  // A spine this long leaves older versions a book they cannot open.
  if (syncedRowBytes(row) > MAX_SYNC_VALUE_BYTES) {
    row.spine = [];
    row.manifest = [];
  }
  // The empty list already counts its two bytes.
  const tocBudget = MAX_SYNC_VALUE_BYTES - syncedRowBytes(row) + 2;
  row.toc = tocWithin(book.toc, tocBudget);
  return row;
}

const MAX_SHORTENED_METADATA_LENGTH = 2_000;

function shortenedMetadata(metadata: Book["metadata"]): Book["metadata"] {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [
      key,
      typeof value === "string" ? value.slice(0, MAX_SHORTENED_METADATA_LENGTH) : value,
    ]),
  );
}

/** The deepest levels of the contents that fit, or as many top entries as fit. */
function tocWithin(toc: TOCItem[], budget: number): TOCItem[] {
  for (let depth = tocDepth(toc); depth > 0; depth -= 1) {
    const levels = tocToDepth(toc, depth);
    if (jsonBytes(levels) <= budget) return levels;
  }

  const kept: TOCItem[] = [];
  let bytes = 2;
  for (const item of tocToDepth(toc, 1)) {
    const itemBytes = jsonBytes(item) + (kept.length > 0 ? 1 : 0);
    if (bytes + itemBytes > budget) break;
    bytes += itemBytes;
    kept.push(item);
  }
  return kept;
}

function tocDepth(items: TOCItem[]): number {
  return items.reduce((depth, item) => Math.max(depth, 1 + tocDepth(item.children ?? [])), 0);
}

function tocToDepth(items: TOCItem[], depth: number): TOCItem[] {
  return items.map(({ children, ...item }) =>
    depth > 1 && children?.length ? { ...item, children: tocToDepth(children, depth - 1) } : item,
  );
}

function syncedRowBytes(book: Book): number {
  return jsonBytes({ ...book, isDeleted: false });
}

const encoder = new TextEncoder();

function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

export async function deleteBook(id: string): Promise<void> {
  const original = await db.books.get(id);
  if (!original || original.isDeleted) return;

  await db.transaction(
    "rw",
    [
      db.books,
      db.readingCheckpoints,
      db.readingSessions,
      db.highlights,
      db.readingState,
      db.notes,
      db.noteDrafts,
      db.bookFiles,
      db.bookMaterializations,
      db.bookStructures,
      db.bookTextCache,
      db.bookChapterSourceCache,
      db.files,
      db.fileUploadOperations,
    ],
    async (db) => {
      // Cover repair may have committed while this deletion waited for the lock.
      const book = await db.books.get(id);
      if (
        !book ||
        book.isDeleted ||
        book.dateAdded !== original.dateAdded ||
        book.sourceFileId !== original.sourceFileId
      )
        return;
      await db.books.delete(id);
      await db.readingCheckpoints.deleteByIndex("bookId", id);
      await db.readingSessions.deleteByIndex("bookId", id);
      await db.highlights.deleteByIndex("bookId", id);
      await db.readingState.deleteByIndex("bookId", id);
      await db.noteDrafts.deleteByIndex("bookId", id);
      await db.notes.deleteByIndex("bookId", id);
      await db.bookFiles.deleteByIndex("bookId", id);
      await db.bookMaterializations.delete(id);
      await db.bookStructures.delete(id);
      await db.bookTextCache.delete(id);
      await db.bookChapterSourceCache.delete(id);
      await deleteUnusedFiles(
        db,
        [book.sourceFileId, book.cover?.fileId].filter(
          (fileId): fileId is FileId => fileId !== undefined,
        ),
      );
    },
  );
}

/**
 * A removed book's EPUB and cover stay on the device, and still upload, only
 * while another book uses the same file: files are named by their content.
 */
async function deleteUnusedFiles(
  db: typeof import("./database").db,
  fileIds: readonly FileId[],
): Promise<void> {
  if (fileIds.length === 0) return;
  const used = new Set<FileId>();
  (await db.books.toArray()).forEach((other) => {
    if (!isNotDeleted(other)) return;
    used.add(other.sourceFileId);
    if (other.cover) used.add(other.cover.fileId);
  });
  const unused = fileIds.filter((fileId) => !used.has(fileId));
  await db.fileUploadOperations.bulkDelete(unused);
  await db.files.bulkDelete(unused);
}

/**
 * The unique source index also covers deleted rows. A fresh import can
 * reuse that sync identity, but none of the removed book's metadata.
 */
export async function lookupBookForImport(
  sourceFileId: FileId,
  connection = db,
): Promise<{ id: string; dateAdded: number; book?: Book } | undefined> {
  const row = await connection.books.first("sourceFileId", sourceFileId);
  if (!row) return;
  const identity = { id: row.id, dateAdded: row.dateAdded };
  if (row.isDeleted) return identity;
  return { ...identity, book: withBookStructure(row, await connection.bookStructures.get(row.id)) };
}
