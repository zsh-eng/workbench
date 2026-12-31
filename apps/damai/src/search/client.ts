import type { Operation, Response, SearchChannel } from "./controller";
import type {
  LinkHit,
  NoteLink,
  NoteMetadata,
  Resolution,
  SearchEntry,
  SearchHit,
  SearchOptions,
} from "./types";

interface Pending {
  done(value: unknown): void;
  fail(error: Error): void;
}

/** One client per open vault. Never send bodies or assets belonging to a
 * different profile. The worker is disposable and has no persistent state. */
export class SearchClient {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private pending = new Map<number, Pending>();
  private counter = 0;
  private revision = 0;
  private latest = { interactive: 0, sidebar: 0 };
  private stopped?: Error;

  constructor() {
    this.worker.onmessage = (event: MessageEvent<Response>) => {
      const { request, value, error } = event.data;
      const pending = this.pending.get(request);
      this.pending.delete(request);
      if (error) pending?.fail(Error(error));
      else pending?.done(value);
    };
    this.worker.onerror = () => this.dispose(Error("Could not start local search."));
    this.worker.onmessageerror = () => this.dispose(Error("Invalid response from local search."));
  }

  private send<T>(op: Operation) {
    if (this.stopped) return Promise.reject<T>(this.stopped);
    const request = ++this.counter;
    if (op.type === "search") {
      const channel = op.channel ?? "interactive";
      this.retire(channel);
      this.latest[channel] = request;
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(request, { done: (value) => resolve(value as T), fail: reject });
      try {
        this.worker.postMessage({ ...op, request, revision: this.revision });
      } catch (e) {
        this.pending.delete(request);
        reject(e);
      }
    });
  }

  private retire(channel: SearchChannel) {
    const request = this.latest[channel];
    this.pending.get(request)?.done([]);
    this.pending.delete(request);
  }

  cancel(channel: SearchChannel = "interactive") {
    if (this.stopped) return;
    this.retire(channel);
    this.worker.postMessage({
      type: "cancel",
      channel,
      request: ++this.counter,
      revision: this.revision,
    });
  }

  private async write(entries: readonly SearchEntry[], removed: readonly string[], reset: boolean) {
    this.revision++;
    const batches = [];
    // Explicit projection keeps unrelated fields (especially asset bytes)
    // out of structured clone even if callers pass their full vault rows.
    for (let i = 0; i < Math.max(1, entries.length); i += 128) {
      const batch = entries
        .slice(i, i + 128)
        .map(({ id, path, text, updatedAt }) => ({ id, path, text, updatedAt }));
      batches.push(
        this.send<void>({
          type: "write",
          reset: reset && i === 0,
          entries: batch,
          removed: i ? [] : removed,
        }),
      );
    }
    await Promise.all(batches);
  }

  replace(entries: readonly SearchEntry[]) {
    return this.write(entries, [], true);
  }
  update(entries: readonly SearchEntry[], removedIds: readonly string[] = []) {
    return this.write(entries, removedIds, false);
  }
  remove(id: string) {
    return this.update([], [id]);
  }
  search(query: string, options: SearchOptions = {}, channel: SearchChannel = "interactive") {
    return this.send<SearchHit[]>({ type: "search", query, options, channel });
  }
  draftHeadings(text: string) {
    return this.send<NoteMetadata["headings"]>({ type: "draftHeadings", text });
  }
  metadata(id: string) {
    return this.send<NoteMetadata | undefined>({ type: "metadata", id });
  }
  resolve(id: string, destination: string, syntax: NoteLink["syntax"] = "wiki") {
    return this.send<Resolution>({ type: "resolve", id, destination, syntax });
  }
  outgoing(id: string) {
    return this.send<LinkHit[]>({ type: "outgoing", id });
  }
  backlinks(id: string) {
    return this.send<LinkHit[]>({ type: "backlinks", id });
  }

  dispose(reason: Error = new DOMException("Local search closed.", "AbortError")) {
    this.stopped = reason;
    this.worker.terminate();
    this.retire("interactive");
    this.retire("sidebar");
    for (const { fail } of this.pending.values()) fail(reason);
    this.pending.clear();
  }
}
