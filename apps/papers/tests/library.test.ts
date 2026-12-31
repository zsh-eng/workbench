import "fake-indexeddb/auto";
import { afterEach, expect, it } from "vite-plus/test";
import { Library } from "../src/library";
import {
  empty,
  membership,
  newRow,
  references,
  displayTitle,
  descendants,
  sortFolders,
} from "../src/model";
import { preamble, readProjection } from "../src/projection";
import { transcribed } from "../scripts/extract";
import { articleRef, articleSource } from "../src/model";
import { MAX_FILE, stage } from "../src/files";
import { header, pack, unpack, validate } from "../src/archive";
import { createSyncClientState, type SyncClientState } from "@zsh-eng/local-sync";
import { labelCovers } from "../scripts/sources";
import { readingFiles } from "../scripts/reading-files";
import { importFiles, single } from "../src/ingest";

const sessions: Library[] = [];
async function open(signedIn = false, restored = true) {
  let value: SyncClientState = {
    ...createSyncClientState("fixture-device"),
    bootstrapped: restored,
  };
  const session = new Library(
    "papers-test-" + crypto.randomUUID(),
    signedIn
      ? {
          read: () => value,
          write: (next) => {
            value = next;
          },
        }
      : undefined,
  );
  sessions.push(session);
  await session.open();
  return session;
}
afterEach(async () => {
  for (const library of sessions.splice(0)) {
    library.close();
    await library.db.delete();
  }
});
async function sample() {
  const data = empty(),
    files = new Map<string, Blob>();
  const pdf = await stage(
    files,
    new Blob(["%PDF-test"], { type: "application/pdf" }),
    "sample.pdf",
  );
  const markdown = await stage(
    files,
    new Blob(["# A first line\n\nRead me."], { type: "text/markdown" }),
    "content.md",
  );
  data.papers.push({
    ...newRow("book", 1000, 2000),
    title: "Research",
    authors: ["A. Author"],
    tags: [],
  });
  data.editions.push({ ...newRow("copy"), paperId: "book", title: "Original", pdf, markdown });
  data.folders.push(
    { ...newRow("parent"), name: "Saved" },
    { ...newRow("child"), parentId: "parent", name: "History" },
  );
  data.links.push(membership("book", "parent"), membership("book", "child"));
  data.marks.push({
    ...newRow("mark", 4000, 5000),
    origin: { app: "Zotero", key: "AA7BB8CC", author: "Reviewer", external: true },
    paperId: "book",
    editionId: "copy",
    color: "#def456",
    kind: "highlight",
    quote: "Selected text",
    comment: "A comment",
    tags: [],
    anchors: [
      { page: 1, rects: [[3, 20, 10, 24]] },
      { page: 2, rects: [[10, 8, 14, 22]] },
    ],
  });
  data.notes.push({ ...newRow("note"), paperId: "book", body: "First version" });
  return { data, files };
}
it("round-trips portable metadata, geometry, authorship, dates and unique files", async () => {
  const { data, files } = await sample();
  data.editions.push({ ...data.editions[0], id: "second" });
  const bundle = await pack(data, async (f) => files.get(f.id)!);
  const recovered = await unpack(bundle);
  expect(recovered.files.size).toBe(2);
  expect(recovered.data).toEqual(data);
  const restored = await open();
  await restored.ingest(recovered.data, recovered.files);
  const out = await restored.all();
  expect(out.marks).toEqual(data.marks);
  expect(await (await restored.file(data.editions[0].pdf!)).text()).toBe("%PDF-test");
  expect(await restored.db._sync_outbox.count()).toBe(0);
});
it("fails closed on malformed or corrupted backups, even after staging bytes", async () => {
  const { data, files } = await sample();
  const bundle = await pack(data, async (f) => files.get(f.id)!);
  await expect(unpack(bundle.slice(0, -1))).rejects.toThrow("Missing");
  await expect(unpack(new Blob([bundle, "extra"]))).rejects.toThrow("trailing");
  await expect(unpack(new Blob(["not Papers"]))).rejects.toThrow("Papers library");
  const damaged = await unpack(new Blob([bundle.slice(0, -1), "!"]));
  const library = await open();
  await expect(library.ingest(damaged.data, damaged.files)).rejects.toThrow("verification failed");
  expect((await library.all()).papers).toEqual([]);
  await library.ingest(data, files);
  expect((await library.all()).papers).toHaveLength(1);
});
it("refuses duplicate IDs, mismatched editions and excessive record bodies", async () => {
  const { data } = await sample();
  await expect(header({ ...data, papers: [...data.papers, ...data.papers] })).rejects.toThrow(
    "Duplicate",
  );
  expect(() => validate({ ...data, editions: [] })).toThrow("Mismatched");
  expect(() => validate({ ...data, papers: [] })).toThrow("No paper");
  await expect(
    header({ ...data, notes: [{ ...data.notes[0], body: "漢".repeat(30000) }] }),
  ).rejects.toThrow();
  const library = await open();
  await expect(
    library.put("notes", { ...data.notes[0], body: "漢".repeat(30000) }),
  ).rejects.toThrow();
});
it("retries imports without resurrecting deleted marks or overwriting edits", async () => {
  const library = await open(true);
  const { data, files } = await sample();
  expect(await library.ingest(data, files)).toBe(8);
  expect(await library.db._sync_outbox.count()).toBe(8);
  expect((await library.db.pending()).every((c) => c.hlc.wallTimeMs === 0)).toBe(true);
  await library.patch("papers", "book", { title: "Updated" });
  await library.remove("marks", "mark");
  expect(await library.ingest(data, files)).toBe(0);
  const stored = await library.all();
  expect(stored.marks[0].isDeleted).toBe(true);
  expect((await library.db.pending()).filter((c) => c.hlc.wallTimeMs > 0)).toHaveLength(2);
  expect(stored.papers[0].title).toBe("Updated");
  expect((await library.db.pending()).every((c) => !c.value.includes("%PDF-"))).toBe(true);
});
it("does not lose long notes or keep stale truncated previews", async () => {
  const library = await open();
  const { data, files } = await sample();
  await library.ingest(data, files);
  const body = "🌿".repeat(25000) + "important last sentence";
  await library.saveNote("note", body);
  const note = (await library.all()).notes[0];
  expect(note.body.length).toBeLessThan(body.length);
  expect(await (await library.file(note.fullText!)).text()).toBe(body);
  await library.saveNote("note", "Short update");
  const updated = await library.all();
  expect(updated.notes[0].body).toBe("Short update");
  expect(references(updated).size).toBe(2);
});
it("supports nested and overlapping folders, including unlinking and relinking", async () => {
  const library = await open();
  const { data, files } = await sample();
  await library.ingest(data, files);
  expect([...descendants(data.folders, "parent")]).toEqual(["parent", "child"]);
  expect(sortFolders(data.folders).map((f) => f.depth)).toEqual([0, 1]);
  await library.setFolders("book", []);
  await library.setFolders("book", ["child", "parent"]);
  await library.removeFolder("parent");
  const out = await library.all();
  expect(out.papers).toHaveLength(1);
  expect(out.links.filter((r) => !r.isDeleted).map((r) => r.folderId)).toEqual(["child"]);
  expect(out.folders.find((f) => f.id === "child")?.parentId).toBeUndefined();
});
it("keeps titles intact when creating concise cover labels", async () => {
  const { data } = await single(
    new File(
      ["# Attention: a long subtitle that should remain available in search and details"],
      "example.md",
    ),
  );
  const paper = data.papers[0];
  expect(paper.title).toContain("long subtitle");
  expect(displayTitle(paper).length).toBeLessThanOrEqual(72);
  expect(displayTitle({ ...paper, title: "Annual_report_2026.pdf" })).toBe("Annual report 2026");
  expect(displayTitle({ ...paper, shortTitle: "My title" })).toBe("My title");
  paper.shortTitle = "From the source";
  labelCovers(data, { [paper.id]: "On attention" });
  expect(displayTitle(paper)).toBe("On attention");
  expect(paper.shortTitle).toBe("From the source");
  expect(paper.title).toContain("long subtitle");
  expect(() => labelCovers(data, { unknown: "Missing" })).toThrow(/unknown paper/);
  expect(() => labelCovers(data, { [paper.id]: "A".repeat(73) })).toThrow(/Invalid/);
});

