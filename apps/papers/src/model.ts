import { z } from "zod/mini";
import type { SyncTableMap } from "@zsh-eng/local-sync";

const key = z.string().check(z.regex(/^[A-Za-z0-9_.:-]{1,400}$/));
const time = z.int().check(z.minimum(-8640000000000000), z.maximum(8640000000000000));
const optional = z.optional(z.string());
const base = { id: key, createdAt: time, updatedAt: time, isDeleted: z.optional(z.boolean()) };
const origin = z.optional(
  z.object({
    app: z.enum(["Zotero", "Papers", "Helium"]),
    key: z.string(),
    author: optional,
    external: z.optional(z.boolean()),
  }),
);
export const blobId = z.string().check(z.regex(/^xxh64:[0-9a-f]{16}$/));
const file = z.object({
  id: blobId,
  size: z.int().check(z.nonnegative()),
  type: z.string(),
  name: z.string(),
});
const rect = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const page = z.int().check(z.minimum(1), z.maximum(1000000));
const anchor = z.object({ page, rects: z.array(rect) });

const location = {
  editionId: key,
  page,
  offset: z.number(),
  articleOffset: z.number(),
  articlePage: z.optional(page),
  pdfTop: z.optional(z.number()),
  mode: z.enum(["pdf", "article"]),
  updatedAt: time,
};
// A recovery is a separate reading copy. Keep the evidence with the file
// so an offline reader or an exported note can explain edition differences.
export const recoveryEvidence = z.strictObject({
  match: z.enum(["variant", "partial", "metadata", "quotes", "text"]),
  note: z.string().check(z.minLength(1), z.maxLength(700)),
  url: z.optional(z.httpUrl().check(z.maxLength(2048))),
});
export const recoveryLabels = {
  variant: "Version differs",
  partial: "Partial comparison",
  metadata: "Metadata only",
  quotes: "Quotes matched",
  text: "Text compared",
} satisfies Record<z.infer<typeof recoveryEvidence>["match"], string>;

