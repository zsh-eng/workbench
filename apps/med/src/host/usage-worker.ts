// A short-lived worker for cold reads only. The host owns all caching,
// cross-file deduplication and persistence.
import { parentPort } from "node:worker_threads";
import { scan, type FileInfo } from "./usage-scan";
parentPort!.on("message", async (batch: FileInfo[]) => {
  const results = [];
  for (const file of batch) results.push(await scan(file).catch(() => undefined));
  parentPort!.postMessage(results);
});
