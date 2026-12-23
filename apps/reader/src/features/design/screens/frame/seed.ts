import {
  SAMPLE_LIBRARY,
  type SampleBook,
} from "@/features/design/sample-library";
import { createReadingCheckpointId } from "@/data/reading-checkpoints";
import { buildSample } from "@/features/reading-sessions/sample-sessions";
import { parseEPUB } from "@/lib/epub-parser";
import { computeFileId } from "@/lib/files/file-id";
import type { LocalFile } from "@/lib/files/types";
import type { AnnotationColor } from "@/lib/highlight-constants";
import {
  SYNC_V2_DATABASE_NAME,
  SYNC_V2_DATABASE_VERSION,
  SYNC_V2_SYNCED_TABLES,
  syncV2SyncDb,
} from "@/lib/sync-v2/db";
import type { ReadingStatus } from "@/types/reading-state";
import Dexie from "dexie";
import { coverPng } from "./arrivals";
import {
  ARRIVING,
  chapterId,
  chapterText,
  SAMPLE_TEXTS,
  sampleEpub,
} from "./books";

/**
 * A frame's books. Sample and Empty write only to the frame's own database
 * (`design-frame-…`, see boot.tsx). Yours reads this device's library once,
 * in one read-only transaction, and copies it into the frame's database: the
 * frame then changes only its copy, and the copy goes when the frame does.
 */

type Row = Record<string, unknown> & { isDeleted: boolean };

/** Rows by table, and the files they name. */
export interface Rows {
  tables: Record<string, Row[]>;
  files: LocalFile[];
}

