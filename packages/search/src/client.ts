import type { SearchDocument, SearchOptions, SearchResults } from "./types";

export type Request =
  | { type: "open"; documents: readonly SearchDocument[] }
  | { type: "upsert"; id: number; document: SearchDocument }
  | { type: "remove"; documentId: string }
  | { type: "search"; id: number; query: string; options?: SearchOptions };
export type Reply =
  | { type: "ready" }
  | { type: "indexed"; id: number }
  | { type: "results"; id: number; results: SearchResults }
  | { type: "error" };

type Job = {
  request: Extract<Request, { type: "search" }>;
  resolve: (results: SearchResults) => void;
  reject: (reason: Error) => void;
};

function aborted() {
  return new DOMException("Search cancelled", "AbortError");
}

/**
 * One query stream on one immutable, local snapshot. Dispose it on account,
 * corpus or view changes. The study bundles search.worker.js next to the app.
 * Allow at most one request in flight and keep only the most recent input.
 */
export class SearchClient {
  readonly #worker: Worker;
  #ready = false;
  #inFlight: number | undefined;
  #latest: Job | undefined;
  #sequence = 0;
  readonly #writes = new Map<number, { resolve: () => void; reject: (reason: Error) => void }>();
  #closed: Error | undefined;

  constructor(documents: readonly SearchDocument[], worker: Worker) {
    this.#worker = worker;
    const fail = () => this.#stop(new Error("Search unavailable"));
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (this.#closed) return;
      if (data.type === "error") return fail();
      if (data.type === "indexed") {
        this.#writes.get(data.id)?.resolve();
        this.#writes.delete(data.id);
        return;
      }
      if (data.type === "ready") this.#ready = true;
      else {
        if (data.id !== this.#inFlight) return;
        this.#inFlight = undefined;
        if (this.#latest?.request.id === data.id) {
          this.#latest.resolve(data.results);
          this.#latest = undefined;
        }
      }
      this.#send();
    };
    try {
      worker.postMessage({ type: "open", documents } satisfies Request);
    } catch {
      fail();
    }
  }

  /** Await this before feeding the next item so typing can interleave with indexing. */
  upsert(document: SearchDocument): Promise<void> {
    if (this.#closed) return Promise.reject(this.#closed);
    return new Promise((resolve, reject) => {
      const id = ++this.#sequence;
      this.#writes.set(id, { resolve, reject });
      try {
        this.#worker.postMessage({ type: "upsert", id, document } satisfies Request);
      } catch {
        this.#stop(new Error("Search unavailable"));
      }
    });
  }
  remove(documentId: string) {
    if (this.#closed) return;
    this.#latest?.reject(aborted());
    this.#latest = undefined;
    this.#worker.postMessage({ type: "remove", documentId } satisfies Request);
  }

  search(query: string, options?: SearchOptions): Promise<SearchResults> {
    if (this.#closed) return Promise.reject(this.#closed);
    this.#latest?.reject(aborted());
    return new Promise((resolve, reject) => {
      this.#latest = {
        request: { type: "search", id: ++this.#sequence, query, options: { ...options } },
        resolve,
        reject,
      };
      this.#send();
    });
  }

  #send() {
    if (!this.#ready || !this.#latest || this.#inFlight !== undefined) return;
    const request = this.#latest.request;
    this.#inFlight = request.id;
    try {
      this.#worker.postMessage(request);
    } catch {
      this.#stop(new Error("Search unavailable"));
    }
  }

  #stop(reason: Error) {
    if (this.#closed) return;
    this.#closed = reason;
    this.#latest?.reject(reason);
    this.#latest = undefined;
    for (const write of this.#writes.values()) write.reject(reason);
    this.#writes.clear();
    this.#worker.terminate();
  }
  dispose() {
    this.#stop(aborted());
  }
}
