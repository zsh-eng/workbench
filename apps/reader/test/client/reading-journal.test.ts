import { ratingIndex } from "@/features/earlier/editions";
import { adjacentPeriods } from "@/features/reading-sessions/session-ranges";
import { journalStatsInput } from "@/features/reading-sessions/history";
import {
  buildReadingSessionsOverview,
  type ReadingSessionRange,
} from "@/lib/reading-session-stats";
import { IndexedRecords } from "@zsh-eng/local-sync/indexed";
import { EPUBReaderSyncV2DB, SYNC_V2_VERSION_7_STORES } from "@/lib/sync-v2/db";
import { monthsFor } from "@/features/journal/months";
import { db } from "@/data/database";
import { importedHistory, journalRecords, replaceHistory, removeHistory } from "@/data/journal";
import { journalBooks, timelineFor } from "@/features/journal/snapshot";
import { parseFileId } from "@/lib/files/file-id";
import { beforeEach, expect, it } from "vite-plus/test";
import { File } from "node:buffer";

const work = {
  id: "work",
  readerId: "native",
  title: "A book",
  author: "An author",
  cover: null,
  goodreads: {
    shelf: "on-holiday",
    dateRead: null,
    rating: 3.75,
    review: "Thoughts",
  },
  libby: [
    {
      format: "ebook",
      borrowed: ["2020-02-01"],
      started: "2020-02-02",
      minutes: 10,
      pickups: 2,
      position: 0.8,
      activity: "read",
      marks: ["2020-02-03", "2021-01-01"].map((date) => ({
        date,
        text: "Saved",
        note: "",
        chapter: "",
        color: "",
        kind: "highlight",
      })),
    },
  ],
};
function file(books: unknown[]) {
  return new File(
    [JSON.stringify({ version: 1, readerFrom: "2021-01-01", books })],
    "history.json",
  ) as unknown as globalThis.File;
}
const load = async () => journalBooks(await journalRecords(), await importedHistory());
beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
});
it("persists an import without writing to the outbox and keeps the last valid file", async () => {
  await replaceHistory(file([work]));
  db.close();
  await db.open();
  await expect(replaceHistory(file([work, work]))).rejects.toThrow();
  await expect(
    replaceHistory(file([{ ...work, cover: "https://example.org/image" }])),
  ).rejects.toThrow();
  expect((await load()).map((b) => b.title)).toEqual(["A book"]);
  await removeHistory();
  expect(await load()).toEqual([]);
  expect(await db._sync_outbox.count()).toBe(0);
});
it("joins by reviewed ID, scopes active dates, and keeps shelf membership after Reader changes", async () => {
  await replaceHistory(file([work]));
  await addBook();
  const timestamp = new Date(2022, 2, 10, 12).getTime();
  await db.readingState.add({
    id: "finish",
    bookId: "native",
    status: "finished",
    timestamp,
    createdAt: timestamp,
    isDeleted: false,
  });
  const books = await load();
  expect(books).toHaveLength(1);
  const b = books[0];
  expect(b.shelf).toBe("on-holiday");
  expect(b.stars).toBe(3.75);
  expect(b.status).toBe("Finished");
  expect(b.marks).toHaveLength(2);
  expect(b.marks[0].reference).toBe(true);
  expect(timelineFor(b, "Libby").active).toEqual(["2020-02-02", "2020-02-03"]);
  expect(timelineFor(b, "Reader").active).toEqual(["2022-03-10"]);
  expect(timelineFor(b, "Goodreads").active).toEqual([]);
  await db.readingState.update("finish", { isDeleted: true });
  expect((await load())[0].finish).toBe("");
  await db.books.update("native", { isDeleted: true });
  expect((await load())[0].sources).toEqual(["Libby", "Goodreads"]);
});
it("keeps the original Goodreads score when Reader overrides it and never invents a finish", async () => {
  await addBook();
  await replaceHistory(file([{ ...work, goodreads: { ...work.goodreads, shelf: "read" } }]));
  const rows = (await importedHistory())!.books;
  const library = await db.books.toArray();
  expect(ratingIndex(library, rows)(new Map()).get("native")).toBe(3.75);
  await db.books.update("native", { rating: 4 });
  const [book] = await load();
  expect(book.stars).toBe(4);
  expect(timelineFor(book, "Reader").stars).toBe(4);
  expect(timelineFor(book, "Goodreads").stars).toBe(3.75);
  expect(await db.readingState.count()).toBe(0);
  expect((await db.books.get("native"))?.rating).toBe(4);
  await removeHistory();
  expect((await load())[0].stars).toBe(4);
});

