import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { unpack } from "../src/archive";

// Exercise the real Bun SQLite importer without relying on a user's database.
it("checks recovered HTML and excludes trashed children from the active reading state", async () => {
  const root = mkdtempSync(join(tmpdir(), "papers-source-"));
  try {
    const db = new DatabaseSync(join(root, "zotero.sqlite"));
    try {
      db.exec(
        [
          "CREATE TABLE libraries(libraryID, type)",
          "INSERT INTO libraries VALUES(1, 'user')",
          "CREATE TABLE items(itemID, libraryID, itemTypeID, key, dateAdded DEFAULT '2025-02-05 08:35:46',dateModified DEFAULT '2025-03-03 10:56:00')",
          "CREATE TABLE itemTypes(itemTypeID,typeName)",
          "INSERT INTO itemTypes VALUES(1,'article'),(2,'attachment'),(3,'annotation'),(4,'note')",
          "INSERT INTO items(itemID,libraryID,itemTypeID,key) VALUES(1,1,1,'ARTICLE1'),(2,1,2,'LIVEFILE'),(3,1,2,'OLDFILE1'),(4,1,3,'OLDMARK1'),(5,1,4,'OLDNOTE1')",
          "CREATE TABLE itemAttachments(itemID, parentItemID, contentType, path)",
          "INSERT INTO itemAttachments VALUES(2,1,'application/pdf','storage:paper.pdf'),(3,1,'application/pdf','storage:paper.pdf')",
          "INSERT INTO items(itemID,libraryID,itemTypeID,key) VALUES(6,1,2,'WEBPAGE1')",
          "INSERT INTO itemAttachments VALUES(6,1,'text/html','storage:old.html')",
          "CREATE TABLE itemNotes(itemID,parentItemID,title,note)",
          "INSERT INTO itemNotes VALUES(5,3,'Draft','<p>Keep this.</p>')",
          "CREATE TABLE itemAnnotations(itemID,parentItemID,type,position,text)",
          "INSERT INTO itemAnnotations VALUES(4,3,1,'{\"pageIndex\":4,\"rects\":[[4,5,8,12]]}','Keep this too.')",
          "CREATE TABLE deletedItems(itemID)",
          "INSERT INTO deletedItems VALUES(3)",
          "CREATE TABLE itemData(itemID, fieldID, valueID)",
          "CREATE TABLE fields(fieldID, fieldName)",
          "CREATE TABLE itemDataValues(valueID, value)",
          "CREATE TABLE itemCreators(itemID, creatorID, creatorTypeID,orderIndex)",
          "CREATE TABLE creators(creatorID,firstName,lastName)",
          "CREATE TABLE creatorTypes(creatorTypeID,creatorType)",
          "CREATE TABLE itemTags(itemID,tagID)",
          "CREATE TABLE tags(tagID,name)",
          "CREATE TABLE collections(libraryID,collectionID)",
          "CREATE TABLE collectionItems(collectionID,itemID,orderIndex)",
        ].join(";\n"),
      );
    } finally {
      db.close();
    }
    for (const [index, name] of ["LIVEFILE", "OLDFILE1"].entries()) {
      const dir = join(root, "storage", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "paper.pdf"), "%PDF-" + name);
      const path = join(dir, ".zotero-reader-state");
      writeFileSync(path, JSON.stringify({ pageIndex: index + 3, top: 387.5 }));
      utimesSync(path, 1000, 1000 + index);
    }
    const web = join(root, "storage", "WEBPAGE1");
    mkdirSync(web);
    writeFileSync(join(web, ".zotero-ft-cache"), "Original cached article");
    const out = join(root, "fixture.papers");
    const map = join(root, "map.json");
    const prepare = () =>
      execFileSync(
        "bun",
        ["scripts/cli.ts", "prepare", "--zotero", root, "--out", out, "--replacements", map],
        { stdio: "pipe" },
      );
    writeFileSync(map, JSON.stringify({ files: { WEBPAGE1: "reading.pdf" } }));
    writeFileSync(join(root, "reading.pdf"), "%PDF-test");
    expect(prepare).toThrow(/different file type/);
    writeFileSync(map, JSON.stringify({ files: { WEBPAGE1: "reading.html" } }));
    writeFileSync(join(root, "reading.html"), "%PDF-test");
    expect(prepare).toThrow(/Invalid replacement/);
    writeFileSync(join(root, "reading.html"), "<article>Reading copy</article>");
    const evidence = {
      match: "variant",
      note: "A revised version.",
      url: "https://example.org/version",
    };
    const mapWith = (url: string) =>
      JSON.stringify({
        files: { WEBPAGE1: "reading.html" },
        evidence: { WEBPAGE1: { ...evidence, url } },
      });
    writeFileSync(map, mapWith("javascript:alert(1)"));
    expect(prepare).toThrow();
    writeFileSync(map, mapWith(evidence.url));
    prepare();
    const { data, files } = await unpack(new Blob([readFileSync(out)]));
    expect(data.positions).toMatchObject([{ editionId: "z-LIVEFILE", page: 4, pdfTop: 387.5 }]);
    expect(data.editions[1].isDeleted).toBe(true);
    expect(await files.get(data.editions[1].pdf!.id)!.text()).toBe("%PDF-OLDFILE1");
    expect(data.marks).toMatchObject([{ quote: "Keep this too.", isDeleted: true }]);
    expect(data.editions.find((e) => e.id === "z-WEBPAGE1")).toMatchObject({
      recovered: "reading.html",
      recovery: evidence,
      missingName: "old.html",
      projection: "Recovered web page",
      html: { name: "reading.html", type: expect.stringMatching(/^text\/html\b/) },
    });
    const page = data.editions.find((e) => e.id === "z-WEBPAGE1")!;
    expect(await files.get(page.text!.id)!.text()).toBe("Original cached article");
    expect(data.notes).toMatchObject([{ body: "Keep this.", isDeleted: true }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