it("keeps the source, accepts verified versions, and restores the chosen article after export", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  await db.ingest(data, files);
  const ed = data.editions[0];
  const engine = "gemini-helium-low";
  const attach = async (pdf: string, body: string) => {
    const blob = new Blob([preamble({ model: engine, source: pdf, pages: 2 }), body]);
    const ref = await stage(files, blob, "version.md");
    await db.attach(ed.id, ref, blob);
    return ref;
  };
  const valid = "<!-- page 1 -->\n\n# Hello\n\n<!-- page 2 -->\n\nWorld.";
  await expect(attach("xxh64:0000000000000000", valid)).rejects.toThrow(/different PDF/);
  await expect(attach(ed.pdf!.id, "<!-- page 1 -->\n\n# Hello")).rejects.toThrow(/missing pages/);
  const m = await attach(ed.pdf!.id, valid);
  await attach(ed.pdf!.id, valid);
  const result = await unpack(await pack(await db.all(), (ref) => db.file(ref)));
  expect(result.files.size).toBe(3);
  expect(result.data.marks).toEqual(data.marks.map((mark) => ({ ...mark, isDeleted: false })));
  const current = result.data.editions[0];
  expect(current.versions).toHaveLength(1);
  expect(current.markdown).toEqual(ed.markdown);
  expect(articleRef(current)).toEqual(m);
  expect(articleSource(current)).toBe("Helium");
  expect(readProjection(await result.files.get(m.id)!.text())?.source).toBe(ed.pdf!.id);
  await db.patch("editions", ed.id, { selectedVersion: undefined });
  expect(articleRef((await db.all()).editions[0])).toEqual(ed.markdown);
});
it("keeps a manual page map, original text and annotations together through import and export", async () => {
  const { data, files } = await sample();
  const ed = data.editions[0];
  ed.pageCount = 2;
  delete ed.markdown;
  ed.text = await stage(files, new Blob(["Original\fText"]), ".zotero-ft-cache");
  const db = await open();
  await db.ingest(data, files);
  const before = await db.all();
  const header = preamble({
    source: ed.pdf!.id,
    model: "manual",
    pages: 2,
    metadata: { title: "Printed title", shortTitle: "", authors: [], year: "", doi: "", venue: "" },
  });
  expect(() => readProjection(header.replace('"manual"', '"unknown"'))).toThrow();
  const article = new File(
    [header, "<!-- page 1 -->\n\n# Printed title\n\n<!-- page 2 -->\n\n## Second part"],
    "Reviewed.md",
    { type: "text/markdown" },
  );
  expect(await importFiles(db, [article], () => {})).toBe("Article attached");
  const result = await unpack(await pack(await db.all(), (ref) => db.file(ref)));
  expect(result.data.papers).toEqual(before.papers);
  expect(result.data.marks).toEqual(before.marks);
  expect(result.data.notes).toEqual(before.notes);
  const current = result.data.editions[0];
  expect(current).toMatchObject({ pdf: ed.pdf, text: ed.text });
  expect(articleSource(current)).toBe("Markdown");
  expect(current.versions).toMatchObject([{ engine: "Markdown", suggestions: false }]);
  const text = await result.files.get(articleRef(current)!.id)!.text();
  expect(readProjection(text)).toMatchObject({ model: "manual", source: ed.pdf!.id, pages: 2 });
  expect(text).toBe(await article.text());
  await db.patch("editions", ed.id, { selectedVersion: undefined });
  expect(await importFiles(db, [article], () => {})).toBe("Already in your library");
  expect(articleRef((await db.all()).editions[0])).toEqual(ed.text);
  expect(await db.db._sync_outbox.count()).toBe(0);
});
it("checks the selected PDF and page count before attaching a manual version", async () => {
  const { data, files } = await sample();
  const ed = data.editions[0];
  ed.pageCount = 2;
  const db = await open();
  await db.ingest(data, files);
  const before = await db.all();
  const attach = async (source: string, pages: number) => {
    const body = "<!-- page 1 -->\n\nFirst" + (pages === 2 ? "\n\n<!-- page 2 -->\n\nSecond" : "");
    const blob = new Blob([preamble({ source, pages, model: "manual" }), body]);
    return db.attach(ed.id, await stage(files, blob, "Reviewed.md"), blob);
  };
  await expect(attach("xxh64:0000000000000000", 2)).rejects.toThrow(/different PDF/);
  await expect(attach(ed.pdf!.id, 1)).rejects.toThrow(/different PDF/);
  expect(await db.all()).toEqual(before);
  expect(await attach(ed.pdf!.id, 2)).toBe(true);
});
it("matches a dropped article to the committed PDF in either file order", async () => {
  const { data, files } = await sample();
  const archive = new File([await pack(data, async (f) => files.get(f.id)!)], "Source.papers");
  const source = data.editions[0].pdf!.id;
  const header = preamble({ model: "gemini-helium-low", source, pages: 1 });
  const article = new File([header, "<!-- page 1 -->\n\n# Article"], "Article.md");
  for (const chosen of [
    [article, archive],
    [archive, article],
  ]) {
    const db = await open();
    await importFiles(db, chosen, () => {});
    const catalog = await db.all();
    expect(catalog.editions).toHaveLength(1);
    expect(articleRef(catalog.editions[0])?.name).toBe("Article.md");
    await db.raw.table("editions").put({ ...data.editions[0], id: "second" });
    await expect(importFiles(db, [article], () => {})).rejects.toThrow("More than one copy");
  }
});
it("restores a re-dropped projection without reselecting it or pushing an old version list", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  await db.ingest(data, files);
  const ed = data.editions[0];
  const header = preamble({ source: ed.pdf!.id, pages: 1, model: "gemini-helium-low" });
  const make = (title: string) =>
    new File([header, "<!-- page 1 -->\n\n# " + title], title + ".md");
  const first = make("First"),
    second = make("Second");
  await importFiles(db, [first, second], () => {});
  const prior = (await db.all()).editions[0];
  expect(articleRef(prior)?.name).toBe("Second.md");
  const old = prior.versions![0].file;
  const events = await db.db.pending();
  await db.raw.table("bytes").delete(old.id);
  await db.raw.table("available").delete(old.id);
  expect(await importFiles(db, [first], () => {})).toBe("Already in your library");
  expect(await (await db.file(old)).text()).toEqual(await first.text());
  expect((await db.all()).editions[0]).toEqual(prior);
  expect(await db.db.pending()).toEqual(events);
});
it("checks restoration and size before reading a dropped transcription", async () => {
  const { data } = await sample();
  const source = data.editions[0].pdf!.id;
  const header = preamble({ model: "gemini-helium-low", source, pages: 1 });
  const article = new File([header, "<!-- page 1 -->\n\n# Article"], "Article.md");
  const restoring = await open(true, false);
  await restoring.raw.table("editions").put(data.editions[0]);
  await expect.poll(() => restoring.snapshot().editions.length).toBe(1);
  await expect(importFiles(restoring, [article], () => {})).rejects.toThrow("still restoring");
  expect(await restoring.db._sync_outbox.count()).toBe(0);
  Object.defineProperty(article, "size", { value: MAX_FILE + 1 });
  article.text = async () => {
    throw Error("Read the whole file");
  };
  await expect(importFiles(await open(), [article], () => {})).rejects.toThrow("100 MB");
});
it("rejects refused, missing or reordered transcriptions", () => {
  expect(transcribed("<!-- page 3 -->\n\nContent", [3])).toHaveLength(1);
  expect(() => transcribed("ERROR: Cannot read this scan.", [1, 2])).toThrow(
    /declined or could not read/,
  );
  expect(() => transcribed("<!-- page 3 -->\nI cannot transcribe that.", [3])).toThrow(/No usable/);
  expect(() => transcribed("<!-- page 2 -->\nPage 2", [1, 2])).toThrow(/exactly/);
  expect(() => transcribed("<!-- page 2 -->\nPage 2\n<!-- page 1 -->\nPage 1", [1, 2])).toThrow(
    /page 1/,
  );
});

