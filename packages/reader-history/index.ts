import { z } from "zod";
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
      !!(k.sent.length || k.marks.length || k.days.length || k.timers?.length || k.lookups) &&
      new Set(k.days.map((d) => d.date)).size === k.days.length,
  );

// Play Books exports library holdings and annotation edits, including
// day-only Drive notes. Neither an upload nor a mark is a reading timer.
const playBooks = z.object({
  titles: z.array(z.string().min(1)).min(1),
  marks: z.array(
    z
      .object({
        date: day,
        modifiedAt: z.number().int().positive().max(8640000000000000).optional(),
        page: z.number().int().positive().optional(),
        edition: z.string().min(1).optional(),
        pageBand: z.number().int().min(0).max(4).optional(),
        kind: z.enum(["highlight", "bookmark"]),
        text: z.string(),
        note: z.string(),
      })
      .refine((m) => m.kind === "bookmark" || !!m.text.trim()),
  ),
});

// Preserve creation dates for corroborated Readest annotations. App usage,
// restored positions and test sessions are deliberately outside this schema.
const readest = z.object({
  marks: z
    .array(
      z
        .object({
          date: day,
          placedAt: z.number().int().positive().max(8640000000000000),
          page: z.number().int().positive().optional(),
          chapter: z.string(),
          kind: z.enum(["highlight", "bookmark"]),
          text: z.string(),
          note: z.string(),
        })
        .refine((m) => m.kind === "bookmark" || !!m.text.trim()),
    )
    .min(1),
});
const printLoan = z
  .object({
    borrowed: day,
    returned: day.optional(),
  })
  .refine((l) => !l.returned || l.borrowed <= l.returned);

const work = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    author: z.string(),
    recalledFinish: z.literal(true).optional(),
    recalledPartial: z.literal(true).optional(),
    // Assign a year to one existing undated completion, independently of source dates.
    reconstructedYear: z
      .string()
      .regex(/^[1-9]\d{3}$/)
      .optional(),
    recalledReads: z.number().int().positive().optional(),
    readerId: z.string().min(1).optional(),
    cover: z
      .string()
      .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/)
      .nullable(),
    goodreads: z
      .object({
        shelf: z.string().min(1),
        dateRead: day.nullable(),
        // Explicit links only. An omnibus finish may back several works.
        readerFinishIds: z.array(z.string().min(1)).min(1).optional(),
        // The website lists individual reads, sometimes with month precision only.
        datesRead: z
          .array(z.union([day, z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]))
          .min(1)
          .optional(),
        // Keep bare years separate so older clients can still open the file.
        yearsRead: z
          .array(z.string().regex(/^\d{4}$/))
          .min(1)
          .optional(),
        readCount: z.number().int().nonnegative().optional(),
        rating: z.number().min(0).max(5).nullable(),
        review: z.string(),
      })
      .refine(({ yearsRead, datesRead, dateRead, readCount, shelf }) => {
        if (!yearsRead) return true;
        const dated = datesRead ?? (dateRead ? [dateRead] : []);
        return (
          shelf === "read" &&
          (readCount === undefined || dated.length + yearsRead.length <= readCount) &&
          yearsRead.every(
            (year, i) =>
              (i === 0 || yearsRead[i - 1] < year) && !dated.some((date) => date.startsWith(year)),
          )
        );
      })
      .refine(
        ({ datesRead, dateRead, readCount, shelf }) =>
          !datesRead ||
          (shelf === "read" &&
            (!dateRead || datesRead.includes(dateRead)) &&
            (readCount === undefined || datesRead.length <= readCount) &&
            datesRead.every((date, i) => i === 0 || datesRead[i - 1] < date)),
      )
      .optional(),
    libby: z.array(edition),
    kindle: kindle.optional(),
    playBooks: playBooks.optional(),
    readest: readest.optional(),
    nlb: z.array(printLoan).min(1).optional(),
    context: z.string().trim().min(1).max(120).optional(),
  })
  .refine(
    (b) =>
      b.goodreads ||
      b.libby.length ||
      b.kindle ||
      b.playBooks ||
      b.readest ||
      b.nlb ||
      b.recalledFinish ||
      b.recalledReads ||
      b.recalledPartial,
  );

export const historyFile = z
  .object({
    version: z.literal(1),
    // Inclusive. Later Libby visits are for reference, even on another device.
    readerFrom: day.optional(),
    // Last calendar day covered by the Goodreads snapshot. New Reader
    // finishes after it cannot overlap older undated reads.
    goodreadsThrough: day.optional(),
    books: z.array(work).min(1),
  })
  .refine(({ books, goodreadsThrough }) => {
    if (
      goodreadsThrough &&
      books.some(
        ({ goodreads, reconstructedYear }) =>
          (reconstructedYear && reconstructedYear > goodreadsThrough) ||
          (goodreads?.dateRead && goodreads.dateRead > goodreadsThrough) ||
          goodreads?.yearsRead?.some((year) => year > goodreadsThrough) ||
          goodreads?.datesRead?.some((date) => date > goodreadsThrough),
      )
    )
      return false;
    const links = books.flatMap((b) => (b.readerId ? [b.readerId] : []));
    return (
      new Set(books.map((b) => b.id)).size === books.length && new Set(links).size === links.length
    );
  });
export type ImportedHistory = z.infer<typeof historyFile>;
