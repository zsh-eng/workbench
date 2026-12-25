import { db } from "@/data/database";
import {
  importedHistory,
  journalRecords,
  replaceHistory,
  removeHistory,
} from "@/data/journal";
import { journalBooks, timelineFor } from "@/features/journal/snapshot";
import { parseFileId } from "@/lib/files/file-id";
import { beforeEach, expect, it } from "vitest";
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
const load = async () =>
  journalBooks(await journalRecords(), await importedHistory());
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
  expect(timelineFor(dated, "Kindle").active).toEqual([
    "2019-11-01",
    "2019-11-04",
  ]);
  expect(dated.days.Reader).toEqual([]);
  expect(await db._sync_outbox.count()).toBe(0);
});

it("keeps device totals and remembered finishes out of dated activity", async () => {
  const timers = [
    { milliseconds: 8800000, words: 45505, lastPositionDate: "2023-04-10" },
  ];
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