it("attaches a replacement only to a missing file of the same kind, keeping the text and anchors", async () => {
  const { data, files } = await sample();
  const db = await open();
  const original = data.editions[0];
  const missing = { ...original, pdf: undefined, missing: "Lost.pdf", text: original.markdown };
  data.editions = [missing];
  await db.ingest(data, files);
  const blob = files.get(original.pdf!.id)!;
  await expect(
    db.recover(missing.id, { ...original, html: original.pdf, pdf: undefined }, blob),
  ).rejects.toThrow(/type/);
  await db.recover(missing.id, original, blob);
  const stored = await db.all();
  expect(stored.editions[0]).toMatchObject({
    missingName: "Lost.pdf",
    recovered: "sample.pdf",
    pdf: original.pdf,
    text: missing.text,
  });
  expect(stored.marks).toEqual(data.marks);
  await expect(db.recover(missing.id, original, blob)).rejects.toThrow(/no longer/);
});

it("prevents archive merges and exports during the first partial account pull", async () => {
  const db = await open(true, false);
  const { data, files } = await sample();
  await expect(db.ingest(data, files)).rejects.toThrow("still restoring");
  expect(() => db.requireRestored()).toThrow("still restoring");
  expect((await db.all()).notes).toEqual([]);
  expect(await db.db._sync_outbox.count()).toBe(0);
});