it("keeps a suggested edition’s score out of the imported work timeline", async () => {
  await addBook();
  await db.books.update("native", { rating: 2 });
  await replaceHistory(file([{ ...work, readerId: undefined }]));
  const suggestion = { bookId: "native", workId: work.id, passages: [], separate: false };
  const books = journalBooks(
    await journalRecords(),
    await importedHistory(),
    new Map([["native", suggestion]]),
  );
  expect(books).toHaveLength(2);
  expect(books.find((b) => b.readerId === "native")?.stars).toBe(2);
  expect(books.find((b) => b.sources.includes("Goodreads"))?.stars).toBe(3.75);
});

it("does not put a score on an ambiguous edition, or confuse no rating with zero stars", async () => {
  await replaceHistory(file([work]));
  const rows = (await importedHistory())!.books;
  const copy = { title: work.title, author: work.author, id: "copy" };
  const second = { ...copy, id: "second" };
  const verified = { workId: work.id, passages: [{}], separate: false };
  const suggestion = { ...verified, passages: [] };
  for (const library of [
    [copy, second],
    [second, copy],
  ]) {
    const match = ratingIndex(library, rows);
    expect(match(new Map()).size).toBe(0);
    expect(
      match(
        new Map([
          ["copy", suggestion],
          ["second", verified],
        ]),
      ),
    ).toEqual(new Map([["second", 3.75]]));
    expect(
      match(
        new Map([
          ["copy", verified],
          ["second", verified],
        ]),
      ).size,
    ).toBe(0);
    expect(
      match(
        new Map([
          ["copy", { ...verified, separate: true }],
          ["second", verified],
        ]),
      ),
    ).toEqual(new Map([["second", 3.75]]));
  }
  expect(
    ratingIndex([copy], [{ ...rows[0], goodreads: { ...work.goodreads, rating: 0 } }])(new Map())
      .size,
  ).toBe(0);
  const duplicate = { ...rows[0], id: "another", readerId: undefined, goodreads: undefined };
  expect(ratingIndex([copy], [...rows, duplicate])(new Map()).size).toBe(0);
  for (const fields of [{ author: "Unknown Author" }, { title: "?" }]) {
    expect(ratingIndex([{ ...copy, ...fields }], [{ ...rows[0], ...fields }])(new Map()).size).toBe(
      0,
    );
  }
});

it("keeps a later lookup searchable without recording a read or overwriting a custom shelf", async () => {
  await replaceHistory(
    file([
      {
        ...work,
        libby: [
          {
            ...work.libby[0],
            started: "2021-01-01",
            marks: [work.libby[0].marks[1]],
          },
        ],
      },
    ]),
  );
  const [b] = await load();
  expect(b.active).toEqual([]);
  expect(b.marks[0].text).toBe("Saved");
  expect(b.status).toBe("On shelf");
  expect(b.shelf).toBe("on-holiday");
  expect(b.finish).toBe("");
});

it("keeps Kindle transfers and undated passages out of activity and finishes", async () => {
  const kindle = {
    sent: ["2019-10-10"],
    marks: [{ text: "A passage", location: 82, date: null, note: "A note" }],
    days: [],
  };
  const row = {
    id: "personal",
    title: "Personal document",
    author: "",
    cover: null,
    libby: [],
    kindle,
  };
  await replaceHistory(file([row]));
  const [book] = await load();
  expect(book.active).toEqual([]);
  expect(book.events[0]).toMatchObject({
    detail: "Sent to Kindle",
    date: "2019-10-10",
  });
  expect(book.marks[0]).toMatchObject({
    source: "Kindle",
    chapter: "Loc. 82",
    color: "",
    date: "",
    note: "A note",
  });
  expect(book.finish).toBe("");
  const day = { date: "2019-11-01", minutes: 19 };
  await replaceHistory(
    file([
      {
        ...row,
        kindle: {
          ...kindle,
          days: [day],
          marks: [...kindle.marks, { ...kindle.marks[0], date: "2019-11-04" }],
        },
      },
    ]),
  );
  await expect(
    replaceHistory(file([{ ...row, kindle: { ...kindle, days: [day, day] } }])),
  ).rejects.toThrow();
  const [dated] = await load();
  expect(timelineFor(dated, "Kindle").active).toEqual(["2019-11-01", "2019-11-04"]);
  expect(dated.days.Reader).toEqual([]);
  expect(await db._sync_outbox.count()).toBe(0);
});