export const schemas = {
  papers: z.strictObject({
    ...base,
    origin,
    title: z.string().check(z.minLength(1)),
    shortTitle: optional,
    coverTitle: z.optional(z.string().check(z.maxLength(72))),
    authors: z.array(z.string()),
    year: optional,
    abstract: optional,
    doi: optional,
    url: optional,
    venue: optional,
    tags: z.array(z.string()),
    cover: z.optional(z.int().check(z.nonnegative())),
    archived: z.optional(z.boolean()),
    starred: z.optional(z.boolean()),
    metadata: z.optional(file),
  }),
  editions: z.strictObject({
    ...base,
    origin,
    paperId: key,
    metadata: z.optional(file),
    title: z.string(),
    pdf: z.optional(file),
    attachment: z.optional(file),
    pageCount: z.optional(page),
    embeddedText: z.optional(z.boolean()),
    markdown: z.optional(file),
    html: z.optional(file),
    text: z.optional(file),
    images: z.optional(z.array(file)),
    supplements: z.optional(z.array(file)),
    reader: z.optional(
      z.object({
        file,
        savedAt: time,
        page,
        top: z.optional(z.number()),
        articleOffset: z.number(),
        mode: z.enum(["pdf", "article"]),
      }),
    ),
    missing: optional,
    missingKind: z.optional(z.enum(["pdf", "html", "other"])),
    recovered: optional,
    recovery: z.optional(recoveryEvidence),
    missingName: optional,
    projection: optional,
    versions: z.optional(
      z.array(
        z.object({
          file,
          engine: z.enum(["Markdown", "Helium"]),
          suggestions: z.optional(z.boolean()),
          addedAt: time,
        }),
      ),
    ),
    selectedVersion: z.optional(blobId),
  }),
  folders: z.strictObject({
    ...base,
    origin,
    name: z.string().check(z.minLength(1)),
    parentId: z.optional(key),
  }),
  links: z.strictObject({ ...base, paperId: key, folderId: key }),
  marks: z.strictObject({
    ...base,
    paperId: key,
    editionId: key,
    origin,
    kind: z.enum(["highlight", "underline", "note", "area", "ink", "text"]),
    color: z.string(),
    quote: z.string(),
    comment: z.string(),
    tags: z.array(z.string()),
    pageLabel: optional,
    anchors: z.array(anchor),
    article: z.optional(
      z.object({ start: z.int(), end: z.int(), before: optional, after: optional }),
    ),
    original: z.optional(file),
    originalPosition: optional,
  }),
  notes: z.strictObject({
    ...base,
    paperId: key,
    origin,
    body: z.string(),
    tags: z.optional(z.array(z.string())),
    original: z.optional(file),
    fullText: z.optional(file),
    markdown: z.optional(z.boolean()),
  }),
  noteHeads: z.strictObject({
    ...base,
    noteId: key,
    revision: key,
    state: z.union([z.string().check(z.minLength(1), z.maxLength(54000)), file]),
    chunks: z.optional(z.array(file)),
    tail: z.optional(z.string().check(z.minLength(1), z.maxLength(54000))),
  }),
  positions: z.strictObject({
    ...base,
    ...location,
    others: z.optional(z.array(z.strictObject(location))),
  }),
};
export type FileRef = z.infer<typeof file>;
export type Box = z.infer<typeof rect>;
export type Anchor = z.infer<typeof anchor>;
export type Table = keyof typeof schemas;
export type Rows = { [K in Table]: z.infer<(typeof schemas)[K]> };
export type Paper = Rows["papers"];
export type Edition = Rows["editions"];
export type Mark = Rows["marks"];
export type Note = Rows["notes"];
export type NoteHead = Rows["noteHeads"];
export type Folder = Rows["folders"];
export type Position = Rows["positions"];
export type Catalog = { [K in Table]: Rows[K][] };
export const tables = Object.keys(schemas) as Table[];
export const syncTables: SyncTableMap = Object.fromEntries(
  tables.map((name) => [
    name,
    {
      schemaVersion: 1,
      decode: (value: string) => schemas[name].parse(JSON.parse(value)),
    },
  ]),
);
export function empty(): Catalog {
  return {
    papers: [],
    editions: [],
    folders: [],
    links: [],
    notes: [],
    noteHeads: [],
    marks: [],
    positions: [],
  };
}
export function newRow(
  id = crypto.randomUUID() as string,
  createdAt = Date.now(),
  updatedAt = createdAt,
) {
  return { id, createdAt, updatedAt };
}
export const membership = (paperId: string, folderId: string) => ({
  ...newRow(paperId + "." + folderId),
  paperId,
  folderId,
});
export function references(data: Catalog) {
  const refs = new Map<string, FileRef>();
  const add = (f?: FileRef) => {
    if (f) refs.set(f.id, f);
  };
  for (const p of data.papers) add(p.metadata);
  for (const e of data.editions) {
    add(e.pdf);
    add(e.attachment);
    add(e.metadata);
    add(e.markdown);
    add(e.html);
    add(e.text);
    e.images?.forEach(add);
    e.supplements?.forEach(add);
    add(e.reader?.file);
    e.versions?.forEach((v) => add(v.file));
  }
  for (const n of data.notes) {
    add(n.original);
    add(n.fullText);
  }
  for (const h of data.noteHeads) for (const file of noteFiles(h)) add(file);
  for (const m of data.marks) add(m.original);
  return refs;
}
export function noteFiles(head: NoteHead) {
  return typeof head.state === "string" ? [] : [head.state, ...(head.chunks ?? [])];
}
export const palette = ["#ffdb61", "#8bdcb0", "#8cc6ff", "#ff99b6", "#c7abff", "#ffb16a"];
export function ink(value: string) {
  const legacy: Record<string, string> = {
    yellow: palette[0],
    green: palette[1],
    blue: palette[2],
    magenta: palette[3],
    invisible: palette[4],
  };
  return /^#[0-9a-f]{6}$/i.test(value)
    ? value
    : Object.hasOwn(legacy, value)
      ? legacy[value]
      : palette[0];
}
export function displayTitle(p: Paper) {
  if (p.coverTitle?.trim()) return p.coverTitle.trim();
  if (p.shortTitle?.trim() && p.shortTitle.trim().length <= 72) return p.shortTitle.trim();
  const title =
    p.title
      .trim()
      .replace(/\.(pdf|html?|md|txt)$/i, "")
      .replace(/_+/g, " ")
      .trim() || p.title;
  if (title.length <= 72) return title;
  const first = title.split(/:\s+| [–—] /)[0];
  if (first.length >= 12 && first.length < 58) return first;
  const cut = title
    .slice(0, 60)
    .replace(/\s+\S*$/u, "")
    .replace(/[,:;.\s]+$/u, "")
    .replace(/(?:\s+(?:or|and|but|on|for|that|as|of|from|by|to|the|a|an|with|in))+$/i, "");
  return (cut || title.slice(0, 42)) + "…";
}
export function byline(p: Paper) {
  return [p.authors.length > 2 ? p.authors[0] + " et al." : p.authors.join(" & "), p.year]
    .filter(Boolean)
    .join(" · ");
}
export function labelFor(p: Paper) {
  return (
    byline(p) ||
    p.venue ||
    sourceName(p) ||
    (p.origin?.app ?? "Added") +
      " · " +
      new Date(p.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })
  );
}
export function sortFolders(folders: Folder[]) {
  const result: { item: Folder; depth: number }[] = [];
  const seen = new Set<string>();
  const children = new Map<string, Folder[]>();
  const ids = new Set(folders.map((f) => f.id));
  for (const f of [...folders].sort((a, b) => a.name.localeCompare(b.name))) {
    const parent = f.parentId && ids.has(f.parentId) ? f.parentId : "";
    const group = children.get(parent) ?? [];
    group.push(f);
    children.set(parent, group);
  }
  function visit(f: Folder, depth: number) {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    result.push({ item: f, depth });
    for (const sub of children.get(f.id) ?? []) visit(sub, depth + 1);
  }
  for (const f of children.get("") ?? []) visit(f, 0);
  for (const f of folders) visit(f, 0);
  return result;
}
export function descendants(folders: Folder[], root: string) {
  const ids = new Set([root]);
  for (const id of ids) for (const f of folders) if (f.parentId === id) ids.add(f.id);
  return ids;
}
// Reuse the calendar and locale data across every item in a search.
const entryDate = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});
export const dateLabel = (at: number) => entryDate.format(at);
export const sizeLabel = (bytes: number) =>
  bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(2) + " GB"
    : bytes >= 1024 ** 2
      ? (bytes / 1024 ** 2).toFixed(1) + " MB"
      : Math.ceil(bytes / 1024) + " KB";