it("a visit does not create or overwrite a synced position", async () => {
  const db = await open(true);
  const { data, files } = await sample();
  data.positions.push({
    ...newRow("book", 1000),
    editionId: "copy",
    page: 4,
    offset: 0.25,
    articleOffset: 0,
    mode: "pdf",
  });
  await db.ingest(data, files);
  const pending = await db.db.pending();
  await db.visit("book");
  expect(await db.db.pending()).toEqual(pending);
  expect((await db.all()).positions).toEqual([{ ...data.positions[0], isDeleted: false }]);
});
it("omits a stale folder link without breaking the next export", async () => {
  const db = await open();
  const { data, files } = await sample();
  data.folders = [];
  await db.ingest(data, files);
  const full = await db.all();
  expect(full.links).toHaveLength(0);
  expect(validate(full).papers).toHaveLength(1);
});
it("preserves a new comment while recoloring and detects overlapping text edits", async () => {
  const db = await open();
  const { data, files } = await sample();
  await db.ingest(data, files);
  const old = data.marks[0];
  await db.saveMark(old, "Edited elsewhere");
  await db.saveMark(old, old.comment, "#42c092");
  expect((await db.all()).marks[0]).toMatchObject({
    color: "#42c092",
    comment: "Edited elsewhere",
  });
  await expect(db.saveMark(old, "Conflict")).rejects.toThrow(/changed elsewhere/);
  await db.saveNote("note", "Updated", data.notes[0]);
  await expect(db.saveNote("note", "Conflict", data.notes[0])).rejects.toThrow(/changed elsewhere/);
  expect((await db.all()).notes[0].body).toBe("Updated");
});
it("can recover a linked PDF without a filename and keep its HTML", async () => {
  const { data, files } = await sample();
  const db = await open();
  const pdf = data.editions[0].pdf!;
  const html = await stage(files, new Blob(["<p>Words</p>"]), "words.html");
  data.editions = [
    { ...data.editions[0], pdf: undefined, missing: "Full Text", missingKind: "pdf", html },
  ];
  await db.ingest(data, files);
  await db.recover("copy", { ...data.editions[0], pdf, html: undefined }, files.get(pdf.id)!);
  expect((await db.all()).editions[0]).toMatchObject({ pdf, html });
});