it("keeps device totals and remembered finishes out of dated activity", async () => {
  const timers = [{ milliseconds: 8800000, words: 45505, lastPositionDate: "2023-04-10" }];
  const row = {
    id: "timer",
    title: "A short book",
    author: "",
    cover: null,
    libby: [],
    kindle: { days: [], sent: [], marks: [], timers, lookups: 3 },
  };
  await replaceHistory(file([row]));
  const [unconfirmed] = await load();
  expect(unconfirmed.status).toEqual("On shelf");
  expect(unconfirmed.kindle?.timers).toEqual(timers);
  await replaceHistory(file([{ ...row, recalledFinish: true }]));
  const [b] = await load();
  expect(b.status).toBe("Finished");
  expect(b.finish).toBe("");
  expect(b.active).toEqual([]);
  expect(b.events.some((e) => e.finish)).toBe(false);
  expect(await db.readingSessions.count()).toBe(0);
  expect(await db._sync_outbox.count()).toBe(0);
});

async function addBook() {
  await db.books.add({
    id: "native",
    sourceFileId: parseFileId("xxh64:0000000000000001"),
    title: "Other edition",
    author: "Author",
    cover: null,
    fileSize: 1,
    dateAdded: 1,
    metadata: {},
    manifest: [],
    spine: [],
    toc: [],
    isDeleted: false,
  });
}

it("upgrades an existing v9 library without replacing records, pending writes or sync ownership", async () => {
  const name = "journal-migration";
  const legacy = new IndexedRecords(name, 90, {
    ...SYNC_V2_VERSION_7_STORES,
    _sync_metadata: "key",
    _sync_journal: "id",
  });
  const current = new EPUBReaderSyncV2DB(name);
  try {
    await legacy.open();
    const rows = {
      readingSessions: { id: "visit", activeMs: 25000 },
      _sync_metadata: { key: "owner", value: "account" },
      _sync_outbox: { key: "pending", id: "visit" },
    };
    for (const [store, row] of Object.entries(rows)) await legacy.table(store).put(row);
    legacy.close();
    await current.open();
    expect(await current.journalImports.count()).toBe(0);
    for (const [store, row] of Object.entries(rows))
      expect(await current.table(store).toArray()).toEqual([row]);
  } finally {
    legacy.close();
    await current.delete();
  }
});

it("hides isolated 3, 17 and 25 second opens and folds a brief return across midnight", async () => {
  await addBook();
  const day = (n: number) => new Date(2024, n, 1).getTime();
  const visit = (startedAt: number, seconds: number) => ({
    id: String(startedAt),
    bookId: "native",
    deviceId: "phone",
    readerInstanceId: "instance",
    startedAt,
    activeMs: seconds * 1000,
    lastActiveAt: startedAt + seconds * 1000,
    endedAt: startedAt + seconds * 1000,
    startSpineIndex: 1,
    endSpineIndex: 1,
    startScrollProgress: 0,
    endScrollProgress: 1,
    isDeleted: false,
  });
  await db.readingSessions.bulkPut([
    visit(day(1), 3),
    visit(day(2), 17),
    visit(day(3), 25),
    visit(day(3) + 3600000, 25),
    visit(day(5) - 40000, 30),
    visit(day(5), 25),
  ]);
  const [book] = await load();
  expect(book.active).toEqual(["2024-05-31"]);
  expect(book.time.Reader).toBe(55000);
  expect(monthsFor([book]).map((m) => m.key)).toEqual(["2024-05"]);
  expect(await db.readingSessions.count()).toBe(6);
});

it("keeps Goodreads dates distinct from rereads and overlapping Kindle timers", async () => {
  await addBook();
  await replaceHistory(
    file([
      {
        ...work,
        goodreads: { ...work.goodreads, shelf: "read", dateRead: "2019-03-10" },
        kindle: {
          timers: [
            { milliseconds: 120000, words: 200 },
            { milliseconds: 180000, words: 300 },
          ],
          days: [{ date: "2019-03-10", minutes: 2 }],
          sent: [],
          marks: [],
        },
      },
    ]),
  );
  const timestamp = new Date(2022, 5, 1, 12).getTime();
  await db.readingState.put({
    id: "reread",
    bookId: "native",
    timestamp,
    createdAt: timestamp,
    status: "finished",
    isDeleted: false,
  });
  const [book] = await load();
  expect(book.finish).toBe("2022-06-01");
  expect(book.goodreadsDate).toBe("2019-03-10");
  expect(timelineFor(book, "Reader").events.some((e) => e.reread)).toBe(false);
  expect(book.events.some((e) => e.reread)).toBe(true);
  expect(book.time).toEqual({ Kindle: 180000, Reader: 0, Libby: 600000 });
  expect(timelineFor(book, "Goodreads").days.Kindle).toEqual([]);
  expect(
    monthsFor([book]).flatMap((m) =>
      m.entries.filter((e) => e.label.includes("Your review")).map(() => m.key),
    ),
  ).toEqual(["2019-03"]);
});

