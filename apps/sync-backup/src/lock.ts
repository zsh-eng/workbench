import { Database } from "bun:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";

/** A separate SQLite file holds a process lease; the OS releases it after a crash. */
function namedLock(directory: string, file: string, busyMessage: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, file);
  const db = new Database(path, { create: true });
  chmodSync(path, 0o600);
  try {
    db.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");
  } catch {
    db.close();
    throw Error(busyMessage);
  }
  return () => {
    db.exec("ROLLBACK");
    db.close();
  };
}

/** Exclusive lease for mirror.sqlite mutations (`wb sync`, `wb snapshot`, etc.). */
export function writerLock(directory: string) {
  return namedLock(directory, "writer.sqlite", "Another wb writer is running");
}

/** Exclusive lease so only one `wb watch` daemon runs per data directory. */
export function watcherLock(directory: string) {
  return namedLock(directory, "watcher.sqlite", "Another wb watch is running");
}

/** Acquires `writerLock`, retrying briefly while another short writer finishes. */
export async function acquireWriterLock(
  directory: string,
  options: { timeoutMs?: number; retryMs?: number; signal?: AbortSignal } = {},
): Promise<() => void> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const retryMs = options.retryMs ?? 150;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    options.signal?.throwIfAborted();
    try {
      return writerLock(directory);
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          options.signal?.removeEventListener("abort", onAbort);
          resolve();
        }, retryMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(options.signal!.reason);
        };
        if (options.signal) {
          options.signal.addEventListener("abort", onAbort, { once: true });
        }
      });
    }
  }
}
