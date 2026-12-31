import { VaultIndex } from "./index";
import { parseNote } from "./links";
import type { NoteLink, SearchEntry, SearchOptions } from "./types";

// The sidebar can stay open while Quick open or link completion is searching.
export type SearchChannel = "interactive" | "sidebar";
export type Operation =
  | { type: "write"; reset: boolean; entries: SearchEntry[]; removed: readonly string[] }
  | { type: "search"; query: string; options: SearchOptions; channel?: SearchChannel }
  | { type: "metadata" | "outgoing" | "backlinks"; id: string }
  | { type: "draftHeadings"; text: string }
  | { type: "resolve"; id: string; destination: string; syntax: NoteLink["syntax"] }
  | { type: "cancel"; channel?: SearchChannel };

interface Stamp {
  request: number;
  revision: number;
}
export type Request = Operation & Stamp;
export interface Response extends Stamp {
  value?: unknown;
  error?: string;
}

function yieldToMessages() {
  return new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

/** Writes and graph reads stay ordered. A later keystroke can supersede a
 * search even during initial indexing or a broad search for a single letter. */
export function createIndexHandler(
  post: (message: Response) => void,
  pause = yieldToMessages,
  now = () => performance.now(),
) {
  const index = new VaultIndex();
  const latest = { interactive: 0, sidebar: 0 };
  let revision = 0;
  let tail = Promise.resolve();
  let start = now();

  async function run(op: Request) {
    if (op.type === "write") {
      if (op.reset) index.replace([]);
      for (const id of op.removed) index.remove(id);
      for (let i = 0; i < op.entries.length; i += 8) {
        index.update(op.entries.slice(i, i + 8));
        if (now() - start >= 6) {
          await pause();
          start = now();
        }
      }
      revision = op.revision;
      return;
    }
    if (revision !== op.revision) throw Error("Search index needs a refresh.");
    switch (op.type) {
      case "metadata":
        return index.metadata(op.id);
      case "draftHeadings":
        // A draft can change Markdown structure without touching the heading's
        // characters. Inspect it without publishing the draft to vault search.
        return parseNote("", op.text).metadata.headings;
      case "outgoing":
        return index.outgoing(op.id);
      case "backlinks":
        return index.backlinks(op.id);
      case "resolve":
        return index.resolve(op.id, op.destination, op.syntax);
      case "search": {
        const iterator = index.steps(op.query, op.options);
        while (op.request === latest[op.channel ?? "interactive"]) {
          const result = iterator.next();
          if (result.done) return result.value;
          if (now() - start >= 6) {
            await pause();
            start = now();
          }
        }
        return [];
      }
    }
  }

  return (op: Request) => {
    if (op.type === "search" || op.type === "cancel")
      latest[op.channel ?? "interactive"] = op.request;
    if (op.type === "cancel") return;
    const { request, revision } = op;
    tail = tail.then(async () => {
      try {
        const value = await run(op);
        post({ request, revision, value });
      } catch (e) {
        post({
          request,
          revision,
          error: e instanceof Error ? e.message : "Could not index notes.",
        });
      }
    });
  };
}