it("expands readable references with stable paths, source ids and times", async () => {
  const { data, files } = await sample();
  data.papers[0].title = "../Title [read](https://example.test)";
  data.editions[0].recovered = "paper.pdf";
  data.editions[0].recovery = { match: "variant", note: "Two extra pages." };
  const refs = references(data);
  const paths = Object.fromEntries(Array.from(refs.keys(), (id) => [id, "files/" + id + ".bin"]));
  const disk = new Map<string, Blob>();
  const pages = await readingFiles({ data, files }, paths, async (name, file) => {
    disk.set(name, file);
  });
  expect(pages.book).toMatch(/^papers\/[a-f0-9]{24}\.md$/);
  const page = await disk.get(pages.book)!.text();
  expect(page).toContain("Reviewer · Zotero · AA7BB8CC · 1970-01-01T00:00:04.000Z");
  expect(page).toContain("> Selected text");
  expect(page).toContain("Version differs · Two extra pages.");
  expect(page).toContain("A comment");
  expect(page).toContain("Saved / History");
  expect(page).not.toContain("[read](");
  expect(page).toContain("../" + paths[data.editions[0].pdf!.id]);
});

it("fills a missing Zotero PDF on reimport only when its cached text agrees", async () => {
  const { data, files } = await sample();
  const db = await open();
  const row = data.editions[0];
  const source = {
    ...row,
    text: row.markdown,
    origin: { app: "Zotero" as const, key: "A1B2C3D4" },
  };
  data.editions = [{ ...source, pdf: undefined, missing: "original.pdf", title: "Edited title" }];
  await db.ingest(data, files);
  const recovery = { match: "quotes" as const, note: "All four quotes occur on the same pages." };
  const recovered = { ...source, recovered: "fresh.pdf", recovery };
  data.editions = [{ ...recovered, text: undefined }];
  expect(await db.ingest(data, files)).toBe(0);
  expect((await db.all()).editions[0].missing).toBe("original.pdf");
  data.editions = [recovered];
  expect(await db.ingest(data, files)).toBe(1);
  expect((await db.all()).editions[0]).toMatchObject({
    title: "Edited title",
    missingName: "original.pdf",
    recovered: "fresh.pdf",
    recovery,
    pdf: row.pdf,
  });
  expect(await db.ingest(data, files)).toBe(0);
  await db.remove("editions", row.id);
  expect(await db.ingest(data, files)).toBe(0);
  expect((await db.all()).editions[0].isDeleted).toBe(true);
});

