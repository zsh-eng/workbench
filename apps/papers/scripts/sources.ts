import { realpath, stat, readdir } from "node:fs/promises";
import { resolve, sep, basename, extname } from "node:path";
import { createHash } from "node:crypto";
import { empty, membership, newRow, type Box, type Catalog, type FileRef } from "../src/model";
import { stage, type Materials } from "../src/files";

export interface ImportSet {
  data: Catalog;
  files: Materials;
}
export const blank = (): ImportSet => ({ data: empty(), files: new Map() });
export function idFor(text: string) {
  return "p-" + createHash("sha256").update(text).digest("hex").slice(0, 24);
}
export async function inside(root: string, relative: string) {
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep)) throw Error("File path outside source folder.");
  try {
    const real = await realpath(path);
    if (!real.startsWith(root + sep)) throw Error("Link outside source folder.");
    return (await stat(real)).isFile() ? real : undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}
export async function source(
  files: Materials,
  root: string,
  relative: string,
  type?: string,
): Promise<FileRef | undefined> {
  const path = await inside(root, relative);
  if (path) return stage(files, Bun.file(path, { type }), basename(relative));
}
export async function json(files: Materials, value: unknown, name: string) {
  return stage(files, new Blob([JSON.stringify(value)], { type: "application/json" }), name);
}
export function timestamp(value: string) {
  const at = Date.parse(
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(" ", "T") + "Z" : value,
  );
  if (!Number.isFinite(at)) throw Error("Unrecognized timestamp: " + value);
  return at;
}
interface Entry {
  title?: string;
  shortTitle?: string;
  authors?: Array<string | { given?: string; family?: string; literal?: string }>;
  year?: number;
  extractedAt?: string;
  doi?: string;
  url?: string;
  abstract?: string;
  journal?: string;
  conference?: string;
  keywords?: string[];
  pageCount?: number;
}
interface OriginalMark {
  id: string;
  source: "pdf" | "html";
  color: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
  position: {
    startOffset: number;
    endOffset: number;
    selectedText?: string;
    textBefore?: string;
    textAfter?: string;
    page: number;
    rects: Box[];
  };
}
export async function importPapers(set: ImportSet, folder: string) {
  const root = await realpath(folder);
  const { files, data } = set;
  async function walk(path: string, parentId?: string) {
    const entries = (await readdir(resolve(root, path), { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const child = (file: string) => (path ? path + "/" + file : file);
    const origin = { app: "Papers" as const, key: path };
    const id = idFor(path);
    const info = await stat(resolve(root, path));
    const created = Math.floor(info.birthtimeMs || info.mtimeMs);
    const changed = Math.floor(info.mtimeMs);
    const meta = await source(files, root, child("meta.json"));
    if (meta) {
      const m: Entry = JSON.parse(await files.get(meta.id)!.text());
      const row = newRow(id, m.extractedAt ? timestamp(m.extractedAt) : created, changed);
      const title = m.title?.trim() || basename(path);
      data.papers.push({
        ...row,
        origin,
        title,
        shortTitle: m.shortTitle ?? undefined,
        authors: (m.authors ?? [])
          .map((a) =>
            typeof a === "string" ? a : a.literal || [a.given, a.family].filter(Boolean).join(" "),
          )
          .filter(Boolean),
        year: m.year?.toString(),
        doi: m.doi ?? undefined,
        url: m.url ?? undefined,
        abstract: m.abstract ?? undefined,
        venue: m.journal ?? m.conference ?? undefined,
        tags: m.keywords ?? [],
        metadata: meta,
      });
      if (parentId)
        data.links.push({
          ...membership(id, parentId),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
      const images: FileRef[] = [];
      if (entries.some((e) => e.isDirectory() && e.name === "figures")) {
        for (const name of (await readdir(resolve(root, path, "figures"))).sort()) {
          if (!/\.(jpe?g|webp|png|gif|avif)$/i.test(name)) continue;
          const image = await source(files, root, child("figures/" + name));
          if (image) images.push(image);
        }
      }
      // Retain adjacent source Markdown and older metadata separately.
      const supplements: FileRef[] = [];
      for (const entry of entries) {
        if (
          !entry.isFile() ||
          entry.name.startsWith(".") ||
          [
            "meta.json",
            "annotations.json",
            "content.md",
            "notes.md",
            "source.pdf",
            "content.html",
          ].includes(entry.name)
        )
          continue;
        if (!/\.(md|json|pdf|html?|txt)$/i.test(entry.name)) {
          console.warn("Skipped extra file: " + child(entry.name));
          continue;
        }
        const extra = await source(files, root, child(entry.name));
        if (extra) supplements.push(extra);
      }
      const pdf = await source(files, root, child("source.pdf"), "application/pdf");
      const markdown = await source(files, root, child("content.md"), "text/markdown");
      const html = await source(files, root, child("content.html"), "text/html");
      data.editions.push({
        ...row,
        origin,
        paperId: id,
        title,
        pdf,
        markdown,
        html,
        images,
        supplements: supplements.length ? supplements : undefined,
        pageCount: m.pageCount || undefined,
        projection: html || markdown ? "Papers" : undefined,
        missing: pdf ? undefined : "source.pdf",
        missingKind: pdf ? undefined : "pdf",
      });
      const annotations = await source(files, root, child("annotations.json"));
      if (annotations) {
        const saved = JSON.parse(await files.get(annotations.id)!.text()) as {
          version: number;
          annotations: OriginalMark[];
        };
        if (saved.version !== 1) throw Error("Unsupported annotation format for " + path);
        for (const a of saved.annotations) {
          const p = a.position;
          data.marks.push({
            ...newRow(idFor(path + "#" + a.id), timestamp(a.createdAt), timestamp(a.updatedAt)),
            origin: { app: "Papers", key: a.id },
            paperId: id,
            editionId: id,
            kind: a.color === "invisible" ? "note" : "highlight",
            color: a.color,
            quote: p.selectedText ?? "",
            comment: a.note ?? "",
            tags: [],
            original: annotations,
            article:
              a.source === "html"
                ? {
                    start: p.startOffset,
                    end: p.endOffset,
                    before: p.textBefore,
                    after: p.textAfter,
                  }
                : undefined,
            anchors: a.source === "pdf" ? [{ page: p.page, rects: p.rects }] : [],
          });
        }
      }
      const notes = await source(files, root, child("notes.md"), "text/markdown");
      if (notes) {
        const body = await files.get(notes.id)!.text();
        const times = await stat(resolve(root, path, "notes.md"));
        data.notes.push({
          ...newRow(id, Math.floor(times.birthtimeMs), Math.floor(times.mtimeMs)),
          paperId: id,
          origin,
          body: body.slice(0, 12000),
          original: notes,
          fullText: body.length > 12000 ? notes : undefined,
        });
      }
      return;
    }
    if (path)
      data.folders.push({
        ...newRow(id, created, changed),
        name: basename(path),
        parentId,
        origin,
      });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const rel = child(entry.name);
      if (entry.isDirectory()) {
        await walk(rel, path ? id : undefined);
        continue;
      }
      if (!entry.isFile() || !/^\.md$/i.test(extname(rel))) continue;
      const markdown = await source(files, root, rel, "text/markdown");
      const times = await stat(resolve(root, rel));
      const row = {
        ...newRow(idFor(rel), Math.floor(times.birthtimeMs), Math.floor(times.mtimeMs)),
        origin: { ...origin, key: rel },
        title: basename(rel, extname(rel)),
      };
      data.papers.push({ ...row, tags: [], authors: [] });
      data.editions.push({ ...row, paperId: row.id, markdown, projection: "Papers" });
      if (path)
        data.links.push({
          ...membership(row.id, id),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
    }
  }
  await walk("");
}

export function labelCovers(data: Catalog, labels: unknown) {
  if (!labels || typeof labels !== "object" || Array.isArray(labels))
    throw Error("Expected a map of paper IDs to cover titles.");
  const papers = new Map(data.papers.map((paper) => [paper.id, paper]));
  for (const [id, title] of Object.entries(labels)) {
    const paper = papers.get(id);
    if (!paper || typeof title !== "string" || !title.trim() || title.trim().length > 72)
      throw Error("Invalid cover title or unknown paper ID: " + id);
    paper.coverTitle = title.trim();
  }
}
