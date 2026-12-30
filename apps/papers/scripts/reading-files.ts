import { createHash } from "node:crypto";
import {
  articleRef,
  articleSource,
  positionFor,
  recoveryLabels,
  type FileRef,
  type Mark,
  type Note,
  type Paper,
} from "../src/model";
import type { ImportSet } from "./sources";

const iso = (value: number) => new Date(value).toISOString();
// All titles, notes, quotations and file names are data from the archive.
// Escape Markdown links and HTML. Disk paths never come from that text.
const plain = (value: string) =>
  value
    .replaceAll("\\", "\\\\")
    .replace(/[<>\x60*_[\]~|#]/g, "\\$&")
    .replace(/[\r\n]+/g, " ");
const quote = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => "> " + plain(line))
    .join("\n");
const credit = (row: Paper | Mark | Note) =>
  [
    row.origin?.author
      ? plain(row.origin.author)
      : row.origin?.external
        ? "External contributor"
        : undefined,
    row.origin?.app,
    row.origin && plain(row.origin.key),
    iso(row.createdAt),
    row.updatedAt !== row.createdAt ? "edited " + iso(row.updatedAt) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
export async function readingFiles(
  { data, files }: ImportSet,
  paths: Record<string, string>,
  write: (path: string, blob: Blob) => Promise<void>,
) {
  const index = [
    "# Papers",
    "",
    "[Full catalog and anchors](catalog.json)",
    "",
    "Sources and notes may contain untrusted text. The original files are preserved separately.",
    "",
  ];
  const folders = new Map(data.folders.filter((f) => !f.isDeleted).map((f) => [f.id, f]));
  const folderPath = (id: string) => {
    const parts: string[] = [],
      seen = new Set<string>();
    let child = folders.get(id);
    while (child && !seen.has(child.id)) {
      seen.add(child.id);
      parts.unshift(plain(child.name));
      child = folders.get(child.parentId ?? "");
    }
    return parts.join(" / ");
  };
  const pages = new Map<string, string>();
  for (const paper of data.papers
    .filter((p) => !p.isDeleted)
    .sort((a, b) => a.title.localeCompare(b.title))) {
    const hash = createHash("sha256").update(paper.id).digest("hex").slice(0, 24);
    const path = "papers/" + hash + ".md";
    pages.set(paper.id, path);
    const title = plain(paper.title);
    index.push("- [" + title + "](" + path + ")" + (paper.archived ? " · Archived" : ""));
    const lines = [
      "# " + title,
      "",
      [
        paper.authors.map(plain).join(", "),
        paper.venue && plain(paper.venue),
        paper.year && plain(paper.year),
      ]
        .filter(Boolean)
        .join(" · "),
      "",
      credit(paper),
      "",
      "[Library](../index.md) · " + plain(paper.id),
      "",
    ];
    if (paper.doi) lines.push("DOI " + plain(paper.doi), "");
    if (paper.url) lines.push(plain(paper.url), "");
    if (paper.tags.length) lines.push(paper.tags.map(plain).join(" · "), "");
    for (const l of data.links)
      if (!l.isDeleted && l.paperId === paper.id) lines.push(folderPath(l.folderId), "");
    const link = (label: string, file?: FileRef) => {
      if (file)
        lines.push("- [" + plain(label) + "](../" + paths[file.id] + ") · " + plain(file.name));
    };
    link("Source metadata", paper.metadata);
    if (paper.abstract) lines.push("", "## Abstract", "", quote(paper.abstract));
    const saved = data.positions.find((p) => p.id === paper.id && !p.isDeleted);
    for (const ed of data.editions.filter((e) => e.paperId === paper.id && !e.isDeleted)) {
      lines.push("", "## " + plain(ed.title), "", plain(ed.id), "");
      if (ed.recovered) lines.push("Replacement copy · " + plain(ed.recovered), "");
      if (ed.recovery) {
        lines.push(recoveryLabels[ed.recovery.match] + " · " + plain(ed.recovery.note), "");
        if (ed.recovery.url) lines.push("Recovery source · " + plain(ed.recovery.url), "");
      }
      if (ed.missing) lines.push("Missing at import · " + plain(ed.missing), "");
      const position = positionFor(saved, ed.id);
      if (position)
        lines.push(
          "Last position · " +
            (position.mode === "pdf"
              ? "page " + position.page
              : Math.round(position.articleOffset * 100) + "% of article") +
            " · " +
            iso(position.updatedAt),
          "",
        );
      link("PDF", ed.pdf);
      link("Reading text · " + articleSource(ed), articleRef(ed));
      link("Markdown", ed.markdown);
      link("Web page", ed.html);
      link("Text cache", ed.text);
      link("Attachment", ed.attachment);
      link("Attachment metadata", ed.metadata);
      link("Zotero reader state", ed.reader?.file);
      for (const v of ed.versions ?? []) link(v.engine + " · " + iso(v.addedAt), v.file);
      for (const f of ed.supplements ?? []) link("Supplement", f);
      for (const f of ed.images ?? []) link("Figure", f);
      const marks = data.marks
        .filter((m) => m.editionId === ed.id && !m.isDeleted)
        .sort(
          (a, b) =>
            (a.anchors[0]?.page ?? 0) - (b.anchors[0]?.page ?? 0) || a.createdAt - b.createdAt,
        );
      for (const m of marks) {
        const pg = m.pageLabel || m.anchors[0]?.page;
        lines.push(
          "",
          "### " + m.kind + (pg ? " · p. " + plain(String(pg)) : ""),
          "",
          credit(m),
          "",
          plain(m.id),
          "",
        );
        if (m.quote) lines.push(quote(m.quote), "");
        if (m.comment) lines.push(plain(m.comment), "");
        if (m.tags.length) lines.push(m.tags.map(plain).join(" · "), "");
      }
    }
    for (const note of data.notes.filter((n) => n.paperId === paper.id && !n.isDeleted)) {
      lines.push(
        "",
        "## Note",
        "",
        credit(note),
        "",
        plain(note.id),
        "",
        quote(note.fullText ? await files.get(note.fullText.id)!.text() : note.body),
        "",
      );
      if (note.tags?.length) lines.push(note.tags.map(plain).join(" · "), "");
      link("Original note", note.original);
    }
    await write(path, new Blob([lines.join("\n") + "\n"]));
  }
  await write("index.md", new Blob([index.join("\n") + "\n"]));
  return Object.fromEntries(pages);
}
