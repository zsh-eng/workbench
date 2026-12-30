import "fake-indexeddb/auto";
import { expect, it, afterEach } from "vite-plus/test";
import { Writing } from "../src/notes/document";
import { Library, saveBlob } from "../src/library";
import { empty, newRow, articleRef, articleSource, type Catalog } from "../src/model";
import { openWriting, persist } from "../src/notes/replica";
import { pack, unpack } from "../src/archive";

function variedText() {
  const bytes = crypto.getRandomValues(new Uint8Array(60000));
  return Array.from(bytes, (b) => String.fromCharCode(33 + (b % 90))).join("");
}

const seed = "One tree 🌳 and a river.";
const sessions: Library[] = [];
function original() {
  const catalog = empty();
  catalog.papers.push({ ...newRow("paper"), title: "Geography", authors: [], tags: [] });
  catalog.notes.push({
    ...newRow("note", 100),
    paperId: "paper",
    body: seed,
    origin: { app: "Zotero", key: "Z" },
  });
  return catalog;
}
async function open(data: Catalog = original(), files = new Map<string, Blob>()) {
  const library = new Library("editor-" + crypto.randomUUID());
  await library.open();
  sessions.push(library);
  await library.ingest(data, files);
  return library;
}
afterEach(async () => {
  for (const library of sessions.splice(0)) {
    library.close();
    await library.db.delete();
  }
});
it("merges simultaneous first edits of an imported note and preserves attribution", async () => {
  const a = await open(),
    b = await open();
  const x = await openWriting(a, "note"),
    y = await openWriting(b, "note");
  x.text.insert(0, "North. ");
  y.text.insert(seed.length, " South.");
  await persist(a, "note", x);
  await persist(b, "note", y);
  const h = (await a.all()).noteHeads[0],
    k = (await b.all()).noteHeads[0];
  expect(h.id).not.toBe(k.id);
  await a.raw.table("noteHeads").put(k);
  await b.raw.table("noteHeads").put(h);
  await x.receive(a, [h, k, k]);
  await y.receive(b, [k, h]);
  expect(x.value()).toBe("North. " + seed + " South.");
  expect(y.value()).toBe(x.value());
  await expect.poll(() => b.snapshot().notes[0]?.body).toBe(x.value());
  const merged = await a.all();
  expect(merged.notes[0]).toMatchObject({
    body: x.value(),
    createdAt: 100,
    origin: { key: "Z", app: "Zotero" },
  });
  const transfer = await unpack(await pack(merged, (f) => a.file(f)));
  const c = await open(transfer.data, transfer.files);
  const z = await openWriting(c, "note");
  expect(z.value()).toBe(x.value());
  z.text.insert(z.text.length, " East.");
  await persist(c, "note", z);
  const copied = await c.all();
  expect(copied.noteHeads).toHaveLength(3);
  expect(copied.notes[0].body).toBe(x.value() + " East.");
  x.dispose();
  y.dispose();
  z.dispose();
});
it("retries a racing save in another tab and never reanimates a deleted note", async () => {
  const library = await open();
  const a = await openWriting(library, "note"),
    b = await openWriting(library, "note");
  a.text.insert(0, "Before. ");
  b.text.insert(seed.length, " After.");
  await Promise.all([persist(library, "note", a), persist(library, "note", b)]);
  const all = await library.all();
  expect(all.noteHeads).toHaveLength(1);
  expect(all.notes[0].body).toBe("Before. " + seed + " After.");
  await library.remove("notes", "note");
  b.text.insert(0, "Obsolete");
  await expect(persist(library, "note", b)).rejects.toThrow(/removed/);
  await expect.poll(() => library.snapshot().notes.length).toBe(0);
  expect((await library.all()).notes[0].isDeleted).toBe(true);
  a.dispose();
  b.dispose();
});
it("uses a checked file for large snapshots and keeps the text portable", async () => {
  const library = await open();
  const body = variedText();
  await library.saveNote("note", body);
  const data = await library.all();
  const head = data.noteHeads[0];
  expect(typeof head.state).toBe("object");
  expect(await (await library.file(data.notes[0].fullText!)).text()).toBe(body);
  const file = await pack(data, (ref) => library.file(ref));
  const transfer = await unpack(file);
  const second = await open(transfer.data, transfer.files);
  await expect.poll(() => second.snapshot().notes[0]?.body.length).toBe(body.length);
  const doc = await openWriting(second, "note");
  expect(doc.value()).toBe(body);
  doc.dispose();
  const changes = await open();
  await changes.saveNote("note", "my own revision");
  await changes.ingest(transfer.data, transfer.files);
  expect((await changes.all()).notes[0].body).toBe("my own revision");
});
it("ignores an empty text cache but keeps the original in the backup", () => {
  const file = { id: "xxh64:0011223344556677", size: 0, name: "tmp", type: "text/plain" };
  const ed = {
    ...newRow("att"),
    title: "Scan",
    paperId: "book",
    pdf: { ...file, size: 200 },
    text: file,
    projection: "Zotero text",
  };
  expect(articleRef(ed)).toBeUndefined();
  expect(articleSource(ed)).toBe("PDF text");
});

