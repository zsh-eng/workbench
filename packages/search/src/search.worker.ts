import { SearchIndex } from "./index";
import type { Request, Reply } from "./client";

let index: SearchIndex | undefined;
function reply(message: Reply) {
  self.postMessage(message);
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === "open") {
      index = new SearchIndex(data.documents);
      reply({ type: "ready" });
    } else if (index && data.type === "upsert") {
      index.upsert(data.document);
      reply({ type: "indexed", id: data.id });
    } else if (index && data.type === "remove") {
      index.remove(data.documentId);
    } else if (index && data.type === "preview") {
      reply({ type: "context", id: data.id, context: index.preview(data.request) });
    } else if (index && data.type === "search") {
      reply({ type: "results", id: data.id, results: index.search(data.query, data.options) });
    } else reply({ type: "error" });
  } catch {
    // Neither rejected queries nor document content leave the worker on failure.
    reply({ type: "error" });
  }
};
