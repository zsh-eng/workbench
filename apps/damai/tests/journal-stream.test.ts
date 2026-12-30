import "fake-indexeddb/auto";
import { afterEach, expect, it } from "vite-plus/test";
import { DraftWriter } from "../src/journal/drafts";
import { Journal, pack } from "../src/journal/store";
import { latest, around, extend, capacity, results, dayLabel } from "../src/journal/stream";

const handles: Journal[] = [];
async function open() {
  const j = await Journal.open(crypto.randomUUID());
  handles.push(j);
  return j;
}
afterEach(() => {
  for (const j of handles.splice(0)) j.close();
});
it("revisits an anchored window without duplicates even when other devices backfill or edit", async () => {
  const db = await open();
  const send = (n: number) =>
    db.send({ kind: "text", text: String(n) }, { when: { at: n * 10, offset: 0 } });
  // Staggered delivery.
  for (let i = 0; i < 281; i++) await send((i * 37) % 281);
  const top = await latest(db);
  expect(top.rows.at(-1)?.event.body.text).toBe("280");
  let slice = top;
  for (let i = 0; i < 10; i++) {
    slice = await extend(db, slice, false);
    expect(slice.rows.length).toBeLessThanOrEqual(capacity);
  }
  expect(slice.rows[0].event.body.text).toBe("0");
  const anchor = slice.rows[63];
  await db.send({ kind: "text", text: "new" }, { parents: [anchor.event] });
  await send(63.5);
  await send(612);
  slice = await around(db, anchor);
  expect(slice.rows[40].event.body.text).toBe("new");
  expect(slice.rows[41].event.body.text).toBe("63.5");
  while (slice.later) {
    slice = await extend(db, slice, true);
    expect(new Set(slice.rows.map((h) => h.event.message)).size).toBe(slice.rows.length);
    expect(slice.rows.length).toBeLessThanOrEqual(capacity);
  }
  expect(slice.rows.at(-1)?.event.body.text).toBe("612");
});
it("finds current document bodies independently of their excerpts and ignores superseded text", async () => {
  const db = await open(),
    abort = new AbortController();
  const doc = await pack(new Blob(["Quiet. ".repeat(500) + "Winter walk."]), "text/markdown");
  const old = await db.send({ kind: "text", text: "winter" });
  await db.send({ kind: "text", text: "fall" }, { parents: [old] });
  await db.send(
    { kind: "document", title: "More", file: doc.ref, text: "Quiet." },
    { files: [doc] },
  );
  const hits = [];
  for await (const group of results(db, "WINTER", abort.signal)) hits.push(...group);
  expect(hits).toHaveLength(1);
  expect(hits[0].excerpt).toContain("Winter walk");
  abort.abort();
  expect((await results(db, "WINTER", abort.signal).next()).done).toBe(true);
  expect(dayLabel("2026-12-31", "2027-01-01")).toBe("Yesterday");
});

it("does not erase a newer draft when an offline window sends its copy", async () => {
  const db = await open();
  const a = new DraftWriter(db, "test"),
    b = new DraftWriter(db, "test");
  const writes = Array.from({ length: 40 }, (_, i) => a.write("entry " + i));
  await Promise.all(writes);
  await expect(b.write("other")).rejects.toThrow(/another window/);
  await db.send({ kind: "text", text: "other" }, { draft: await b.sending() });
  expect((await db.draft("test"))?.text).toBe("entry 39");
  await a.write("next");
  await a.discard();
  expect(await db.draft("test")).toBeUndefined();
});