it("counts matched finishes once per period and only charts time at supported precision", async () => {
  await addBook();
  const read = { ...work.goodreads, shelf: "read" };
  await replaceHistory(
    file([
      {
        ...work,
        goodreads: { ...read, dateRead: "2020-02-03" },
        kindle: {
          days: [{ date: "2020-02-03", minutes: 2 }],
          timers: [{ milliseconds: 300000, words: 800, lastPositionDate: "2021-05-03" }],
          marks: [],
          sent: [],
        },
      },
      {
        id: "undated",
        title: "Earlier",
        author: "Writer",
        cover: null,
        libby: [],
        goodreads: read,
      },
      {
        id: "custom",
        title: "Later",
        author: "Writer",
        cover: null,
        libby: [],
        goodreads: work.goodreads,
      },
    ]),
  );
  for (const year of [2020, 2022]) {
    const timestamp = new Date(year, 1, 3, 13).getTime();
    await db.readingState.put({
      id: String(year),
      bookId: "native",
      timestamp,
      createdAt: timestamp,
      status: "finished",
      isDeleted: false,
    });
  }
  const records = await journalRecords();
  const works = await load();
  const { native, history } = journalStatsInput({ records, works, filtered: false });
  const stats = (range: ReadingSessionRange) =>
    buildReadingSessionsOverview({
      ...native,
      history,
      range,
      now: new Date(2023, 0, 1).getTime(),
    });
  const year = stats({ kind: "calendar-year", year: 2020 });
  expect(year).toMatchObject({
    finishedBookCount: 1,
    goodreadsCount: 1,
    totalActiveMs: 720000,
    activeDays: 2,
    sessionCount: 0,
    unchartedMs: 0,
  });
  expect(year.timeBuckets[1].activeMs).toBe(720000);
  const month = stats({ kind: "calendar-month", year: 2020, month: 1 });
  expect(month).toMatchObject({ totalActiveMs: 720000, unchartedMs: 600000 });
  expect(month.timeBuckets[2].activeMs).toBe(120000);
  expect(stats({ kind: "calendar-year", year: 2021 }).totalActiveMs).toBe(0);
  expect(stats({ kind: "calendar-year", year: 2022 }).finishedBookCount).toBe(1);
  expect(stats({ kind: "all" })).toMatchObject({
    finishedBookCount: 2,
    goodreadsCount: 2,
    totalActiveMs: 900000,
    unchartedMs: 180000,
  });
});

it("keeps a multi-month Libby timer out of individual months and daily visits", async () => {
  await replaceHistory(file([{ ...work, libby: [{ ...work.libby[0], started: "2020-01-30" }] }]));
  const { native, history } = journalStatsInput({
    records: await journalRecords(),
    works: await load(),
    filtered: false,
  });
  const stats = (range: ReadingSessionRange) =>
    buildReadingSessionsOverview({
      ...native,
      history,
      range,
      now: new Date(2020, 2, 1).getTime(),
    });
  expect(stats({ kind: "calendar-month", year: 2020, month: 1 }).totalActiveMs).toBe(0);
  expect(stats({ kind: "rolling", days: 30 }).totalActiveMs).toBe(0);
  expect(stats({ kind: "calendar-year", year: 2020 })).toMatchObject({
    totalActiveMs: 600000,
    unchartedMs: 600000,
    averageSessionMs: 0,
    recentSessions: [],
    activeDays: 2,
  });
});

it("navigates earlier than twelve months and can return after filtering", () => {
  const now = new Date(2025, 4, 31);
  const earliest = new Date(2021, 11, 1).getTime();
  const first = { kind: "calendar-month", year: 2021, month: 11 } as const;
  const next = { kind: "calendar-month", year: 2022, month: 0 } as const;
  expect(adjacentPeriods(next, now, earliest).earlier).toEqual(first);
  expect(adjacentPeriods(first, now, now.getTime())).toEqual({ earlier: undefined, later: next });
  expect(adjacentPeriods({ kind: "calendar-year", year: 2022 }, now, now.getTime()).later).toEqual({
    kind: "calendar-year",
    year: 2023,
  });
});

