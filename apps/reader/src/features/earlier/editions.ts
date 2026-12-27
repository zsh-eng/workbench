import type { ImportedHistory } from "@/data/journal";

type External = ImportedHistory["books"][number];

type Book = { id: string; title: string; author: string };
type Row = Book & { readerId?: string };
type Editions = ReadonlyMap<
  string,
  { workId?: string; separate?: boolean; passages: readonly unknown[] }
>;

function identity(b: { title: string; author: string }) {
  const clean = (value: string) =>
    value
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^\p{Letter}\p{Number}]/gu, "");
  const title = clean(b.title),
    author = clean(b.author);
  if (
    !title ||
    title === "untitled" ||
    !author ||
    ["unknownauthor", "unknown", "anonymous"].includes(author)
  )
    return "";
  return title + "|" + author;
}
// Keep this identical for the journal and the highlights index. Explicit
// links win. Never choose one of several matching editions.
export function matchEditions<T extends Book, R extends Row>(
  library: T[],
  rows: R[],
  editions?: Editions,
) {
  const result = new Map<R, T>();
  const libraryIds = new Set(library.map((book) => book.id));
  const links = new Map<string, R>();
  const candidates = new Map<string, R | null>();
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const row of rows) {
    if (row.readerId && libraryIds.has(row.readerId)) links.set(row.readerId, row);
    else {
      const key = identity(row);
      if (key) candidates.set(key, candidates.has(key) ? null : row);
    }
  }
  const counts = new Map<string, number>();
  for (const book of library) {
    const key = identity(book);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // A review-only suggestion cannot break a tie between two EPUBs.
  // Equal evidence stays unresolved regardless of scan order.
  const priorities = new Map<R, number>();
  for (const book of library) {
    const key = identity(book);
    const edition = editions?.get(book.id);
    if (edition?.separate) continue;
    const link = links.get(book.id);
    const verified =
      edition?.workId && edition.passages.length ? byId.get(edition.workId) : undefined;
    const row = link ?? verified ?? (counts.get(key) === 1 ? candidates.get(key) : null);
    if (!row || (row.readerId && libraryIds.has(row.readerId) && !link)) continue;
    const priority = link ? 3 : verified ? 2 : 1;
    const previous = priorities.get(row) ?? 0;
    if (previous === priority) result.delete(row);
    if (previous < priority) {
      priorities.set(row, priority);
      result.set(row, book);
    }
  }
  return result;
}

// Keep only identity and score for re-matching when the reader confirms or
// separates an edition. Covers, reviews and annotation text stay out of the index.
export function ratingIndex(library: Book[], rows: External[]) {
  const books = library.map(({ id, title, author }) => ({ id, title, author }));
  const works = rows.map(({ id, readerId, title, author, goodreads }) => ({
    id,
    readerId,
    title,
    author,
    rating: goodreads?.rating,
  }));
  return (editions: Editions) => {
    const ratings = new Map<string, number>();
    for (const [work, book] of matchEditions(books, works, editions)) {
      if (work.rating) ratings.set(book.id, work.rating);
    }
    return ratings;
  };
}
