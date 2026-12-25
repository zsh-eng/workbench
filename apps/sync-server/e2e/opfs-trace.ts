// Diagnostic worker for the serial foreground edit loop. No records or
// identifiers leave the worker in the timing data.
import {
  workerFiles,
  fileDatabase,
} from "../../../packages/local-sync/src/opfs/worker";
import type { Request } from "../../../packages/local-sync/src/opfs/profile";
import { errorCode } from "../../../packages/local-sync/src/opfs/errors";

function counters() {
  return { wait: 0, locked: 0, handles: 0, flush: 0, io: 0, at: 0 };
}
const now = () => performance.now();
const stamp = () => performance.timeOrigin + now();
const files = workerFiles();
let timing = counters();
let active = false;
let holds: (ReturnType<typeof counters> & { start: number })[] = [];
const db = fileDatabase({
  exclusive: (key, task) => {
    if (!active || key.startsWith("compact:"))
      return files.exclusive(key, task);
    const queued = now();
    return files.exclusive(key, async () => {
      const start = stamp();
      const lock = now();
      timing = counters();
      timing.wait = lock - queued;
      const result = await task();
      timing.locked = now() - lock;
      if (timing.locked >= 5) holds.push({ start, ...timing });
      return result;
    });
  },
  withFile: (key, fn, reset, slot) => {
    if (!active) return files.withFile(key, fn, reset, slot);
    let before = now();
    return files
      .withFile(
        key,
        async (log, disk) => {
          timing.handles += now() - before;
          const value = await fn(log, {
            getSize: () => disk.getSize(),
            truncate: (n) => disk.truncate(n),
            read: (b, o) => {
              const t = now();
              const n = disk.read(b, o);
              timing.io += now() - t;
              timing.at = Math.max(timing.at, o.at + n);
              return n;
            },
            write: (b, o) => {
              const t = now();
              const n = disk.write(b, o);
              timing.io += now() - t;
              return n;
            },
            flush: () => {
              const t = now();
              disk.flush();
              timing.flush += now() - t;
            },
          });
          before = now();
          return value;
        },
        reset,
        slot,
      )
      .then((value) => {
        // A staging handle can span many source reads outside the lock.
        if (!reset) timing.handles += now() - before;
        return value;
      });
  },
});
let marked = false;
self.onmessage = async ({
  data: { id, request },
}: MessageEvent<{ id: number; request: Request }>) => {
  const start = stamp();
  active =
    request.op === "compact" ||
    (request.op === "run" && request.command.op === "edit");
  if (active && !marked) {
    performance.mark(request.op === "compact" ? "opfs-build" : "opfs-edit");
    marked = true;
  }
  holds = [];
  try {
    const value = await db(request);
    postMessage({
      id,
      value,
      trace: active ? { start, end: stamp(), ...timing, holds } : undefined,
    });
  } catch (e) {
    postMessage({ id, error: "Trace failed", code: errorCode(e) });
  }
};