it("keeps Play Books holdings separate from dated marks, finishes and timed visits", async () => {
  const row = { id: "p", title: "Drift", author: "Writer", libby: [], cover: null };
  const mark = {
    kind: "highlight",
    text: "A passage",
    note: "A note",
    date: "2021-03-14",
    page: 16,
    modifiedAt: 1615723200000,
  };
  const playBooks = {
    titles: ["Drift"],
    marks: [mark, { kind: "bookmark", text: "", note: "", date: "2021-03-14", page: 18 }],
  };
  await replaceHistory(
    file([
      { ...row, playBooks },
      { ...row, id: "q", title: "Quiet", playBooks: { titles: ["Quiet"], marks: [] } },
    ]),
  );
  const works = await load();
  expect(works.find((b) => b.title === "Quiet")).toMatchObject({
    sources: ["Play Books"],
    active: [],
    status: "On shelf",
  });
  const book = works.find((b) => b.title === "Drift")!;
  expect(timelineFor(book, "Play Books").active).toEqual(["2021-03-14"]);
  expect(timelineFor(book, "Reader").active).toEqual([]);
  expect(book.marks[0]).toMatchObject({
    ...mark,
    source: "Play Books",
    chapter: "p. 16",
    color: "",
  });
  const records = await journalRecords();
  const { native, history } = journalStatsInput({
    records,
    works,
    filtered: true,
    source: "Play Books",
  });
  expect(
    buildReadingSessionsOverview({ ...native, history, range: { kind: "all" }, now: Date.now() }),
  ).toMatchObject({ activeDays: 1, totalActiveMs: 0, finishedBookCount: 0, sessionCount: 0 });
  expect(
    journalStatsInput({ records, works, filtered: true, source: "Kindle" }).history.days.size,
  ).toBe(0);
});

