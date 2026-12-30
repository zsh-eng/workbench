import "fake-indexeddb/auto";
import { expect, it, onTestFinished } from "vite-plus/test";
import { pack, unpack } from "../src/archive";
import { routeTo } from "../src/context";
import { Library } from "../src/library";
import { empty, newRow, type Catalog } from "../src/model";
import { Writing } from "../src/notes/document";
import { linksTo } from "../src/notes/render";
import { openWriting, persist } from "../src/notes/replica";

async function open(data: Catalog, files = new Map<string, Blob>()) {
  const library = new Library("note-dst-" + crypto.randomUUID());
  await library.open();
  onTestFinished(async () => {
    library.close();
    await library.db.delete();
  });
  await library.ingest(structuredClone(data), files);
  return library;
}

function catalog(body: string) {
  const data = empty();
  data.papers.push({ ...newRow("paper", 1), title: "Fieldwork", authors: [], tags: [] });
  data.notes.push({
    ...newRow("note", 2),
    paperId: "paper",
    body,
    tags: ["coast"],
    origin: { app: "Zotero", key: "imported", author: "Lin" },
  });
  return data;
}

async function whole([body, left, right, expected]: string[]) {
  const data = catalog(body);
  const [base] = data.notes;
  const a = await open(data),
    b = await open(data);
  await a.saveNote("note", left, base);
  await b.saveNote("note", right, base);
  for (const [source, other] of [
    [a, b],
    [b, a],
  ]) {
    const joined = await openWriting(source, "note");
    try {
      const heads = (await other.all()).noteHeads;
      await joined.receive(other, heads);
      await joined.receive(other, heads);
      expect(joined.value()).toBe(expected);
    } finally {
      joined.dispose();
    }
  }
}

it.each([
  ["One tree 🌳.", "North. One tree 🌳.", "One tree 🌳. South.", "North. One tree 🌳. South."],
  ["X水𠮷潮Y", "Z水𠮷潮W", "X水!𠮷潮Y", "Z水!𠮷潮W"],
])("keeps the shared text of independent offline whole-note saves on %s", (...args) => whole(args));

async function wholeWithRepeat(seed: number) {
  // Both devices go offline before their first save of the same imported
  // text. The added appendix repeats a phrase from the middle. The phone
  // deletes one scalar from a later run. Keep that deletion at its source.
  const shared = ["航𠮷海", "海🌊風", "水e\u0301潮", "向月行"][seed % 4];
  const removed = Array.from(shared);
  removed.splice((seed >>> 2) % removed.length, 1);
  const copy = "XdefY";
  const appendix = "∿".repeat(2048 + (seed % 97)) + copy + "Z";
  const revised = (kept: string) => "BabcPdefQ" + kept + "RklmS" + appendix;
  const initial = (kept: string) => "Aabc" + copy + kept + "JklmM";
  const after = removed.join("");
  await whole([initial(shared), revised(shared), initial(after), revised(after)]);
}

