import { renderDocument } from "@workbench/markdown-reader/document";
import { clean } from "../reader/content";
import type { Library } from "../library";
import type { Note } from "../model";
import { attachmentPictures } from "./attachments";

export { linksTo, longNoteLength } from "@workbench/markdown-reader/document";

export function noteContent(source: string, images = new Map<string, string>(), html = false) {
  return renderDocument(source, html ? "html" : "note", (value) =>
    clean(value, images, false, true),
  );
}

// Preserve original HTML for faithful reading. Converting a note to
// editable Markdown never rewrites the original or fetches images.
export async function editable(library: Library, note: Note, raw: string) {
  if (note.markdown || note.origin?.app !== "Zotero" || !note.original) return raw;
  const html = await (await library.file(note.original)).text();
  if (!originalMatches(html, raw)) return raw;
  const pictures = attachmentPictures(library.snapshot().editions, note.paperId);
  const ids = new Map([...pictures.keys()].map((key) => [key, "papers-image:" + key]));
  const fragment = noteContent(html, ids, true);
  const { default: Turndown } = await import("turndown");
  const converter = new Turndown({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
  });
  converter.keep(["u", "sub", "sup"]);
  converter.addRule("deleted", { filter: "del", replacement: (s) => "~~" + s + "~~" });
  return converter.turndown(fragment).trim() || raw;
}

// Match the plain projection used by the importer. Older local edits may
// still have an original HTML file. Never render that over the newer text.
export function originalMatches(html: string, plain: string) {
  const inert = document.createElement("template");
  inert.innerHTML = html;
  const root = inert.content;
  for (const el of root.querySelectorAll("script,style,noscript")) el.remove();
  for (const el of root.querySelectorAll("p,li,br,div,tr,h1,h2,h3,h4,blockquote")) el.after("\n");
  return (
    (root.textContent ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim() === plain
  );
}
