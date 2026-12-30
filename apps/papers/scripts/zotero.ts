import { Database } from "bun:sqlite";
import { basename, dirname, resolve } from "node:path";
import { realpath, stat, readdir } from "node:fs/promises";
import { parseHTML } from "linkedom";
import {
  importedPosition,
  recoveryEvidence,
  type Edition,
  newRow,
  membership,
  type Box,
  type Mark,
  type FileRef,
} from "../src/model";
import { stage } from "../src/files";
import { inside, source, timestamp, json, type ImportSet } from "./sources";

interface Item {
  itemID: number;
  parent: number | null;
  key: string;
  typeName: string;
  dateAdded: string;
  dateModified: string;
  deleted: number;
  title?: string;
  note?: string;
  path?: string;
  contentType?: string;
}
interface Annotation {
  itemID: number;
  parentItemID: number;
  type: number;
  authorName?: string;
  text?: string;
  comment?: string;
  color?: string;
  pageLabel?: string;
  position: string;
  isExternal: number;
}
type Values = Record<string, string>;
type Creator = { itemID: number; firstName: string; lastName: string; creatorType: string };
interface Collection {
  collectionID: number;
  collectionName: string;
  parentCollectionID?: number;
  key: string;
  clientDateModified: string;
}
const kinds: Record<number, Mark["kind"]> = {
  1: "highlight",
  2: "note",
  3: "area",
  4: "ink",
  5: "underline",
  6: "text",
};
function grouped<T extends { itemID: number }>(rows: T[]) {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const list = map.get(row.itemID) ?? [];
    list.push(row);
    map.set(row.itemID, list);
  }
  return map;
}
function plain(html: string) {
  const { document } = parseHTML("<html><body>" + html + "</body></html>");
  document.querySelectorAll("script,style,noscript").forEach((el) => el.remove());
  document
    .querySelectorAll("p,li,br,div,tr,h1,h2,h3,h4,blockquote")
    .forEach((el) => el.after("\n"));
  return (document.body.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
async function replacements(path?: string) {
  const results = new Map<string, { root: string; file: string; evidence?: Edition["recovery"] }>();
  if (path) {
    const real = await realpath(path);
    const value = JSON.parse(await Bun.file(real).text()) as {
      root?: string;
      files: Values;
      evidence?: Record<string, unknown>;
    };
    for (const key of Object.keys(value.evidence ?? {})) {
      if (!Object.hasOwn(value.files, key)) throw Error("No replacement for evidence " + key);
    }
    const root = await realpath(resolve(dirname(real), value.root ?? "."));
    for (const [key, file] of Object.entries(value.files)) {
      if (!/^[A-Z0-9]{8}$/.test(key) || !/\.(pdf|html?)$/i.test(file))
        throw Error("Invalid replacement for " + key);
      const info = value.evidence?.[key];
      results.set(key, {
        root,
        file,
        evidence: info === undefined ? undefined : recoveryEvidence.parse(info),
      });
    }
  }
  return results;
}
export async function importZotero(set: ImportSet, folder: string, paths?: string) {
  const root = await realpath(folder);
  const sqlite = await inside(root, "zotero.sqlite");
  if (!sqlite) throw Error("Select a Zotero data directory containing zotero.sqlite.");
  if ((await inside(root, "zotero.sqlite-wal")) || (await inside(root, "zotero.sqlite-journal")))
    throw Error("Close Zotero and let it finish writing before making a snapshot.");
  // Work exclusively on a read-only, in-memory snapshot. No SQLite locks,
  // shared-memory files or WAL checkpoints touch the user's database.
  const snapshot = await Bun.file(sqlite).bytes();
  const db = Database.deserialize(snapshot, true);
  try {
    const replace = await replacements(paths);
    const { data, files } = set;
    const rows = <T>(sql: string) => db.query<T, []>(sql).all();
    const libs = rows<{ libraryID: number }>("select libraryID from libraries where type='user'");
    if (libs.length !== 1) throw Error("Expected one personal Zotero library.");
    const library = Number(libs[0].libraryID);
    const all = rows<Item>(
      [
        "select i.itemID,i.key,i.dateAdded,i.dateModified,t.typeName,d.itemID is not null as deleted,",
        "coalesce(a.parentItemID,n.parentItemID,m.parentItemID) parent,a.contentType,a.path,n.title,n.note",
        "from items i join itemTypes t using(itemTypeID) left join deletedItems d using(itemID)",
        "left join itemAttachments a using(itemID) left join itemNotes n using(itemID) left join itemAnnotations m using(itemID)",
        "where i.libraryID=" + library + " order by i.itemID",
      ].join(" "),
    );
    const items = new Map(all.map((row) => [row.itemID, row]));
    const item = (itemID: number) => {
      const value = items.get(itemID);
      if (!value || !/^[A-Z0-9]{8}$/.test(value.key))
        throw Error("Invalid personal item " + itemID);
      return value;
    };
    const rootOf = (i: Item): Item => (i.parent ? rootOf(item(i.parent)) : i);
    // A trashed top-level item belongs in Archive. A trashed child of a
    // retained item and all its descendants stay only in the backup.
    const deletedChild = (i: Item): boolean =>
      !!i.parent && (!!i.deleted || deletedChild(item(i.parent)));
    const id = (i: Item) => "z-" + i.key;
    const row = (i: Item) => ({
      ...newRow(id(i), timestamp(i.dateAdded), timestamp(i.dateModified)),
      origin: { app: "Zotero" as const, key: i.key },
    });
    const fields = grouped(
      rows<{ itemID: number; fieldName: string; value: string }>(
        "select itemID,fieldName,value from itemData join fields using(fieldID) join itemDataValues using(valueID)",
      ),
    );
    const authors = grouped(
      rows<Creator>(
        "select itemID, firstName,lastName,creatorType from itemCreators join creators using(creatorID) join creatorTypes using(creatorTypeID) order by orderIndex",
      ),
    );
    const tags = grouped(
      rows<{ itemID: number; name: string }>(
        "select itemID,name from itemTags join tags using(tagID)",
      ),
    );
    const getTags = (i: Item) => tags.get(i.itemID)?.map((t) => t.name) ?? [];
    const collectionIds = new Map<number, string>();
    for (const c of rows<Collection>(
      "select * from collections where libraryID=" + library + " order by collectionID",
    )) {
      const key = "zc-" + c.key;
      collectionIds.set(c.collectionID, key);
      const at = timestamp(c.clientDateModified);
      data.folders.push({
        ...newRow(key, at),
        name: c.collectionName,
        origin: { app: "Zotero", key: c.key },
      });
    }
    for (const c of rows<Collection>("select * from collections where libraryID=" + library)) {
      const folder = data.folders.find((f) => f.id === collectionIds.get(c.collectionID));
      if (folder && c.parentCollectionID) folder.parentId = collectionIds.get(c.parentCollectionID);
    }
    const joins = new Set<string>();
    for (const c of rows<{ collectionID: number; itemID: number }>(
      "select collectionID,itemID from collectionItems order by orderIndex",
    )) {
      const group = collectionIds.get(c.collectionID);
      if (!group) continue;
      const i = rootOf(item(c.itemID));
      const link = membership(id(i), group);
      if (!joins.has(link.id))
        data.links.push({ ...link, createdAt: row(i).createdAt, updatedAt: row(i).updatedAt });
      joins.add(link.id);
    }
    const annotations = new Map(
      rows<Annotation>("select * from itemAnnotations").map((m) => [m.itemID, m]),
    );
    for (const i of all) {
      const parent = rootOf(i);
      const paperId = id(parent);
      const base = row(i);
      if (i.typeName === "annotation") {
        const a = annotations.get(i.itemID)!;
        const p = JSON.parse(a.position) as {
          pageIndex?: number;
          rects?: Box[];
          nextPageRects?: Box[];
        };
        const anchors =
          typeof p.pageIndex === "number" && p.rects
            ? [{ page: p.pageIndex + 1, rects: p.rects }]
            : [];
        if (typeof p.pageIndex === "number" && p.nextPageRects)
          anchors.push({ page: p.pageIndex + 2, rects: p.nextPageRects });
        const kind = kinds[a.type];
        if (!kind) throw Error("Unsupported annotation type " + a.type);
        data.marks.push({
          ...base,
          paperId,
          editionId: id(item(a.parentItemID)),
          kind,
          origin: { ...base.origin, author: a.authorName || undefined, external: !!a.isExternal },
          color: a.color || "#ffdb61",
          quote: a.text || "",
          comment: a.comment || "",
          tags: getTags(i),
          pageLabel: a.pageLabel ?? undefined,
          anchors,
          originalPosition: a.position,
          isDeleted: deletedChild(i),
        });
        continue;
      }
      const values: Values = Object.fromEntries(
        (fields.get(i.itemID) ?? []).map((f) => [f.fieldName, f.value]),
      );
      const creators = authors.get(i.itemID) ?? [];
      const people = creators.some((c) => c.creatorType === "author")
        ? creators.filter((c) => c.creatorType === "author")
        : creators;
      const title =
        values.title?.trim() ||
        i.title?.trim() ||
        basename((i.path ?? "").replace(/^storage:/, "")) ||
        values.url ||
        i.typeName + " " + i.key;
      let metadata: FileRef | undefined;
      if (!i.parent || i.typeName === "attachment") {
        metadata = await json(
          files,
          { item: { ...i, note: undefined }, fields: values, creators, tags: getTags(i) },
          i.key + ".json",
        );
      }
      if (!i.parent) {
        const year = values.date?.match(/\b(1\d{3}|2\d{3})\b/)?.[1];
        data.papers.push({
          ...base,
          title,
          authors: people
            .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" "))
            .filter(Boolean),
          year,
          url: values.url,
          doi: values.DOI,
          abstract: values.abstractNote,
          shortTitle: values.shortTitle || undefined,
          venue: values.publicationTitle || values.conferenceName || values.publisher,
          tags: getTags(i),
          metadata,
          archived: !!i.deleted,
        });
      }
      if (i.typeName === "attachment") {
        const dir = "storage/" + i.key + "/";
        const name = i.path?.startsWith("storage:") ? i.path.slice(8) : undefined;
        const binary =
          name && basename(name) === name
            ? await source(files, root, dir + name, i.contentType || undefined)
            : undefined;
        const pdfType = i.contentType === "application/pdf";
        let pdf = pdfType ? binary : undefined;
        const htmlType = i.contentType === "text/html";
        let html = htmlType ? binary : undefined;
        const replacement = replace.get(i.key);
        let recovered: string | undefined;
        if (replacement) {
          const isPDF = /\.pdf$/i.test(replacement.file);
          if (binary || !(isPDF ? pdfType : htmlType))
            throw Error("Replacement would override an available or different file type: " + i.key);
          const copy = await source(
            files,
            replacement.root,
            replacement.file,
            isPDF ? "application/pdf" : "text/html",
          );
          if (!copy) throw Error("Missing replacement for " + i.key);
          const signature = await files.get(copy.id)!.slice(0, 1024).text();
          if (
            isPDF
              ? !signature.includes("%PDF-")
              : !/<(?:!doctype html|html|article|main)\b/i.test(signature)
          )
            throw Error("Invalid replacement for " + i.key);
          if (isPDF) pdf = copy;
          else html = copy;
          recovered = basename(replacement.file);
          replace.delete(i.key);
        }
        const text = await source(files, root, dir + ".zotero-ft-cache", "text/plain");
        let reader: Edition["reader"];
        const statePath = await inside(root, dir + ".zotero-reader-state");
        if (statePath) {
          const file = await source(files, root, dir + ".zotero-reader-state", "application/json");
          const state = JSON.parse(await Bun.file(statePath).text()) as {
            pageIndex?: number;
            top?: number;
            scrollYPercent?: number;
          };
          if (!file) throw Error("Reading state moved during preparation.");
          reader = {
            file,
            savedAt: Math.floor((await stat(statePath)).mtimeMs),
            page: Math.max(1, (state.pageIndex ?? 0) + 1),
            top: pdfType ? state.top : undefined,
            articleOffset: Math.max(0, Math.min(1, (state.scrollYPercent ?? 0) / 100)),
            mode: pdfType ? "pdf" : "article",
          };
        }
        // Inventory unexpected siblings. Do not silently include unrelated
        // private files from a storage directory in a portable library.
        if (binary || text || reader) {
          const entries = await readdir(resolve(root, dir));
          for (const item of entries)
            if (
              ![
                name,
                ".zotero-reader-state",
                ".zotero-ft-cache",
                ".zotero-ft-info",
                ".DS_Store",
              ].includes(item)
            )
              console.warn("Unlinked storage file: " + dir + item);
        }
        data.editions.push({
          ...base,
          isDeleted: deletedChild(i) || undefined,
          paperId,
          title,
          pdf,
          reader,
          recovered,
          recovery: replacement?.evidence,
          missingName: recovered ? name || title : undefined,
          text,
          html,
          metadata,
          attachment: !pdfType && !html ? binary : undefined,
          missingKind:
            !binary && !pdf && !html && (name || pdfType)
              ? pdfType
                ? "pdf"
                : i.contentType === "text/html"
                  ? "html"
                  : "other"
              : undefined,
          missing: !binary && !pdf && !html && (name || pdfType) ? name || title : undefined,
          projection: html
            ? recovered
              ? "Recovered web page"
              : "Zotero snapshot"
            : text
              ? "Zotero text"
              : undefined,
        });
      }
      if (i.note != null || i.typeName === "note") {
        const raw = i.note ?? "";
        const original = await stage(
          files,
          new Blob([raw], { type: "text/html" }),
          i.key + "-note.html",
        );
        const body = plain(raw);
        const fullText =
          body.length > 12000
            ? await stage(files, new Blob([body], { type: "text/plain" }), i.key + "-note.txt")
            : undefined;
        data.notes.push({
          ...base,
          paperId,
          body: body.slice(0, 12000),
          tags: getTags(i),
          fullText,
          original,
          isDeleted: deletedChild(i),
        });
      }
    }
    const newest = new Map(data.positions.map((pos) => [pos.id, pos]));
    for (const edition of data.editions) {
      const pos = importedPosition(edition);
      if (pos && pos.updatedAt > (newest.get(pos.id)?.updatedAt ?? -Infinity))
        newest.set(pos.id, pos);
    }
    data.positions = [...newest.values()];
    if (replace.size) throw Error("Unused replacement keys: " + [...replace.keys()].join(", "));
  } finally {
    db.close();
  }
}
