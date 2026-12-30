import { empty, membership, newRow } from "./model";
import { reference, stage, type Materials } from "./files";
import { unpack } from "./archive";
import type { Library } from "./library";
export async function single(file: File, folderId?: string) {
  const data = empty();
  const files: Materials = new Map();
  const isPdf = file.name.toLowerCase().endsWith(".pdf");
  const title =
    file.name
      .replace(/\.(pdf|md|markdown|txt|html?)$/i, "")
      .replace(/[_]+/g, " ")
      .trim() || "Untitled";
  let authors: string[] = [];
  let metadataTitle = title;
  let pageCount: number | undefined;
  let embeddedText = false;
  if (!isPdf && !/\.(md|markdown|txt|html?)$/i.test(file.name))
    throw Error("Choose a PDF, Markdown, web page, text or Papers file.");
  const ref = await stage(files, file, file.name);
  const id = ref.id;
  if (isPdf) {
    if (!(await file.slice(0, 1024).text()).includes("%PDF-"))
      throw Error("That file does not look like a PDF.");
    const { openPDF } = await import("./reader/pdf");
    const task = openPDF(new Uint8Array(await file.arrayBuffer()), "text");
    try {
      const pdf = await task.promise;
      pageCount = pdf.numPages;
      for (let i = 1; !embeddedText && i <= Math.min(2, pageCount); i++) {
        const page = await pdf.getPage(i);
        try {
          const { items } = await page.getTextContent();
          embeddedText =
            items
              .map((t) => ("str" in t ? t.str : ""))
              .join("")
              .trim().length >= 40;
        } catch {
          /* Image-only and malformed text layers still have a readable PDF. */
        }
        page.cleanup();
      }
      const meta = await pdf.getMetadata();
      const { Title, Author } = meta.info as { Title?: string; Author?: string };
      if (
        Title?.trim() &&
        Title.length < 500 &&
        !/^(Untitled|Microsoft Word|arXiv:|untitled)/i.test(Title)
      )
        metadataTitle = Title.trim();
      if (Author && Author.length < 1000)
        authors = Author.split(/;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
    } catch (error) {
      if (error instanceof Error && error.name === "PasswordException")
        throw Error("Unlock the PDF before importing it.");
      throw Error("Could not open " + file.name + ". Check the PDF and try again.");
    } finally {
      await task.destroy();
    }
  } else if (/\.md|\.markdown/i.test(file.name)) {
    metadataTitle = (await file.slice(0, 4096).text()).match(/^#\s+(.+)$/m)?.[1].trim() || title;
  }
  const row = newRow(id);
  data.papers.push({ ...row, title: metadataTitle, authors, tags: [] });
  const formats = isPdf
    ? { pdf: ref, pageCount, embeddedText }
    : /\.html?$/i.test(file.name)
      ? { html: ref, projection: "HTML" }
      : /\.txt$/i.test(file.name)
        ? { text: ref, projection: "Plain text" }
        : { markdown: ref, projection: "Markdown" };
  data.editions.push({ ...row, title: metadataTitle, paperId: id, ...formats });
  if (folderId) data.links.push(membership(id, folderId));
  return { data, files };
}
export async function importFiles(
  library: Library,
  chosen: File[],
  progress: (status: string) => void,
  folderId?: string,
) {
  let added = 0;
  let attached = 0;
  const errors: string[] = [];
  // Process source PDFs and archives before their transcriptions, even when
  // the file picker sorted the Markdown first.
  const markdown = /\.(md|markdown)$/i;
  const ordered = chosen.toSorted(
    (a, b) => Number(markdown.test(a.name)) - Number(markdown.test(b.name)),
  );
  for (const [i, file] of ordered.entries()) {
    const prefix = chosen.length > 1 ? i + 1 + " of " + chosen.length + " · " : "";
    progress(prefix + "Opening " + file.name);
    try {
      if (
        markdown.test(file.name) &&
        (await file.slice(0, 32).text()).startsWith("<!-- papers-v1 ")
      ) {
        library.requireRestored();
        const ref = await reference(file, file.name);
        if (await library.attach(undefined, ref, file)) attached++;
        continue;
      }
      const { data, files } = file.name.toLowerCase().endsWith(".papers")
        ? await unpack(file)
        : await single(file, folderId);
      const count = await library.ingest(data, files, (n, total) => {
        if (n % 10 === 0 || n === total)
          progress(
            prefix + (n === total ? "Saving library…" : "Checking files · " + n + " of " + total),
          );
      });
      if (count) added += count;
    } catch (e) {
      errors.push(file.name + " · " + (e instanceof Error ? e.message : "Import failed."));
    }
  }
  if (errors.length) throw Error(errors.join("\n"));
  if (attached && !added)
    return attached === 1 ? "Article attached" : attached + " articles attached";
  return added ? "Saved to your library" : "Already in your library";
}
