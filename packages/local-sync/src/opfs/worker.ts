import { errorCode } from "./errors.js";
import type { Database } from "./client.js";
import { Log, type Disk } from "./log.js";
import { dispatch, type Files, type Request } from "./profile.js";

type Handle = Disk & { close(): void };
type FileHandle = FileSystemFileHandle & {
  createSyncAccessHandle(): Promise<Handle>;
};

export async function fileName(scope: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope),
  );
  return (
    "sync-" +
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("") +
    ".log"
  );
}

/** Cache only published log generations. A failed compaction can reuse its
 * staging filename and generation with completely different bytes. */
export function cachedLogs(
  open: (key: string) => Promise<Handle>,
): Files["withFile"] {
  const cache = new Map<string, { slot: number; log: Log }>();
  return async (key, task, reset = false, slot = 0) => {
    // A successful publication makes the old generation unreachable.
    // Do not retain a million-row pre-compaction map until eight more opens.
    const stream = key.replace(/\.alternate$/, "");
    const prior = cache.get(stream);
    const log =
      !reset && prior?.slot === slot
        ? prior.log
        : new Log(JSON.stringify([key, slot]));
    if (reset && prior?.slot === slot) cache.delete(stream);
    const disk = await open(key);
    try {
      try {
        if (reset === true) disk.truncate(0);
        const result = await task(log, disk);
        if (!reset && prior?.slot !== slot) {
          cache.delete(stream);
          if (cache.size >= 8) cache.delete(cache.keys().next().value!);
          cache.set(stream, { slot, log });
        }
        return result;
      } finally {
        disk.close();
      }
    } catch (error) {
      if (cache.get(stream)?.log === log) cache.delete(stream);
      throw error;
    }
  };
}

/** The worker keeps file references. Exclusive sync handles are short-lived
 * so another tab can take over without electing a leader. */
export function workerFiles(): Files {
  const handles = new Map<string, FileHandle>();
  return {
    exclusive: (key, task) => navigator.locks.request(key, task),
    withFile: cachedLogs(async (key) => {
      let file = handles.get(key);
      if (!file) {
        const root = await navigator.storage.getDirectory();
        file = (await root.getFileHandle(await fileName(key), {
          create: true,
        })) as FileHandle;
        if (handles.size >= 8) handles.delete(handles.keys().next().value!);
        handles.set(key, file);
      }
      try {
        return await file.createSyncAccessHandle();
      } catch (error) {
        handles.delete(key);
        throw error;
      }
    }),
  };
}

/** Same command path for a worker or a local file host. Hosts supply
 * exclusive locks and a fresh handle per open. A cache lives for one client. */
export function fileDatabase(files: Files): Database {
  return (request) => dispatch(files, request, () => crypto.randomUUID());
}

export function installWorker(port: {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(data: unknown): void;
}) {
  const db = fileDatabase(workerFiles());
  port.onmessage = async ({
    data,
  }: MessageEvent<{ id: number; request: Request }>) => {
    const { id, request } = data;
    try {
      const value = await db(request);
      port.postMessage({ id, value });
    } catch (error) {
      port.postMessage({
        id,
        code: errorCode(error),
        error: error instanceof Error ? error.message : "Storage failed",
      });
    }
  };
}
