import "./pdfPromise";
// PDF.js can import the parser on the main thread if Worker creation fails.
export { WorkerMessageHandler } from "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