export interface FrameBooks {
  rows: Rows;
  /** The book the Reader opens: Walden, or the one you read last. */
  readerBookId: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The sample's statuses: four being read, two read, the rest to read. */
const STATUS: Record<string, ReadingStatus> = {
  walden: "reading",
  middlemarch: "reading",
  moby: "reading",
  alice: "reading",
  innocence: "finished",
  expectations: "finished",
};

/** Last read, in hours ago: Walden first on the shelf. */
const LAST_READ_HOURS: Record<string, number> = {
  walden: 2,
  middlemarch: 26,
  moby: 75,
  alice: 200,
};

/** Added, in days ago: the real covers lead the Library's grid. */
const ADDED_DAYS: Record<string, number> = {
  pride: 1,
  "time-machine": 2,
  frankenstein: 3,
};

/** Marks on the sample, as a reader might make them. */
const MARKS: {
  book: string;
  chapter: number;
  text: string;
  color: AnnotationColor;
  hoursAgo: number;
  note?: string;
}[] = [
  {
    book: "walden",
    chapter: 2,
    text: "The symbol of an ancient man’s thought becomes a modern man’s speech.",
    color: "yellow",
    hoursAgo: 2,
  },
  {
    book: "walden",
    chapter: 2,
    text: "Books are the treasured wealth of the world and the fit inheritance of generations and nations.",
    color: "blue",
    hoursAgo: 3,
  },
  {
    book: "walden",
    chapter: 2,
    text: "How many a man has dated a new era in his life from the reading of a book.",
    color: "green",
    hoursAgo: 26,
    note: "Ask the book club which book did this for them.",
  },
  {
    book: "walden",
    chapter: 2,
    text: "To read well, that is, to read true books in a true spirit, is a noble exercise",
    color: "yellow",
    hoursAgo: 27,
  },
  {
    book: "pride",
    chapter: 0,
    text: "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
    color: "magenta",
    hoursAgo: 60,
  },
  {
    book: "moby",
    chapter: 0,
    text: "Call me Ishmael.",
    color: "green",
    hoursAgo: 75,
  },
];

const CONTEXT = 32;

async function file(blob: Blob): Promise<LocalFile> {
  return {
    id: await computeFileId(blob),
    blob,
    mediaType: blob.type,
    size: blob.size,
    storedAt: Date.now(),
    remotePresent: true,
  };
}

const textOf = (id: string) => SAMPLE_TEXTS.find((text) => text.id === id)!;
const shortId = (sample: SampleBook) =>
  sample.book.id.replace(/^elements-/, "");

/** Each sample book's row and files. Built once per frame: hashing is the cost. */
let sampleBooks: Promise<{ books: Row[]; files: LocalFile[] }> | null = null;

function buildSampleBooks(now: number) {
  sampleBooks ??= Promise.all(
    SAMPLE_LIBRARY.map(async (sample, index) => {
      const id = shortId(sample);
      const epub = await file(
        sampleEpub(textOf(id), {
          title: sample.book.title,
          author: sample.book.author,
        }),
      );
      const cover = await file(
        sample.coverUrl.startsWith("data:image/svg")
          ? new Blob([await coverPng(sample.coverUrl)], { type: "image/png" })
          : await fetch(sample.coverUrl).then((response) => response.blob()),
      );
      const { book } = await parseEPUB(epub.blob, {
        sourceFileId: epub.id,
        bookId: sample.book.id,
        fileName: `${id}.epub`,
      });
      const row: Row = {
        ...book,
        cover: { fileId: cover.id, blurHash: null },
        dateAdded: now - (ADDED_DAYS[id] ?? 10 + index) * DAY_MS,
        isDeleted: false,
      };
      return { row, files: [epub, cover] };
    }),
  ).then((books) => ({
    books: books.map((book) => book.row),
    files: books.flatMap((book) => book.files),
  }));
  return sampleBooks;
}

/** The sample library, as `screen` in `state` shows it. */
export async function sampleRows(options: {
  deviceId: string;
  screen: string;
  state: string;
}): Promise<FrameBooks> {
  const { deviceId, screen, state } = options;
  const now = Date.now();
  const { books, files } = await buildSampleBooks(now);
  const entryOf = (bookId: unknown) =>
    SAMPLE_LIBRARY.find((entry) => entry.book.id === bookId)!;
  // One book alone; and the books that arrive come later, as files.
  const arriving = new Set(ARRIVING[`${screen}:${state}`] ?? []);
  const shown = books.filter((book) => {
    const id = shortId(entryOf(book.id));
    if (screen === "library" && state === "one-book") return id === "walden";
    return !arriving.has(id);
  });
  const shownIds = new Set(shown.map((book) => book.id as string));

  const readingState: Row[] = shown
    .map((book) => {
      const id = shortId(entryOf(book.id));
      const at = now - (LAST_READ_HOURS[id] ?? 400) * HOUR_MS;
      return {
        id: `design-state-${id}`,
        bookId: book.id,
        status: STATUS[id] ?? "want-to-read",
        timestamp: at,
        createdAt: at,
        isDeleted: false,
      };
    })
    .filter(
      (entry) =>
        screen !== "sessions" ||
        entry.status !== "finished" ||
        (state !== "empty" && state !== "first-week"),
    );

  const readingCheckpoints: Row[] = shown.flatMap((book) => {
    const entry = entryOf(book.id);
    const id = shortId(entry);
    const hours = LAST_READ_HOURS[id];
    if (hours === undefined) return [];
    const at = now - hours * HOUR_MS;
    return [
      {
        id: createReadingCheckpointId(entry.book.id, deviceId),
        bookId: entry.book.id,
        deviceId,
        // Walden opens at "Reading"; the others at their one chapter.
        currentSpineIndex: id === "walden" ? 2 : 0,
        scrollProgress: 0,
        bookProgress: entry.progress,
        lastRead: at,
        movedAt: at,
        isDeleted: false,
      },
    ];
  });

  const highlights: Row[] = [];
  const notes: Row[] = [];
  const marked = !(screen === "highlights" && state === "empty");
  for (const [index, mark] of MARKS.entries()) {
    const bookId = `elements-${mark.book}`;
    if (!marked || !shownIds.has(bookId)) continue;
    const full = chapterText(textOf(mark.book).chapters[mark.chapter]!);
    const start = full.indexOf(mark.text);
    const end = start + mark.text.length;
    const at = now - mark.hoursAgo * HOUR_MS;
    const anchor = {
      spineItemId: chapterId(mark.chapter),
      startOffset: start,
      endOffset: end,
      textBefore: full.slice(Math.max(0, start - CONTEXT), start),
      textAfter: full.slice(end, end + CONTEXT),
    };
    const highlightId = `design-highlight-${index}`;
    highlights.push({
      id: highlightId,
      bookId,
      ...anchor,
      selectedText: mark.text,
      color: mark.color,
      createdAt: at,
      updatedAt: at,
      isDeleted: false,
    });
    if (mark.note)
      notes.push({
        id: `design-note-${index}`,
        bookId,
        kind: "note",
        anchor,
        content: mark.note,
        quote: { text: mark.text, color: mark.color },
        highlightId,
        createdAt: at + 60_000,
        updatedAt: at + 60_000,
        isDeleted: false,
      });
  }

  const readingSessions =
    screen === "sessions" && state === "empty"
      ? []
      : buildSample(SAMPLE_LIBRARY, now)
          .data.sessions.filter(
            (session) =>
              shownIds.has(session.bookId) &&
              (screen !== "sessions" ||
                state !== "first-week" ||
                session.startedAt > now - 7 * DAY_MS),
          )
          .map((session): Row => ({ ...session, isDeleted: false }));

  const named = new Set(
    shown.flatMap((book) => [
      book.sourceFileId as string,
      (book.cover as { fileId: string }).fileId,
    ]),
  );
  return {
    rows: {
      tables: {
        books: shown,
        readingState,
        readingCheckpoints,
        highlights,
        notes,
        readingSessions,
      },
      files: files.filter((entry) => named.has(entry.id)),
    },
    readerBookId: shownIds.has("elements-walden") ? "elements-walden" : null,
  };
}

/** At most this much of your books' files is copied into a frame. */
const YOURS_FILE_BUDGET = 48 * 1024 * 1024;

/**
 * This device's library, read once: its records, its covers, and the files
 * of the books you are reading, so they open in the Reader's frames.
 * Nothing is written to it, and nothing leaves the frame.
 */
export async function yourRows(): Promise<FrameBooks> {
  const empty: FrameBooks = {
    rows: { tables: {}, files: [] },
    readerBookId: null,
  };
  // Opening a database that is not there would make one.
  if (!(await Dexie.exists(SYNC_V2_DATABASE_NAME))) return empty;
  const source = new Dexie(SYNC_V2_DATABASE_NAME);
  try {
    await source.open();
    if (source.verno !== SYNC_V2_DATABASE_VERSION) return empty;
    return await source.transaction("r", source.tables, async () => {
      const tables: Record<string, Row[]> = {};
      for (const name of SYNC_V2_SYNCED_TABLES)
        tables[name] = (await source.table<Row>(name).toArray()).filter(
          (row) => !row.isDeleted,
        );
      const latest = new Map<string, number>();
      for (const checkpoint of tables.readingCheckpoints ?? []) {
        const bookId = checkpoint.bookId as string;
        latest.set(
          bookId,
          Math.max(latest.get(bookId) ?? 0, checkpoint.lastRead as number),
        );
      }
      const status = new Map<string, { status: unknown; at: number }>();
      for (const entry of tables.readingState ?? []) {
        const known = status.get(entry.bookId as string);
        if (!known || (entry.timestamp as number) > known.at)
          status.set(entry.bookId as string, {
            status: entry.status,
            at: entry.timestamp as number,
          });
      }
      const books = tables.books ?? [];
      const reading = books
        .filter((book) => status.get(book.id as string)?.status === "reading")
        .sort(
          (a, b) =>
            (latest.get(b.id as string) ?? 0) -
            (latest.get(a.id as string) ?? 0),
        );
      const covers = books.flatMap((book) => {
        const cover = book.cover as { fileId: string } | null;
        return cover ? [cover.fileId] : [];
      });
      const files = (
        await source.table<LocalFile>("files").bulkGet(covers)
      ).filter((entry): entry is LocalFile => entry !== undefined);
      let budget = YOURS_FILE_BUDGET;
      // The Reader opens the latest of these whose file is here.
      let opens: string | null = null;
      for (const book of reading.slice(0, 4)) {
        const epub = await source
          .table<LocalFile>("files")
          .get(book.sourceFileId as string);
        if (!epub || epub.size > budget) continue;
        budget -= epub.size;
        files.push(epub);
        opens ??= book.id as string;
      }
      return { rows: { tables, files }, readerBookId: opens };
    });
  } catch {
    return empty;
  } finally {
    source.close();
  }
}

/**
 * Only these of your rows, for a screen's state, as the sample has them.
 * Only the Reader opens a book, so only its frames take the books' files;
 * the others take the covers.
 */
export function yourRowsFor(
  yours: FrameBooks,
  screen: string,
  state: string,
): FrameBooks {
  if (screen === "reader") return yours;
  const covers = new Set(
    (yours.rows.tables.books ?? []).flatMap((book) => {
      const cover = book.cover as { fileId: string } | null;
      return cover ? [cover.fileId] : [];
    }),
  );
  const tables = yours.rows.tables;
  const files = yours.rows.files.filter((entry) => covers.has(entry.id));
  const only = (change: Record<string, Row[]>): FrameBooks => ({
    ...yours,
    rows: { tables: { ...tables, ...change }, files },
  });
  if (screen === "library" && state === "one-book") {
    const id = yours.readerBookId ?? (tables.books?.[0]?.id as string);
    const mine = (row: Row) => row.id === id || row.bookId === id;
    return only(
      Object.fromEntries(
        Object.entries(tables).map(([name, list]) => [name, list.filter(mine)]),
      ),
    );
  }
  if (screen === "highlights" && state === "empty")
    return only({ highlights: [], notes: [] });
  if (screen === "sessions" && state === "empty")
    return only({ readingSessions: [], readingState: [] });
  if (screen === "sessions" && state === "first-week") {
    const since = Date.now() - 7 * DAY_MS;
    return only({
      readingState: (tables.readingState ?? []).filter(
        (entry) => (entry.timestamp as number) > since,
      ),
      readingSessions: (tables.readingSessions ?? []).filter(
        (session) => (session.startedAt as number) > since,
      ),
    });
  }
  return only({});
}

/**
 * Puts the frame's books in its database in one transaction, in place of
 * what was there. The raw connection writes no sync changes; the app's
 * queries see the change at once.
 */
export async function writeRows(rows: Rows): Promise<void> {
  const db = syncV2SyncDb;
  if (!db.name.startsWith("design-frame-"))
    throw new Error("A Design frame writes only to its own database.");
  // The records and their files. What the app derives from a book, such as
  // its expanded chapters, it rebuilds when it needs to.
  const tables = [...SYNC_V2_SYNCED_TABLES, "files"].map((name) =>
    db.table(name),
  );
  await db.transaction("rw", tables, async () => {
    for (const table of tables) {
      await table.clear();
      const list =
        table.name === "files" ? rows.files : rows.tables[table.name];
      if (list?.length) await table.bulkPut(list);
    }
  });
}