it("normalizes line endings before the first concurrent edit and keeps distinct seeds distinct", async () => {
  const first = await Writing.open("A\r\nB\rC");
  const same = await Writing.open("A\nB\nC");
  const different = await Writing.open("A\nB\nD");
  first.text.insert(1, " Δ");
  same.text.insert(same.text.length, " 🌻");
  first.doc.import(same.snapshot());
  expect(first.value()).toBe("A Δ\nB\nC 🌻");
  different.doc.import(same.snapshot());
  expect(different.value()).toContain("A\nB\nD");
  expect(different.value()).toContain("A\nB\nC 🌻");
  for (const doc of [first, same, different]) doc.dispose();
});
it("sends small edits as a tail and can add the next immutable block without replacing the first", async () => {
  const library = await open();
  const large = variedText();
  await library.saveNote("note", large);
  const start = (await library.all()).noteHeads[0];
  expect(typeof start.state).toBe("object");
  for (const suffix of "aβcde") {
    const change = await openWriting(library, "note");
    change.text.insert(change.text.length, suffix);
    await persist(library, "note", change);
    change.dispose();
    const {
      noteHeads: [latest],
    } = await library.all();
    expect(latest.state).toEqual(start.state);
    expect(latest.chunks).toBeUndefined();
    expect(latest.tail?.length).toBeLessThan(4000);
    expect(await library.raw.table("bytes").count()).toBe(1);
  }
  const change = await openWriting(library, "note");
  const extra = variedText();
  change.text.insert(change.text.length, extra);
  await persist(library, "note", change);
  change.dispose();
  const transfer = await unpack(await pack(await library.all(), (ref) => library.file(ref)));
  const head = transfer.data.noteHeads[0];
  expect(head.state).toEqual(start.state);
  expect(head.chunks).toHaveLength(1);
  expect(head.tail).toBeUndefined();
  const restored = await open(transfer.data, transfer.files);
  const note = await openWriting(restored, "note");
  expect(note.value()).toBe(large + "aβcde" + extra);
  note.dispose();
  const chunk = head.chunks![0];
  await restored.raw.table("available").delete(chunk.id);
  await expect.poll(() => restored.snapshot().noteIssues.get("note")).toMatch(/haven’t downloaded/);
  await restored.raw.table("available").put({ id: chunk.id, uploaded: true });
  await expect.poll(() => restored.snapshot().noteIssues.size).toBe(0);
  expect(restored.snapshot().notes[0].body).toBe(large + "aβcde" + extra);
});
it("rejects a corrupt editing history before import and isolates unreadable notes in an existing profile", async () => {
  const library = await open();
  await library.saveNote("note", "A revised note");
  const data = await library.all();
  await expect.poll(() => library.snapshot().notes[0]?.body).toBe("A revised note");
  const inconsistent = structuredClone(data);
  inconsistent.notes[0].body = "A different note";
  await expect(unpack(await pack(inconsistent, (ref) => library.file(ref)))).rejects.toThrow(
    /Invalid note history/,
  );
  const broken = { ...data.noteHeads[0], revision: crypto.randomUUID(), state: "bad base64" };
  data.noteHeads = [broken];
  await expect(unpack(await pack(data, (ref) => library.file(ref)))).rejects.toThrow(
    /Invalid note history/,
  );
  await library.raw.table("noteHeads").put(broken);
  await expect.poll(() => library.snapshot().noteIssues.get("note")).toMatch(/Unable to read/);
  expect(library.snapshot().notes[0].body).toBe("A revised note");
  expect(library.snapshot().papers[0].title).toBe("Geography");
  expect(library.snapshot().error).toBeUndefined();
  await expect(library.all()).rejects.toThrow();
});

