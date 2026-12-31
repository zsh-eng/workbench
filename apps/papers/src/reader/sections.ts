import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Library } from "../library";
import { version, type Edition, type Mark } from "../model";
import { pageSections, readProjection } from "../projection";

export type Stop = { title: string; depth: number; page: number; offset: number; detail?: string };
const key = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

// Prefer an embedded outline. A separately attached article is not proof of a
// destination. Only offer a jump when a heading matches a unique PDF line or
// a page marker ties a verified transcription to this exact PDF.
export async function articleSections(
  doc: PDFDocumentProxy,
  edition: Edition,
  library: Library,
  active: () => boolean,
) {
  const file = version(edition)?.file ?? edition.markdown;
  if (!file || !edition.pdf) return [];
  const raw = await (await library.file(file)).text();
  const meta = readProjection(raw);
  if (meta && (meta.source !== edition.pdf.id || meta.pages !== doc.numPages)) return [];
  const pages = meta ? pageSections(raw, meta) : [raw];
  const { documentTokens } = await import("@workbench/markdown-reader/document");
  const headings = pages.flatMap((page, i) =>
    documentTokens(page).flatMap((token) =>
      token.type === "heading" && token.text.trim()
        ? [
            {
              title: token.text.trim(),
              depth: token.depth - 1,
              page: meta ? i + 1 : 0,
              offset: 0,
            },
          ]
        : [],
    ),
  );
  if (!headings.length || meta) return headings;
  const wanted = new Set(headings.map((h) => key(h.title)));
  const positions = new Map<string, { page: number; offset: number } | null>();
  for (let n = 1; n <= doc.numPages; n++) {
    if (!active()) return [];
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    let buffer = "";
    let top = 0;
    for (const item of items) {
      if (!("str" in item)) continue;
      if (!buffer.trim())
        top = view.convertToViewportPoint(item.transform[4], item.transform[5])[1];
      buffer += item.str;
      if (!item.hasEOL && item !== items.at(-1)) continue;
      const line = key(buffer);
      if (line && wanted.has(line))
        positions.set(
          line,
          positions.has(line)
            ? null
            : { page: n, offset: Math.max(0, Math.min(0.98, top / view.height - 0.065)) },
        );
      buffer = "";
    }
  }
  return headings.flatMap((h) => {
    const found = positions.get(key(h.title));
    return found ? [{ ...h, ...found }] : [];
  });
}

export function markedPages(byPage: Map<number, Mark[]>, pages: number): Stop[] {
  return [...byPage]
    .sort(([a], [b]) => a - b)
    .flatMap(([page, marks]) => {
      if (page < 1 || page > pages || !marks.length) return [];
      const first = marks.find((m) => m.comment || m.quote);
      return [
        {
          title:
            "Page " +
            page +
            " · " +
            marks.length +
            (marks.length === 1 ? " annotation" : " annotations"),
          detail: first?.comment || first?.quote || "Area selection",
          page,
          offset: 0,
          depth: 0,
        },
      ];
    });
}
