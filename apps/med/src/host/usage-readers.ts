import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { scan, type FileInfo } from "./usage-scan";
import type { Active } from "./usage-hours";

type Result = (Awaited<ReturnType<typeof scan>> | undefined)[];
const direct = (file: FileInfo, prior?: Active) => scan(file, prior).catch(() => undefined);

// One task outstanding per worker. On startup or runtime failure, retry
// locally. Workers cannot own a cache write or outlive their report.
function reader(parallel: boolean) {
  let worker: Worker | undefined;
  let failed = false;
  let finish: ((data: Result) => void) | undefined;
  function fallback() {
    failed = true;
    finish?.([]);
    finish = undefined;
  }
  return {
    async run(batch: FileInfo[], previous: Map<string, Active>): Promise<Result> {
      const local = async () => {
        const results: Result = [];
        for (const file of batch) results.push(await direct(file, previous.get(file.stamp.file)));
        return results;
      };
      if (!parallel || failed || batch.some((f) => previous.has(f.stamp.file))) return local();
      try {
        if (!worker) {
          const path = import.meta.url.includes("/assets/")
            ? "../usage-worker.js"
            : "./usage-worker.js";
          worker = new Worker(new URL(path, import.meta.url));
          worker.on("error", fallback);
          worker.on("exit", fallback);
          worker.on("message", (data: Result) => {
            finish?.(data);
            finish = undefined;
          });
        }
        const data = await new Promise<Result>((resolve) => {
          finish = resolve;
          worker!.postMessage(batch);
        });
        if (!failed) return data;
      } catch {
        fallback();
      }
      return local();
    },
    close: async () => {
      await worker?.terminate();
    },
  };
}

// Prefer the expensive decompressions first. A short live append never
// justifies starting threads, however large its parent rollout.
export async function* readFiles(files: FileInfo[], previous: Map<string, Active>) {
  const weight = (file: FileInfo) => file.stamp.size * (file.archive ? 6 : 1);
  files.sort((a, b) => weight(b) - weight(a) || a.path.localeCompare(b.path));
  const cold = files.reduce((bytes, f) => bytes + (previous.has(f.stamp.file) ? 0 : weight(f)), 0);
  const cores = availableParallelism();
  const parallel =
    cold >= 512 * 1024 * 1024 && files.length > 1 && cores >= 4 && !import.meta.url.endsWith(".ts");
  // Keep message overhead low for tiny files, and the total retained by
  // each worker bounded. Large logs occupy a batch of their own.
  const batches: FileInfo[][] = [];
  let bytes = 0;
  for (const file of files) {
    if (
      !parallel ||
      !batches.length ||
      bytes + weight(file) > 12 * 1024 * 1024 ||
      batches.at(-1)!.length >= 32
    ) {
      batches.push([]);
      bytes = 0;
    }
    batches.at(-1)!.push(file);
    bytes += weight(file);
  }
  // Leave cores available for the UI, live threads and the host.
  const limit = parallel ? Math.min(4, Math.ceil(cores / 2)) : 4;
  const readers = Array.from({ length: Math.min(batches.length, limit) }, () => reader(parallel));
  const run = (batch: FileInfo[], i: number) => readers[i]!.run(batch, previous);
  try {
    const pending = batches.slice(0, readers.length).map(run);
    for (const [i, batch] of batches.entries()) {
      const slot = i % readers.length;
      const result = await pending[slot]!;
      const next = batches[i + readers.length];
      if (next) pending[slot] = run(next, slot);
      for (const [j, file] of batch.entries()) yield [file, result[j]] as const;
    }
  } finally {
    await Promise.all(readers.map((r) => r.close()));
  }
}