it("retains undated rereads only in all time and ignores counts on unfinished shelves", async () => {
  const row = { ...work, libby: [], goodreads: { ...work.goodreads, shelf: "read", readCount: 3 } };
  await replaceHistory(file([row]));
  await expect(
    replaceHistory(file([{ ...row, goodreads: { ...row.goodreads, readCount: -1 } }])),
  ).rejects.toThrow();
  const works = await load();
  expect(works[0]).toMatchObject({ reads: 3, active: [], finish: "" });
  const { native, history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  expect(
    buildReadingSessionsOverview({ ...native, history, range: { kind: "all" } }),
  ).toMatchObject({
    rereadCount: 2,
    finishedBookCount: 1,
    totalActiveMs: 0,
    activeDays: 0,
  });
  expect(
    buildReadingSessionsOverview({
      ...native,
      history,
      range: { kind: "calendar-year", year: 2021 },
    }),
  ).toMatchObject({
    rereadCount: 0,
    finishedBookCount: 0,
  });
  await replaceHistory(
    file([{ ...row, goodreads: { ...row.goodreads, shelf: "currently-reading" } }]),
  );
  expect((await load())[0].reads).toBe(0);
});

it("merges overlapping finishes and counts deliberate same-day rereads, including after reload", async () => {
  await addBook();
  await replaceHistory(
    file([
      {
        ...work,
        goodreads: { ...work.goodreads, shelf: "read", dateRead: "2021-03-14", readCount: 2 },
      },
    ]),
  );
  const start = new Date(2021, 2, 14, 10).getTime();
  const add = async (id: string, status: "reading" | "finished", timestamp: number) =>
    db.readingState.add({
      id,
      bookId: "native",
      status,
      timestamp,
      createdAt: timestamp,
      isDeleted: false,
    });
  await add("first", "finished", start);
  await add("replica", "finished", start + 1);
  await add("again", "reading", start + 2);
  await add("duplicate", "reading", start + 3);
  const [inProgress] = await load();
  expect(inProgress.events.filter((e) => e.restart)).toHaveLength(1);
  expect(inProgress.status).toBe("Reading");
  expect(inProgress.events.some((e) => e.reread)).toBe(false);
  await add("second", "finished", start + 4);
  db.close();
  await db.open();
  const records = await journalRecords();
  const works = await load();
  expect(works[0].reads).toBe(2);
  expect(works[0].events.filter((e) => e.reread)).toHaveLength(1);
  expect(monthsFor(works)[0].entries[0].label).toContain("Finished rereading");
  for (const source of [undefined, "Reader", "Goodreads"] as const) {
    const { native, history } = journalStatsInput({ works, records, filtered: false, source });
    const stats = buildReadingSessionsOverview({
      ...native,
      history,
      range: { kind: "calendar-year", year: 2021 },
    });
    expect(stats.finishedBookCount).toBe(1);
    expect(stats.rereadCount).toBe(source === "Goodreads" ? 0 : 1);
  }
  await db.readingState.update("again", { isDeleted: true });
  await db.readingState.update("duplicate", { isDeleted: true });
  expect((await load())[0].events.some((e) => e.reread)).toBe(false);
});

it("adds new finishes after an undated import without backdating its reads", async () => {
  await addBook();
  const row = { ...work, libby: [], goodreads: { ...work.goodreads, shelf: "read", readCount: 2 } };
  const invalid = JSON.stringify({
    version: 1,
    goodreadsThrough: "2021-12-31",
    books: [{ ...row, goodreads: { ...row.goodreads, dateRead: "2022-01-01" } }],
  });
  await expect(
    replaceHistory(new File([invalid], "future.json") as unknown as globalThis.File),
  ).rejects.toThrow();
  const text = JSON.stringify({ version: 1, goodreadsThrough: "2021-12-31", books: [row] });
  await replaceHistory(new File([text], "history.json") as unknown as globalThis.File);
  const timestamp = new Date(2022, 0, 1, 12).getTime();
  await db.readingState.add({
    id: "new",
    bookId: "native",
    status: "finished",
    timestamp,
    createdAt: timestamp,
    isDeleted: false,
  });
  const works = await load();
  expect(works[0]).toMatchObject({ reads: 3, active: ["2022-01-01"] });
  const { native, history } = journalStatsInput({
    records: await journalRecords(),
    works,
    filtered: false,
  });
  const stats = (range: ReadingSessionRange) =>
    buildReadingSessionsOverview({ ...native, history, range });
  expect(stats({ kind: "calendar-year", year: 2021 }).rereadCount).toBe(0);
  expect(stats({ kind: "calendar-year", year: 2022 }).rereadCount).toBe(1);
  expect(stats({ kind: "all" }).rereadCount).toBe(2);
});

it("keeps print loans visible without creating reading days or guessing returns", async () => {
  const nlb = [{ borrowed: "2020-03-01", returned: "2020-03-15" }, { borrowed: "2021-06-03" }];
  await replaceHistory(file([{ ...work, libby: [], goodreads: undefined, nlb }]));
  const [b] = await load();
  expect(b.status).toBe("Loan only");
  expect(b.reads).toBe(0);
  expect(b.active).toEqual([]);
  expect(monthsFor([b])).toEqual([]);
  const scope = timelineFor(b, "NLB");
  expect(scope.active).toEqual(["2020-03-01", "2020-03-15", "2021-06-03"]);
  expect(monthsFor([scope]).map((m) => m.entries[0].label)).toEqual([
    "Borrowed in print",
    "Borrowed in print · Returned",
  ]);
  expect(b.events).toHaveLength(3);
});

it("counts corroborated Readest days once, preserving a separate print loan", async () => {
  const mark = {
    date: "2020-03-01",
    placedAt: 1583064000000,
    chapter: "First",
    page: 14,
    kind: "highlight",
    text: "Text",
    note: "Note",
  };
  await replaceHistory(
    file([
      {
        ...work,
        libby: [],
        goodreads: undefined,
        readest: { marks: [mark, { ...mark, kind: "bookmark", text: "", note: "" }] },
        nlb: [{ borrowed: "2020-02-20" }],
      },
    ]),
  );
  const works = await load();
  expect(works[0].active).toEqual(["2020-03-01"]);
  expect(works[0].marks[0].chapter).toBe("First · p. 14");
  expect(works[0].reads).toBe(0);
  expect(works[0].status).not.toBe("Loan only");
  const input = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
    source: "Readest",
  });
  expect([...input.history.days]).toEqual(["2020-03-01"]);
  expect(input.history.times).toEqual([]);
  expect(input.native.finishes).toEqual([]);
});

it("credits an undated personal finish only in all time and never to Goodreads", async () => {
  await replaceHistory(file([{ ...work, libby: [], goodreads: undefined, recalledFinish: true }]));
  const works = await load();
  expect(works[0].reads).toBe(1);
  const { native, history } = journalStatsInput({
    records: await journalRecords(),
    works,
    filtered: false,
  });
  const stats = (range: ReadingSessionRange) =>
    buildReadingSessionsOverview({ ...native, history, range });
  expect(stats({ kind: "all" })).toMatchObject({
    finishedBookCount: 1,
    goodreadsCount: 0,
    activeDays: 0,
  });
  expect(stats({ kind: "calendar-year", year: 2021 }).finishedBookCount).toBe(0);
});