it("counts a blob referenced only by a deleted note until backup is complete", async () => {
  const { data, files } = await sample();
  const library = await open();
  await library.ingest(data, files);
  const fullText = await stage(files, new Blob(["x".repeat(17000)]), "long.txt");
  const deleted = { ...data.notes[0], isDeleted: true, fullText };
  await library.put("notes", deleted);
  await expect.poll(() => library.snapshot().fileRefs).toContainEqual(fullText);
  expect(library.snapshot().notes).toEqual([]);
  expect(library.snapshot().available.has(fullText.id)).toBe(false);
  await expect(pack(await library.all(), (f) => library.file(f))).rejects.toThrow(
    "not on this device",
  );
  await library.ingest({ ...data, notes: [deleted] }, files);
  await expect.poll(() => library.snapshot().available.has(fullText.id)).toBe(true);
  const backup = await unpack(await pack(await library.all(), (f) => library.file(f)));
  expect(await backup.files.get(fullText.id)!.text()).toBe("x".repeat(17000));
  expect(backup.data.notes[0].isDeleted).toBe(true);
});

it("protects edits made elsewhere but merges changes to independent fields", async () => {
  const { data, files } = await sample();
  const library = await open();
  await library.ingest(data, files);
  const base = data.papers[0];
  await library.patch("papers", base.id, { title: "New title" });
  await expect(library.patch("papers", base.id, { title: "My edit" }, base)).rejects.toThrow(
    /elsewhere/,
  );
  await library.patch("papers", base.id, { tags: ["A", "B"] }, base);
  expect((await library.all()).papers[0]).toMatchObject({ title: "New title", tags: ["A", "B"] });
  await expect(library.saveNote("note", "  ")).rejects.toThrow(/before saving/);
  await library.saveNote("note", "New text");
  await expect(library.saveNote("note", "My edit", data.notes[0])).rejects.toThrow(/elsewhere/);
  await expect(library.saveNote("note", "My edit", { paperId: "book" })).rejects.toThrow(
    /already exists/,
  );
  expect((await library.all()).notes[0].body).toBe("New text");
});

