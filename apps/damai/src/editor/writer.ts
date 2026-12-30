import type { Draft } from "../vault/store";
import { changeText } from "../vault/records";
import type { Entry } from "../vault/types";

export type Writer = (draft: Draft) => Promise<Entry>;
export const direct: Writer = (d) => changeText(d.base, d.text, d.actor, d.at, d.edits);

// All panes share one worker. A keypress never waits for WASM startup,
// Loro diffing, packing a snapshot or writing IndexedDB.
export class WriterClient {
  private thread?: Worker;
  private jobs = new Map<
    string,
    { done: (e: Entry) => void; fail: (e: Error) => void; retry: () => void }
  >();
  private unavailable = false;
  private fallback() {
    // The worker computes entries only. Retrying locally is safe because
    // the caller still owns the one durable checkpoint for this token.
    this.unavailable = true;
    this.thread?.terminate();
    this.thread = undefined;
    for (const job of this.jobs.values()) job.retry();
    this.jobs.clear();
  }
  // Start the script on the first local edit. Starting it from an idle
  // timer can land between beforeunload and pagehide on WebKit. It loads
  // Loro WASM only after receiving an actual checkpoint.
  prepare = () => {
    if (this.thread || this.unavailable || typeof Worker === "undefined") return;
    let thread: Worker;
    try {
      thread = this.thread = new Worker(new URL("./write.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      this.unavailable = true;
      return;
    }
    thread.onmessage = ({
      data,
    }: {
      data: { token: string; entry: Entry; error?: string; retry?: boolean };
    }) => {
      if (this.thread !== thread) return;
      const task = this.jobs.get(data.token);
      if (!task) return;
      this.jobs.delete(data.token);
      // A failed worker fetch can still succeed on the main thread,
      // which keeps its own runtime for merging and validating edits.
      if (data.retry) task.retry();
      else if (data.error) task.fail(Error(data.error));
      else task.done(data.entry);
    };
    thread.onmessageerror = thread.onerror = (event: Event) => {
      event?.preventDefault();
      if (this.thread === thread) this.fallback();
    };
  };
  write: Writer = (draft) => {
    this.prepare();
    const thread = this.thread;
    if (!thread) return direct(draft);
    return new Promise((done, fail) => {
      this.jobs.set(draft.token, { done, fail, retry: () => done(direct(draft)) });
      try {
        thread.postMessage(draft);
      } catch {
        this.fallback();
      }
    });
  };
  reconnect() {
    this.unavailable = false;
  }
  close() {
    this.thread?.terminate();
    this.thread = undefined;
    for (const task of this.jobs.values())
      task.fail(Error("The editing worker stopped. Your draft is on this device."));
    this.jobs.clear();
  }
}
