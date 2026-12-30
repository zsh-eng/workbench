import { getDocument, PDFWorker } from "@workbench/pdf-runtime";

// Opening another paper or reading the next import can reuse the parser
// after the previous document has fully closed. Concurrent documents still
// get their own workers. Keep at most one idle thread and no open document.
let spare: PDFWorker | undefined;
let expiry: number | undefined;

function park(parser: PDFWorker) {
  spare = parser;
  expiry = window.setTimeout(() => {
    spare = undefined;
    parser.destroy();
  }, 8000);
}

// A mouse press gives us time to compile the parser before the click.
// No document bytes are needed until the navigation actually happens.
export function prepareParser() {
  if (spare) return;
  const parser = new PDFWorker();
  park(parser);
  void parser.promise.catch(() => {
    if (spare !== parser) return;
    clearTimeout(expiry);
    spare = undefined;
    parser.destroy();
  });
}

export function openPDF(data: Uint8Array, mode: "render" | "text" = "render") {
  const base = location.origin + "/pdfjs/";
  const parser = spare ?? new PDFWorker();
  clearTimeout(expiry);
  spare = undefined;
  const task = getDocument({
    data,
    worker: parser,
    disableWorkerRendering: mode === "text",
    // The viewer composites the canvas at display density. Let the
    // browser retain GPU-backed pixels instead of optimizing for readback.
    enableHWA: true,
    cMapUrl: base + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: base + "standard_fonts/",
    wasmUrl: base + "wasm/",
    iccUrl: base + "iccs/",
  });
  let opened = false;
  return {
    promise: task.promise.then((doc) => {
      opened = true;
      return doc;
    }),
    async destroy() {
      if (task.destroyed) return;
      try {
        await task.destroy();
        if (opened && !spare) park(parser);
      } finally {
        if (spare !== parser) parser.destroy();
      }
    },
  };
}
