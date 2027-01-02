import type { HistoryInput, HistoryResponse } from "./history-index";
import { knownTime } from "./records";
import type { Vault } from "./store";
import type { Entry } from "./types";

export type HistoryRow = {
  key: string;
  source: "loro" | "local" | "sample" | "current";
  at?: number;
  exampleAt?: number;
  magnitude: number;
};
type Source = {
  rows: HistoryRow[];
  limited: boolean;
  read(key: string): Promise<string>;
  close(): void;
};

export type HistorySession = Source & {
  peek(key: string): string | undefined;
};

function aborted() {
  return new DOMException("Preview cancelled.", "AbortError");
}

function previewWorker(input: HistoryInput, signal?: AbortSignal) {
  return new Promise<Source>((ready, fail) => {
    const worker = new Worker(new URL("./history.worker.ts", import.meta.url), { type: "module" });
    type Request = { key: string; done: (text: string) => void; fail: (error: Error) => void };
    let pending: Request | undefined;
    let queued: Request | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    function close() {
      stop(aborted());
    }
    function stop(error: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", close);
      worker.terminate();
      fail(error);
      pending?.fail(error);
      queued?.fail(error);
      pending = queued = undefined;
    }
    function send(data: HistoryInput | string) {
      timer = setTimeout(() => stop(Error("The preview timed out.")), 15_000);
      try {
        worker.postMessage(data);
      } catch {
        stop(Error("Unable to start the preview."));
      }
    }
    function read(key: string) {
      return new Promise<string>((done, fail) => {
        if (closed) return fail(aborted());
        // Keep only the last unstarted seek. A fast drag should never
        // fill a worker queue with an entire note per pointer event.
        if (pending) {
          queued?.fail(aborted());
          queued = { key, done, fail };
        } else {
          pending = { key, done, fail };
          send(key);
        }
      });
    }
    worker.onmessage = ({ data }: MessageEvent<HistoryResponse>) => {
      clearTimeout(timer);
      if (closed) return;
      if ("rows" in data) return ready({ ...data, read, close });
      if ("error" in data) return stop(Error(data.error));
      pending?.done(data.text);
      pending = queued;
      queued = undefined;
      if (pending) send(pending.key);
    };
    worker.onmessageerror = worker.onerror = (event: Event) => {
      event.preventDefault();
      stop(Error("Unable to load the editing history."));
    };
    signal?.addEventListener("abort", close, { once: true });
    send(input);
  });
}

// The local recovery store predates operation metadata. Approximate edit
// size with the changed span, keeping large-file fallback work bounded.
export function span(before: string, after: string) {
  const min = Math.min(before.length, after.length);
  if (min > 256 * 1024) return Math.max(1, Math.abs(after.length - before.length));
  let start = 0,
    end = 0;
  while (start < min && before[start] === after[start]) start++;
  while (end < min - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return before.length + after.length - 2 * (start + end);
}

export async function openHistory(
  vault: Vault,
  entry: Entry,
  signal?: AbortSignal,
  recovery = false,
): Promise<HistorySession> {
  signal?.throwIfAborted();
  if (entry.kind !== "note") throw Error("Expected a note.");
  const { kind, id, text, snapshot, createdAt } = entry;
  const demo =
    !recovery &&
    vault.key === "sample" &&
    (import.meta.env.MODE === "fixtures" || import.meta.env.MODE === "test")
      ? await import("./history-sample")
      : undefined;
  const drafts = demo?.sampleDrafts(vault, entry) ?? [];
  let preview: Source | undefined;
  // Do not clone an unbounded payload into the worker. The hub has a
  // matching 32 MiB transfer ceiling. Local restore points remain available.
  if (
    !recovery &&
    snapshot &&
    snapshot.length + text.length <= 32 * 1024 * 1024 &&
    typeof Worker !== "undefined"
  ) {
    try {
      preview = await previewWorker({ kind, id, text, snapshot, createdAt }, signal);
    } catch {
      signal?.throwIfAborted();
    }
  }

  const rows: HistoryRow[] = preview?.rows ?? [
    {
      key: "current",
      source: "current",
      magnitude: text.length,
      at: !snapshot && entry.editedAt.n === 1 ? knownTime(createdAt) : undefined,
    },
  ];
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const recent = new Map<string, string>();
  let size = 0;
  let closed = false;
  function close() {
    closed = true;
    recent.clear();
    byKey.clear();
    signal?.removeEventListener("abort", close);
    preview?.close();
  }
  signal?.addEventListener("abort", close, { once: true });

  // The current note and example drafts are already in memory. For Loro
  // and recovery points keep a small window for direction changes, never
  // a vault's worth of decoded snapshots.
  function peek(key: string) {
    const row = byKey.get(key);
    if (row?.source === "current") return text;
    if (row?.source === "sample") return drafts[Number(key.slice("sample:".length))];
    const hit = recent.get(key);
    if (hit !== undefined) {
      recent.delete(key);
      recent.set(key, hit);
    }
    return hit;
  }
  async function read(key: string) {
    if (closed) throw aborted();
    const hit = peek(key);
    if (hit !== undefined) return hit;
    const row = byKey.get(key);
    let body: string | undefined;
    if (row?.source === "loro" && preview) body = await preview.read(key);
    if (row?.source === "local" && row.at !== undefined)
      body = (await vault.historyAt(id, row.at))?.text;
    if (closed) throw aborted();
    if (body === undefined) throw Error("This version is unavailable. Reopen version history.");
    const limit = 512 * 1024; // one MiB of UTF-16
    if (body.length <= limit && !recent.has(key)) {
      while (recent.size >= 12 || size + body.length > limit) {
        const first = recent.keys().next().value!;
        size -= recent.get(first)!.length;
        recent.delete(first);
      }
      recent.set(key, body);
      size += body.length;
    }
    return body;
  }
  try {
    signal?.throwIfAborted();
    if (demo && drafts.length) {
      rows[0].magnitude = span(drafts.at(-1)!, text);
      rows.unshift(
        ...drafts.map((draft, i): HistoryRow => ({
          key: "sample:" + i,
          source: "sample",
          exampleAt: demo.exampleTime(createdAt, drafts.length - i),
          magnitude: span(drafts[i - 1] ?? "", draft),
        })),
      );
    } else if (rows.length === 1 || (preview?.limited && rows[0].at !== undefined)) {
      // Do not interleave device checkpoint times with actual edit dates.
      // A transient merge can exist only in local recovery if another pull
      // arrived before anyone edited it. The recovery filter keeps
      // those copies accessible. Add checkpoints here only as a fallback.
      const boundary = rows.length === 1 ? Infinity : rows[0].at!;
      const times = (await vault.historyTimes(id)).filter((at) => at < boundary);
      if (recovery) {
        rows.unshift(
          ...times.map((at): HistoryRow => ({
            key: "local:" + at,
            source: "local",
            at,
            magnitude: 1,
          })),
        );
      } else {
        let next = times.length ? await read(rows[0].key) : "";
        for (const at of times.reverse()) {
          signal?.throwIfAborted();
          const point = await vault.historyAt(id, at);
          if (!point || point.text === next) continue;
          if (!preview || rows[0].source === "local") rows[0].magnitude = span(point.text, next);
          rows.unshift({ key: "local:" + at, source: "local", at, magnitude: point.text.length });
          next = point.text;
        }
      }
    }
    signal?.throwIfAborted();
    for (const row of rows) byKey.set(row.key, row);
    return { rows, limited: !recovery && (preview?.limited ?? !!snapshot), peek, read, close };
  } catch (error) {
    close();
    throw error;
  }
}
