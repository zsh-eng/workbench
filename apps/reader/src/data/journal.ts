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
// A transfer, a passage and a recorded session are separate evidence.
// Undated passages remain searchable. Do not invent midnight timestamps.
const kindle = z
  .object({
    sent: z.array(day),
    // Device totals can overlap dated session exports. Never add them to days.
    timers: z
      .array(
        z.object({
          milliseconds: z.number().int().positive(),
          words: z.number().int().nonnegative(),
          lastPositionDate: day.optional(),
        }),
      )
      .optional(),
    lookups: z.number().int().positive().optional(),
    marks: z.array(
      z.object({
        date: day.nullable(),
        location: z.number().int().positive().nullable(),
        text: z.string().min(1),
        note: z.string(),
      }),
    ),
    days: z.array(z.object({ date: day, minutes: z.number().positive() })),
  })
  .refine(
    (k) =>
      !!(
        k.sent.length ||
        k.marks.length ||
        k.days.length ||
        k.timers?.length ||
        k.lookups
      ) && new Set(k.days.map((d) => d.date)).size === k.days.length,
  );

const work = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    author: z.string(),
    recalledFinish: z.literal(true).optional(),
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
    kindle: kindle.optional(),
  })
  .refine((b) => b.goodreads || b.libby.length || b.kindle || b.recalledFinish);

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