it("detects a well-formed single-byte change to an inline note and still reads old backups", async () => {
  const { data, files } = await sample();
  const archive = await pack(data, async (f) => files.get(f.id)!);
  const dataBytes = new Uint8Array(await archive.arrayBuffer());
  const len = new DataView(dataBytes.buffer).getUint32(8);
  const blobStart = 12 + len;
  const legacy = new Blob([
    "PAPERS01",
    dataBytes.slice(8, blobStart),
    dataBytes.slice(blobStart + 32),
  ]);
  const previous = await unpack(legacy);
  expect(previous.legacy).toBe(true);
  expect(previous.data.notes).toEqual(data.notes);
  const manifest = new TextDecoder().decode(dataBytes.slice(12, blobStart));
  const changed = manifest.replace("First version", "Worst version");
  expect(JSON.parse(changed).notes[0].body).toBe("Worst version");
  await expect(
    unpack(new Blob([dataBytes.slice(0, 12), changed, dataBytes.slice(blobStart)])),
  ).rejects.toThrow(/checksum/);
});

it("restoring a matching PDF cannot demote an unsynced article edit to an import", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  const source = {
    ...data.editions[0],
    text: data.editions[0].markdown,
    origin: { app: "Zotero" as const, key: "A1B2C3D4" },
  };
  data.editions = [{ ...source, pdf: undefined, missing: "original.pdf" }];
  await db.ingest(data, files);
  await db.attach(source.id, source.markdown!, files.get(source.markdown!.id)!);
  const after = (await db.all()).editions[0];
  const queue = await db.db.pending();
  data.editions = [{ ...source, updatedAt: after.updatedAt, recovered: "fresh.pdf" }];
  expect(await db.ingest(data, files)).toBe(0);
  expect(await db.db.pending()).toEqual(queue);
  expect((await db.all()).editions[0]).toEqual(after);
});

it("requires the original snapshot metadata and cache before filling a missing web page", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  const row = data.editions[0];
  const html = await stage(
    files,
    new Blob(["<article>Public</article>"], { type: "text/html" }),
    "page.html",
  );
  const metadata = await stage(files, new Blob(["source"]), "info.json");
  const source = {
    ...row,
    pdf: undefined,
    markdown: undefined,
    metadata,
    origin: { app: "Zotero" as const, key: "ABC12345" },
  };
  data.editions = [{ ...source, missing: "first.html", missingKind: "html" }];
  await db.ingest(data, files);
  const recovered = { ...source, html, recovered: "page.html" };
  data.editions = [{ ...recovered, metadata: row.markdown }];
  expect(await db.ingest(data, files)).toBe(0);
  data.editions = [{ ...recovered, text: row.markdown }];
  expect(await db.ingest(data, files)).toBe(0);
  data.editions = [recovered];
  expect(await db.ingest(data, files)).toBe(1);
  expect((await db.all()).editions[0]).toMatchObject({
    metadata,
    html,
    projection: "Recovered web page",
    missingName: "first.html",
  });
  expect(await db.ingest(data, files)).toBe(0);
});