it("omits stopped attempts from month navigation without erasing the book or its earlier finish", async () => {
  await addBook();
  const states = ["reading", "finished", "reading", "dnf", "reading"] as const;
  for (const [index, status] of states.entries()) {
    const timestamp = new Date(2025, index, 8, 12).getTime();
    await db.readingState.add({
      id: String(index),
      bookId: "native",
      status,
      timestamp,
      createdAt: timestamp,
      isDeleted: false,
    });
    if (status !== "dnf" && index !== 4) continue;
    const [book] = await load();
    expect(book.active).toHaveLength(index + 1);
    const expected = index === 4 ? ["2025-05", "2025-02", "2025-01"] : ["2025-02", "2025-01"];
    expect(monthsFor([book]).map((m) => m.key)).toEqual(expected);
    expect(monthsFor([timelineFor(book, "Reader")]).map((m) => m.key)).toEqual(expected);
    expect(book.reads).toBe(1);
  }
});

it("keeps a Goodreads DNF and its marks in Books without creating a reading month", async () => {
  await replaceHistory(
    file([{ ...work, goodreads: { ...work.goodreads, shelf: "did-not-finish" } }]),
  );
  const [book] = await load();
  expect(book.status).toBe("DNF");
  expect(monthsFor([book])).toEqual([]);
  expect(monthsFor([timelineFor(book, "Libby")])).toEqual([]);
  expect(book.marks).toHaveLength(2);
  expect(book.time.Libby).toBeGreaterThan(0);
});

it("keeps finishes on either side of a stopped reread, including a same-day restart", async () => {
  await replaceHistory(
    file([
      {
        ...work,
        libby: [],
        goodreads: { ...work.goodreads, shelf: "read", dateRead: "2025-06-12" },
      },
    ]),
  );
  await addBook();
  const add = (status: "finished" | "reading" | "dnf", month: number, hour: number) => {
    const timestamp = new Date(2025, month - 1, 8, hour).getTime();
    return db.readingState.add({
      id: String(timestamp),
      bookId: "native",
      status,
      timestamp,
      createdAt: timestamp,
      isDeleted: false,
    });
  };
  await add("finished", 2, 12);
  await add("reading", 3, 12);
  await add("dnf", 4, 12);
  const [book] = await load();
  expect(monthsFor([book]).map((m) => m.key)).toEqual(["2025-06", "2025-02"]);
  expect(monthsFor([timelineFor(book, "Reader")]).map((m) => m.key)).toEqual(["2025-02"]);
  await add("reading", 4, 13);
  const months = monthsFor(await load());
  expect(months.map((m) => m.key)).toEqual(["2025-06", "2025-04", "2025-02"]);
  expect(months[1].entries[0].label).toBe("Started reading");
});

