import { z } from "zod";
import { db, isNotDeleted } from "./database";

const day = z.iso.date();
const edition = z.object({
  format: z.enum(["ebook", "audiobook"]),
  borrowed: z.array(day),
  started: day.nullable(),
  minutes: z.number().nonnegative(),
  pickups: z.number().int().nonnegative(),
  position: z.number().min(0).max(1).nullable(),
  activity: z.enum(["loan", "read", "look", "unknown"]),
  marks: z.array(
    z.object({
      date: day,
      placedAt: z.number().int().nonnegative().max(8640000000000000).optional(),
      position: z.number().min(0).max(1).optional(),
      text: z.string(),
      note: z.string(),
      chapter: z.string(),
      color: z.string(),
      kind: z.enum(["highlight", "bookmark", "note"]),
    }),
  ),
});
const work = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    author: z.string(),
    readerId: z.string().min(1).optional(),
    cover: z
      .string()
      .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/)
      .nullable(),
    goodreads: z
      .object({
        shelf: z.string().min(1),
        dateRead: day.nullable(),
        rating: z.number().min(0).max(5).nullable(),
        review: z.string(),
      })
      .optional(),
    libby: z.array(edition),
  })
  .refine((b) => b.goodreads || b.libby.length);

export const historyFile = z
  .object({
    version: z.literal(1),
    // Inclusive. Later Libby visits are for reference, even on another device.
    readerFrom: day.optional(),
    books: z.array(work).min(1),
  })
  .refine(({ books }) => {
    const links = books.flatMap((b) => (b.readerId ? [b.readerId] : []));
    return (
      new Set(books.map((b) => b.id)).size === books.length &&
      new Set(links).size === links.length
    );
  });
export type ImportedHistory = z.infer<typeof historyFile>;

// One atomic replacement in the current profile. This table is deliberately
// outside the sync table map. The original file remains the portable backup.
// A warm return from an EPUB needs the same list height before IndexedDB
// resolves. This cache follows the lifetime of the profile's DB connection.
let lastHistory: ImportedHistory | null | undefined;
export function cachedHistory() {
  return lastHistory;
}
export async function replaceHistory(file: File) {
  const history = historyFile.parse(JSON.parse(await file.text()));
  await db.journalImports.put({ id: "history", history });
  lastHistory = history;
}
export async function removeHistory() {
  await db.journalImports.delete("history");
  lastHistory = null;
}
export async function importedHistory() {
  return (lastHistory =
    (await db.journalImports.get("history"))?.history ?? null);
}

export async function journalRecords() {
  const [books, states, sessions, highlights, notes] = await Promise.all([
    db.books.toArray(),
    db.readingState.toArray(),
    db.readingSessions.toArray(),
    db.highlights.toArray(),
    db.notes.toArray(),
  ]);
  return {
    books: books.filter(isNotDeleted),
    states: states.filter(isNotDeleted),
    sessions: sessions.filter(isNotDeleted),
    highlights: highlights.filter(isNotDeleted),
    notes: notes.filter(isNotDeleted),
  };
}