async function simulate(seed: number) {
  let state = seed;
  const pick = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const glyph = () => ["潮", "𠮷", "🇸🇬", "🌊", "e\u0301", "🐦‍⬛"][pick(6)];
  const left = "Low " + glyph(),
    right = glyph() + " tide\n";
  const line = left + right;
  const intro = "Fieldwork\n\n";
  const data = catalog(intro + line + line);
  data.editions.push({ ...newRow("edition", 1), paperId: "paper", title: "Survey" });
  data.marks.push({
    ...newRow("mark", 2),
    paperId: "paper",
    editionId: "edition",
    kind: "highlight",
    quote: "Shore " + glyph(),
    color: "#ffda55",
    comment: "Start",
    tags: ["tide"],
    anchors: [{ page: 7, rects: [[5, 7, 8, 9]] }],
  });
  const mark = data.marks[0];
  const path = routeTo(mark.paperId, mark);
  const link = "\n> " + mark.quote + "\n>\n> [Page 7](" + path + ")\n";
  const inserted = " " + glyph() + " ",
    later = "Dawn " + glyph() + "\n";
  const remove = 1,
    write = 2,
    quote = 4,
    follow = remove | quote | 8;
  // A removes the first of two identical lines, B types in the second,
  // C links a highlight. A's next revision incorporates C but not B.
  const expected = (seen: number) =>
    (seen & 8 ? later : "") +
    intro +
    (seen & remove ? "" : line) +
    left +
    (seen & write ? inserted : "") +
    right +
    (seen & quote ? link : "");

  async function writer(index: number) {
    const source = structuredClone(data);
    if ((seed + index) % 2) source.notes[0].body = source.notes[0].body.replaceAll("\n", "\r\n");
    const library = await open(source);
    const writing = await openWriting(library, "note");
    onTestFinished(() => writing.dispose());
    writing.doc.setPeerId((1n << 63n) + BigInt(seed) * 4n + BigInt(index));
    async function save() {
      await persist(library, "note", writing);
      return (await library.all()).noteHeads[0];
    }
    return { library, writing, save };
  }
  const a = await writer(1),
    b = await writer(2),
    c = await writer(3);
  a.writing.text.delete(intro.length, line.length);
  b.writing.text.insert(intro.length + line.length + left.length, inserted);
  c.writing.text.insert(c.writing.text.length, link);
  const first = await a.save(),
    second = await b.save(),
    third = await c.save();
  await a.writing.receive(c.library, [third]);
  a.writing.text.insert(0, later);
  const latest = await a.save();
  expect(latest.id).toBe(first.id);
  expect(latest.revision).not.toBe(first.revision);
  const packets = { [remove]: first, [write]: second, [quote]: third, [follow]: latest };
  const order = [remove, write, quote, follow];
  for (let i = order.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const route of [order, order.toReversed()]) {
    let replica = await Writing.open(data.notes[0].body);
    let seen = 0;
    try {
      for (const [index, id] of [...route, remove, follow].entries()) {
        const head = structuredClone(packets[id]);
        await replica.receive(a.library, [head, head]);
        seen |= id;
        expect(replica.value(), route.join("→") + " through " + id).toBe(expected(seen));
        expect(replica.needs(head)).toBe(false);
        if (index === 1) {
          const restored = await Writing.open("", replica.draft());
          replica.dispose();
          replica = restored;
        }
      }
    } finally {
      replica.dispose();
    }
  }

  // Live sync keeps only the newest head per writer. A backup seeds a
  // fresh profile but never adds branches to an existing local note.
  await a.library.raw.table("noteHeads").bulkPut([second, third]);
  await a.library.saveMark(mark, "Still shallow");
  const backup = await unpack(await pack(await a.library.all(), (file) => a.library.file(file)));
  const fresh = await open(backup.data, backup.files);
  const copy = await fresh.all();
  const body = expected(follow | write);
  expect(copy.noteHeads.map((head) => head.revision).sort()).toEqual(
    [latest.revision, second.revision, third.revision].sort(),
  );
  expect(copy.notes[0]).toMatchObject({
    id: "note",
    body,
    markdown: true,
    createdAt: 2,
    tags: ["coast"],
    origin: data.notes[0].origin,
    paperId: "paper",
  });
  expect(copy.marks[0]).toMatchObject({
    ...mark,
    updatedAt: expect.any(Number),
    comment: "Still shallow",
  });
  expect(linksTo(copy.notes[0].body, routeTo(copy.notes[0].paperId, copy.marks[0]))).toBe(true);
  await b.library.ingest(backup.data, backup.files);
  expect((await b.library.all()).notes[0].body).toBe(expected(write));
}

const first = Number(process.env.PAPERS_NOTE_SEED ?? 8501);
const cases = Number(process.env.PAPERS_NOTE_CASES ?? (process.env.PAPERS_NOTE_SEED ? 1 : 6));
if (first >>> 0 !== first || !Number.isInteger(cases) || cases < 1 || cases > 64)
  throw Error("Use an unsigned 32-bit PAPERS_NOTE_SEED and 1–64 PAPERS_NOTE_CASES.");
for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  it("preserves an offline deletion across an appended quotation, seed " + seed, () =>
    wholeWithRepeat(seed),
  );
  it("merges offline note heads and restores linked highlights, seed " + seed, () =>
    simulate(seed),
  );
}
