// Keep this module behind each reader's lazy boundary. Both PDF.js workers
// need the same compatibility level as the main thread and its text layer.
import "./pdfPromise";
import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "./pdf.worker.min.ts?worker&url";
import renderer from "./pdf.renderer.min.ts?worker&url";

GlobalWorkerOptions.workerSrc = worker;
GlobalWorkerOptions.rendererSrc = renderer;

export {
  getDocument,
  PDFWorker,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PageViewport,
} from "pdfjs-dist/legacy/build/pdf.mjs";
