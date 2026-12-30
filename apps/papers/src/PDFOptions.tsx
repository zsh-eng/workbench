import { Download, AppWindow, FolderOpen } from "lucide-react";
import { usePapers, primary } from "./context";
import { download } from "./ui";
import type { FileRef, Paper } from "./model";

// Only builds explicitly made for the localhost Mac launcher have a native
// bridge. Hosted and installed web apps always retain the browser download.
const native = import.meta.env.VITE_PAPERS_LOCAL === "mac" && location.hostname === "localhost";

export function LibraryPDF({ paper }: { paper: Paper }) {
  const { data } = usePapers();
  const choices = data.editions.filter((e) => e.paperId === paper.id);
  const current = data.positions.find((p) => p.id === paper.id)?.editionId;
  const file = choices.find((e) => e.id === current)?.pdf ?? primary(choices)?.pdf;
  return file ? (
    <>
      <PDFOptions paper={paper} file={file} />
      <hr />
    </>
  ) : null;
}

export function PDFOptions({ paper, file }: { paper: Paper; file: FileRef }) {
  const { library, run, data } = usePapers();
  const unavailable = !data.available.has(file.id);
  async function open(action: "preview" | "reveal") {
    const body = await library.file(file);
    const response = await fetch("/api/local/pdf", {
      method: "POST",
      mode: "same-origin",
      redirect: "error",
      credentials: "omit",
      headers: {
        "Content-Type": "application/pdf",
        "X-Papers-Action": action,
        "X-Papers-Title": encodeURIComponent(Array.from(paper.title).slice(0, 80).join("")),
      },
      body,
    }).catch(() => undefined);
    if (response?.status !== 204)
      throw Error("Couldn’t open a local copy. Start Open Papers.command, or choose Save PDF.");
  }
  return (
    <>
      {native && (
        <>
          <button disabled={unavailable} onClick={() => void run(open("preview"))}>
            <AppWindow />
            Open in Preview
          </button>
          <button disabled={unavailable} onClick={() => void run(open("reveal"))}>
            <FolderOpen />
            Show in Finder
          </button>
        </>
      )}
      <button
        disabled={unavailable}
        onClick={() =>
          void run(
            library
              .file(file)
              .then((blob) =>
                download(blob, /\.pdf$/i.test(file.name) ? file.name : paper.title + ".pdf"),
              ),
          )
        }
      >
        <Download />
        Save PDF
      </button>
    </>
  );
}