it("keeps Goodreads months, separate finishes and unknown reads across import", async () => {
  const goodreads = {
    ...work.goodreads,
    shelf: "read",
    readCount: 3,
    datesRead: ["2021-01", "2025-12-05"],
  };
  const row = { ...work, libby: [], goodreads };
  await replaceHistory(file([row]));
  const works = await load();
  expect(works[0]).toMatchObject({ reads: 3, finish: "2025-12-05", active: goodreads.datesRead });
  const { native, history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  const year = (year: number) =>
    buildReadingSessionsOverview({ ...native, history, range: { kind: "calendar-year", year } });
  expect(year(2021)).toMatchObject({ finishedBookCount: 1, rereadCount: 0, activeDays: 0 });
  expect(year(2025)).toMatchObject({ finishedBookCount: 1, rereadCount: 1 });
  expect(year(2024).finishedBookCount).toBe(0);
  for (const datesRead of [["2021-13"], ["2022-01", "2022-01"], ["2023-01", "2022-01"]]) {
    await expect(
      replaceHistory(file([{ ...row, goodreads: { ...goodreads, datesRead } }])),
    ).rejects.toThrow();
  }
});

it("counts a linked finish once across months and retains the Reader-only date", async () => {
  await addBook();
  await replaceHistory(
    file([
      {
        ...work,
        libby: [],
        goodreads: {
          ...work.goodreads,
          shelf: "read",
          dateRead: "2024-12-31",
          readerFinishIds: ["late"],
        },
      },
    ]),
  );
  const timestamp = new Date(2025, 0, 1, 12).getTime();
  await db.readingState.add({
    id: "late",
    bookId: "native",
    status: "finished",
    timestamp,
    createdAt: timestamp,
    isDeleted: false,
  });
  const records = await journalRecords(),
    works = await load();
  expect(works[0].reads).toBe(1);
  const input = { works, records, filtered: false };
  expect(journalStatsInput(input).native.finishes.map((e) => e.source)).toEqual(["Goodreads"]);
  expect(journalStatsInput({ ...input, source: "Reader" }).native.finishes[0].timestamp).toBe(
    timestamp,
  );
});

it("keeps the imported month when a later finish follows the cutoff in the same month", async () => {
  await addBook();
  const row = {
    ...work,
    libby: [],
    goodreads: {
      ...work.goodreads,
      shelf: "read",
      datesRead: ["2020-01-03", "2021-12"],
      readCount: 2,
    },
  };
  const text = JSON.stringify({ version: 1, goodreadsThrough: "2021-12-25", books: [row] });
  await replaceHistory(new File([text], "history.json") as unknown as globalThis.File);
  const timestamp = new Date(2021, 11, 29, 12).getTime();
  await db.readingState.add({
    id: "later",
    bookId: "native",
    status: "finished",
    timestamp,
    createdAt: timestamp,
    isDeleted: false,
  });
  const works = await load();
  const { history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  expect(history.rereads[0].dates).toEqual(["2021-12", "2021-12-29"]);
});

it.each([
  ["half-read", "Partly read", 2],
  ["currently-reading", "Reading", 2],
  ["to-read", "Want to read", 1],
] as const)("counts a dated finish before a move to %s", async (shelf, status, readCount) => {
  const goodreads = { ...work.goodreads, shelf, dateRead: "2021-04-18", readCount };
  await replaceHistory(file([{ ...work, libby: [], goodreads }]));
  const works = await load();
  expect(works[0]).toMatchObject({ shelf, status, reads: 1, finish: "2021-04-18" });
  const { native, history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  expect(
    buildReadingSessionsOverview({
      ...native,
      history,
      range: { kind: "calendar-year", year: 2021 },
    }),
  ).toMatchObject({ finishedBookCount: 1, rereadCount: 0 });
  await replaceHistory(file([{ ...work, libby: [], goodreads: { ...goodreads, dateRead: null } }]));
  expect((await load())[0]).toMatchObject({ shelf, reads: 0 });
});

it("counts year-only finishes without manufacturing January activity", async () => {
  const goodreads = { ...work.goodreads, shelf: "read", yearsRead: ["2021"], readCount: 1 };
  await replaceHistory(file([{ ...work, libby: [], goodreads }]));
  const works = await load();
  expect(works[0].finish).toBe("2021");
  expect(monthsFor(works)).toEqual([]);
  const { native, history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  const stats = (range: ReadingSessionRange) =>
    buildReadingSessionsOverview({ ...native, history, range });
  expect(stats({ kind: "calendar-year", year: 2021 })).toMatchObject({
    finishedBookCount: 1,
    activeDays: 0,
  });
  expect(stats({ kind: "calendar-month", year: 2021, month: 0 }).finishedBookCount).toBe(0);
  expect(stats({ kind: "all" }).finishedBookCount).toBe(1);
});

it("counts a recalled reread without changing the source shelf or dated count", async () => {
  const goodreads = { ...work.goodreads, shelf: "to-read", dateRead: "2021-08-27", readCount: 2 };
  await replaceHistory(file([{ ...work, libby: [], goodreads, recalledReads: 2 }]));
  const works = await load();
  expect(works[0]).toMatchObject({ reads: 2, goodreadsReads: 1, shelf: "to-read" });
  const { native, history } = journalStatsInput({
    works,
    records: await journalRecords(),
    filtered: false,
  });
  expect(
    buildReadingSessionsOverview({ ...native, history, range: { kind: "all" } }).rereadCount,
  ).toBe(1);
  expect(
    buildReadingSessionsOverview({
      ...native,
      history,
      range: { kind: "calendar-year", year: 2021 },
    }).rereadCount,
  ).toBe(0);
});

it("places an existing read in an estimated year only in combined statistics", async () => {
  const goodreads = { ...work.goodreads, shelf: "read", dateRead: "2026-01-25", readCount: 2 };
  await replaceHistory(file([{ ...work, libby: [], goodreads, reconstructedYear: "2021" }]));
  const works = await load();
  expect(works[0]).toMatchObject({ reads: 2, finish: "2026-01-25", reconstructedYear: "2021" });
  const records = await journalRecords();
  function stats(year: number, source?: "Goodreads") {
    const { native, history } = journalStatsInput({ works, records, filtered: false, source });
    return buildReadingSessionsOverview({
      ...native,
      history,
      range: { kind: "calendar-year", year },
    });
  }
  expect(stats(2021)).toMatchObject({ finishedBookCount: 1, activeDays: 0, rereadCount: 0 });
  expect(stats(2021).goodreadsCount).toBe(0);
  expect(stats(2021, "Goodreads").finishedBookCount).toBe(0);
  expect(stats(2026).rereadCount).toBe(1);
  await replaceHistory(
    file([
      { ...work, libby: [], goodreads: { ...goodreads, readCount: 1 }, reconstructedYear: "2021" },
    ]),
  );
  expect((await load())[0].reads).toBe(1);
});