it.each([false, true])(
  "reopens the previous complete revision after a cold restart (binary base %s)",
  async (binary) => {
    const sender = await open(),
      browser = await open();
    const prior = "Field observations, revised." + (binary ? variedText() : "");
    await sender.saveNote("note", prior);
    const earlier = (await sender.all()).noteHeads[0];
    if (binary) {
      if (typeof earlier.state === "string") throw Error("Expected a file");
      const original = earlier.state;
      const file = await sender.file(original);
      await browser.raw.transaction("rw", [{ name: "bytes" }, { name: "available" }], (tx) =>
        saveBlob(tx, file, original.id, true),
      );
      await sender.raw.table("noteHeads").put({
        ...earlier,
        revision: crypto.randomUUID(),
        chunks: Array.from({ length: 125 }, () => original),
      });
    }
    await browser.raw.table("noteHeads").put(earlier);
    await expect.poll(() => browser.snapshot().notes[0]?.body).toBe(prior);
    const incoming = await openWriting(sender, "note");
    const extra = "\n" + variedText();
    incoming.text.insert(incoming.text.length, extra);
    await persist(sender, "note", incoming);
    incoming.dispose();
    const recent = (await sender.all()).noteHeads[0];
    if (typeof recent.state === "string") throw Error("Expected a file");
    const ref = recent.state;
    expect(ref).not.toEqual(earlier.state);
    await browser.raw.table("noteHeads").put(recent);
    await expect
      .poll(() => browser.snapshot().noteIssues.get("note"))
      .toMatch(/haven’t downloaded/);
    browser.close();
    sessions.pop();
    const restarted = new Library(browser.name);
    sessions.push(restarted);
    await restarted.open();
    expect(restarted.snapshot().notes[0].body).toBe(prior);
    expect(restarted.snapshot().noteIssues.get("note")).toMatch(/available edits/);
    const local = await openWriting(restarted, "note");
    local.text.insert(0, "Morning. ");
    await persist(restarted, "note", local);
    local.dispose();
    await expect.poll(() => restarted.snapshot().notes[0].body).toBe("Morning. " + prior);
    await expect(restarted.all()).rejects.toThrow(/not on this device/);
    const file = await sender.file(ref);
    await restarted.raw.transaction("rw", [{ name: "bytes" }, { name: "available" }], (tx) =>
      saveBlob(tx, file, ref.id, true),
    );
    await expect.poll(() => restarted.snapshot().noteIssues.size).toBe(0);
    expect(restarted.snapshot().notes[0].body).toBe("Morning. " + prior + extra);
    await unpack(await pack(await restarted.all(), (f) => restarted.file(f)));
  },
);
it("bounds history references and retains mergeable operations when resealing the base", async () => {
  const library = await open();
  await library.saveNote("note", variedText());
  const head = (await library.all()).noteHeads[0];
  if (typeof head.state === "string") throw Error("Expected a binary history");
  // Duplicate packets are idempotent. Simulate a large list of valid files
  // without allocating hundreds of megabytes in the test worker.
  const repeated = {
    ...head,
    revision: crypto.randomUUID(),
    chunks: Array.from({ length: 125 }, () => head.state),
  };
  await library.raw.table("noteHeads").put(repeated);
  const value = await openWriting(library, "note");
  const prior = value.snapshot();
  value.text.insert(0, "Today. ");
  const expected = value.value();
  await persist(library, "note", value);
  value.dispose();
  const current = (await library.all()).noteHeads[0];
  expect(current.chunks).toBeUndefined();
  const restored = await openWriting(library, "note");
  restored.doc.import(prior);
  expect(restored.value()).toBe(expected);
  restored.dispose();
  await unpack(await pack(await library.all(), (f) => library.file(f)));
});

it("keeps an emoji spanning the synchronized preview boundary intact in the full note", async () => {
  const library = await open();
  const prefix = "a".repeat(11_999);
  const body = prefix + "🌊 in the morning";
  await library.saveNote("note", body);
  const data = await library.all();
  expect(data.notes[0].body).toBe(prefix);
  expect(await (await library.file(data.notes[0].fullText!)).text()).toBe(body);
  const { data: copy, files } = await unpack(await pack(data, (ref) => library.file(ref)));
  const restored = await open(copy, files);
  const doc = await openWriting(restored, "note");
  expect(doc.value()).toBe(body);
  doc.dispose();
});
