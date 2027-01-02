import type { FormatRequest, FormatResult } from "./format-source";

// Keep one warm engine per desktop window. Overlapping commands from
// different panes lease separate workers so neither can steal a reply.
let idle: Worker | undefined;

// The plugin loads on first use. Its worker belongs to the document, not
// to a pane or breakpoint. Keep it when the browser caches the page.
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  idle?.terminate();
  idle = undefined;
});

function createWorker() {
  return new Worker(new URL("./format.worker.ts", import.meta.url), { type: "module" });
}

function release(worker: Worker) {
  if (idle) {
    worker.terminate();
    return;
  }
  idle = worker;
  worker.onmessage = null;
  worker.onerror = () => {
    if (idle === worker) idle = undefined;
    worker.terminate();
  };
}

export function request(data: FormatRequest): Promise<FormatResult> {
  const worker = idle ?? createWorker();
  idle = undefined;
  let reusable = false;
  let timer: number;
  return new Promise<FormatResult>((resolve, reject) => {
    timer = window.setTimeout(() => reject(Error("Formatting took too long.")), 5000);
    worker.onmessage = (e: MessageEvent<FormatResult>) => {
      reusable = !e.data.recycle && data.source.length < 128_000;
      resolve(e.data);
    };
    worker.onerror = () => reject(Error("Couldn’t start the formatter."));
    worker.postMessage(data);
  }).finally(() => {
    window.clearTimeout(timer);
    if (reusable) release(worker);
    else worker.terminate();
  });
}