export function version(e: Edition) {
  return e.versions?.find((v) => v.file.id === e.selectedVersion);
}
export function articleRef(e: Edition) {
  return (
    version(e)?.file ??
    (e.projection === "Markdown" ? e.markdown : undefined) ??
    e.html ??
    e.markdown ??
    (e.text?.size ? e.text : undefined)
  );
}
export function articleSource(e: Edition) {
  if (e.pdf && !articleRef(e)) return "PDF text";
  return version(e)?.engine ?? e.projection ?? "Article";
}

export function sourceName(p: Paper) {
  if (!p.url) return;
  try {
    return new URL(p.url).hostname.replace(/^www\./, "");
  } catch {
    return;
  }
}

export const missingKind = (e: Edition) =>
  e.missingKind ?? (/\.pdf$/i.test(e.missing ?? "") ? "pdf" : "html");

export function importedPosition(e: Edition): Position | undefined {
  const r = e.reader;
  if (!r || e.isDeleted) return;
  return {
    ...newRow(e.paperId, r.savedAt),
    editionId: e.id,
    page: r.page,
    pdfTop: r.top,
    offset: 0,
    articleOffset: r.articleOffset,
    mode: r.mode,
  };
}

export function positionFor(saved: Position | undefined, editionId: string) {
  return saved?.editionId === editionId
    ? saved
    : saved?.others?.find((p) => p.editionId === editionId);
}

// Keep the active location on the paper for the shelf. Merge other
// attachment locations individually so a stale tab can never roll them back.
const bookmark = z.object(location);
export function mergeBookmarks(active: Position, saved?: Position): Position {
  const byEdition = new Map<string, z.infer<typeof bookmark>>();
  for (const p of [...(active.others ?? []), ...(saved?.others ?? []), saved]) {
    if (!p || p.editionId === active.editionId) continue;
    const previous = byEdition.get(p.editionId);
    if (!previous || previous.updatedAt <= p.updatedAt)
      byEdition.set(p.editionId, bookmark.parse(p));
  }
  return {
    ...active,
    createdAt: saved?.createdAt ?? active.createdAt,
    others: byEdition.size ? [...byEdition.values()] : undefined,
  };
}

export function resumePosition(paperId: string, edition?: Edition, saved?: Position): Position {
  const editionId = edition?.id ?? paperId;
  const prev = positionFor(saved, editionId) ?? (edition && importedPosition(edition));
  return mergeBookmarks(
    {
      ...newRow(paperId),
      editionId,
      page: 1,
      offset: 0,
      articleOffset: 0,
      mode: edition?.pdf ? "pdf" : "article",
      ...prev,
    },
    saved,
  );
}