it("keeps the original web cache and local edits through repeated recovery and export", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  const raw = "Cached text\r\n\nCafé · 2021\u00a0";
  const info = JSON.stringify({ url: "https://example.org/2021", accessDate: "2022-01-01" });
  const article = "<article><p>Reformatted page.</p></article>";
  const text = await stage(files, new Blob([raw]), "cache.txt");
  const metadata = await stage(files, new Blob([info]), "source.json");
  const html = await stage(files, new Blob([article], { type: "text/html" }), "replacement.html");
  const source = {
    ...data.editions[0],
    pdf: undefined,
    markdown: undefined,
    text,
    metadata,
    projection: "Zotero text",
    origin: { app: "Zotero" as const, key: "ABC12345" },
  };
  data.editions = [{ ...source, missing: "web.html" }];
  await db.ingest(data, files);
  await db.saveNote("note", "Keep my comment");
  await db.patch("papers", "book", { title: "Local title" });
  data.editions = [{ ...source, html, recovered: html.name }];
  expect(await db.ingest(data, files)).toBe(1);
  expect(await db.ingest(data, files)).toBe(0);
  const out = await unpack(await pack(await db.all(), (ref) => db.file(ref)));
  expect(out.data.editions[0]).toMatchObject({
    metadata,
    text,
    html,
    missingName: "web.html",
    recovered: html.name,
  });
  expect(out.data.papers[0].title).toBe("Local title");
  expect(out.data.notes[0].body).toBe("Keep my comment");
  expect(out.data.marks[0].anchors).toEqual(data.marks[0].anchors);
  for (const [ref, input] of [
    [text, raw],
    [metadata, info],
    [html, article],
  ] as const) {
    expect(new Uint8Array(await out.files.get(ref.id)!.arrayBuffer())).toEqual(
      new TextEncoder().encode(input),
    );
  }
});

it("only enriches an identical early reading copy and untouched cover with new evidence", async () => {
  const { data, files } = await sample();
  const db = await open(true);
  const metadata = await stage(
    files,
    new Blob(["{}"], { type: "application/json" }),
    "source.json",
  );
  const origin = { app: "Zotero" as const, key: "AK47BX3C" };
  const paper = { ...data.papers[0], metadata, origin };
  const early = {
    ...data.editions[0],
    metadata,
    origin: { ...origin, key: "AAABBB22" },
    recovered: "new.pdf",
  };
  data.papers = [paper];
  data.editions = [early];
  await db.ingest(data, files);
  const recovery = { match: "variant" as const, note: "The cover differs." };
  const incoming = { ...early, recovery, missingName: "old.pdf" };
  const wrong = await stage(
    files,
    new Blob(["%PDF-other"], { type: "application/pdf" }),
    "new.pdf",
  );
  data.editions = [{ ...incoming, pdf: wrong }];
  expect(await db.ingest(data, files)).toBe(0);
  data.editions = [{ ...incoming, metadata: early.markdown }];
  expect(await db.ingest(data, files)).toBe(0);
  data.editions = [incoming];
  data.papers = [{ ...paper, coverTitle: "Brief" }];
  expect(await db.ingest(data, files)).toBe(2);
  const result = await db.all();
  expect(result.editions[0]).toEqual({ ...incoming, isDeleted: false });
  expect(result.papers[0]).toEqual({ ...data.papers[0], isDeleted: false });
  expect(await db.ingest(data, files)).toBe(0);
  await db.patch("papers", paper.id, { coverTitle: "My cover" });
  data.editions = [{ ...incoming, recovery: { match: "text", note: "Do not replace." } }];
  expect(await db.ingest(data, files)).toBe(0);
  expect((await db.all()).editions[0]).toEqual({ ...incoming, isDeleted: false });
  expect((await db.all()).papers[0].coverTitle).toBe("My cover");
});

it("undo restores the original highlight once and cannot overwrite newer edits", async () => {
  const db = await open(true);
  const { data, files } = await sample();
  await db.ingest(data, files);
  const mark = (await db.all()).marks[0];
  const undo = await db.removeMark(mark);
  expect((await db.all()).marks[0].isDeleted).toBe(true);
  await undo();
  const restored = (await db.all()).marks[0];
  expect(restored).toEqual({ ...mark, isDeleted: false, updatedAt: restored.updatedAt });
  expect(restored.updatedAt).toBeGreaterThan(mark.updatedAt);
  await db.saveMark(restored, "Changed since removal");
  await expect(db.removeMark(restored)).rejects.toThrow(/changed elsewhere/);
  const latest = (await db.all()).marks[0];
  expect(latest.comment).toBe("Changed since removal");
  const again = await db.removeMark(latest);
  await expect(undo()).rejects.toThrow(/changed elsewhere/);
  await again();
  expect((await db.all()).marks[0].comment).toBe("Changed since removal");
});
