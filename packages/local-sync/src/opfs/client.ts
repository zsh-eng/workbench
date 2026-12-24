import { ReplicaError } from "./errors.js";
import { prepareRemoteRecords, type SyncTableMap } from "../tables.js";
import type { SyncPassObserver } from "../storage.js";
import { SyncClient } from "../client.js";
import { createNamespacedHttpClient } from "../http.js";
import {
  syncScopeSchema,
  type SyncClientState,
  type SyncRecord,
} from "../protocol.js";
import { streamKey, type Stream, type Request, type Reply } from "./profile.js";
import type { Command, Results } from "./replica.js";

export type { Lease, Profile, Stream, Request, Reply } from "./profile.js";
export {
  plans,
  version,
  type Edit,
  type Row,
  type Stats,
  type Usage,
} from "./replica.js";

export type Database = <T extends Request>(request: T) => Promise<Reply<T>>;

export interface Invalidation {
  app: string;
  origin: string;
  reason: "profile" | "data";
}

/** Hints have no authority. Re-read through the bound stream, including after
 * a missed notification on resume. Hints contain no owner, key or value. */
export function connect(
  worker: Worker,
  invalidate?: (event: Invalidation) => void,
) {
  const peers = new BroadcastChannel("local-sync-opfs-1");
  peers.onmessage = ({ data }) => {
    if (
      typeof data?.app === "string" &&
      typeof data.origin === "string" &&
      (data.reason === "profile" || data.reason === "data")
    )
      invalidate?.(data);
  };
  let sequence = 0;
  let closed = false;
  const pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();
  const close = () => {
    if (closed) return;
    closed = true;
    peers.close();
    worker.terminate();
    for (const call of pending.values())
      call.reject(new ReplicaError("closed", "Storage worker stopped"));
    pending.clear();
  };
  worker.onerror = worker.onmessageerror = close;
  worker.onmessage = ({ data: { id, error, value, code } }) => {
    const call = pending.get(id);
    pending.delete(id);
    if (error !== undefined)
      call?.reject(new ReplicaError(code ?? "storage", error));
    else call?.resolve(value);
  };
  const db: Database = (request) =>
    new Promise((resolve, reject) => {
      if (closed) throw new ReplicaError("closed", "Storage worker stopped");
      const id = ++sequence;
      worker.postMessage({ id, request });
      const activating =
        request.op === "activate" ||
        (request.op === "open" && request.expected !== undefined);
      const hint = activating
        ? request.profile
        : request.op === "run" &&
            (request.command.op === "edit" || request.command.op === "receive")
          ? request.stream.profile
          : undefined;
      const event = hint && {
        app: hint.app,
        origin: hint.origin,
        reason: activating ? "profile" : "data",
      };
      pending.set(id, {
        resolve(value) {
          (resolve as (value: unknown) => void)(value);
          if (event && !closed) peers.postMessage(event);
        },
        reject,
      });
    });
  return { db, close };
}

export function bind(db: Database, stream: Stream) {
  const pinned = structuredClone(stream);
  return <C extends Command>(command: C): Promise<Results[C["op"]]> =>
    db({ op: "run", stream: pinned, command });
}

export interface PassOptions {
  priority?: readonly string[];
  observer?: SyncPassObserver;
  pullOnly?: boolean;
  tables?: SyncTableMap;
}

/** Resume cursors are atomic with non-final full pages. Only a complete
 * stream may mark the initial download complete. */
export async function syncPass(
  db: Database,
  stream: Stream,
  send: typeof fetch = fetch,
  signal?: AbortSignal,
  options: PassOptions = {},
) {
  const { profile, namespace, epoch } = stream;
  if (profile.owner.kind !== "account")
    throw new Error("Guest profiles cannot sync");
  const run = bind(db, stream);
  // The wire scope is serialized in schema order. Pin it before yielding.
  const scope = syncScopeSchema.parse({
    origin: profile.origin,
    userId: profile.owner.id,
    namespace,
    epoch,
  });
  const initial = await run({ op: "stats" });
  let state: SyncClientState = {
    scope,
    deviceId: initial.deviceId,
    hlc: initial.hlc,
    pullCursor: initial.cursor,
    bootstrapped: initial.bootstrapped,
  };
  const stateStore = {
    read: () => state,
    write(next: SyncClientState) {
      state = next;
    },
  };
  const { remote } = createNamespacedHttpClient({
    origin: scope.origin,
    namespace,
    expectedUserId: scope.userId,
    stateStore,
    signal,
    fetch: async (input, init) => {
      await run({ op: "stats" });
      return send(input, init);
    },
  });
  const client = new SyncClient({
    priority: options.priority,
    remote,
    signal,
    stateStore,
    storage: {
      async getPendingChanges() {
        const changes = await run({ op: "pending" });
        if (options.tables) prepareRemoteRecords(changes, options.tables, true);
        return changes;
      },
      prepareRemoteRecords: (records: readonly SyncRecord[]) => {
        if (options.tables) prepareRemoteRecords(records, options.tables, true);
        return [...records];
      },
      applyRemoteRecords: (records, _id, resumeCursor) =>
        run({ op: "receive", records, resumeCursor }),
      async reconcilePushResults(sent, records) {
        const result = await run({ op: "receive", records, sent: [...sent] });
        return sent.length - result.keptLocal.length;
      },
    },
  });
  const { observer, pullOnly } = options;
  const result = pullOnly
    ? { ...(await client.pull({ observer })), pushed: 0 }
    : await client.sync({ observer });
  await run({ op: "checkpoint", cursor: state.pullCursor });
  return result;
}

/** Serialize transfers separately from local edits across all tabs. */
export function sync(
  db: Database,
  stream: Stream,
  signal?: AbortSignal,
  options: PassOptions = {},
) {
  const pinned = structuredClone(stream);
  return navigator.locks.request(
    "transfer:" + streamKey(pinned),
    { signal },
    () => syncPass(db, pinned, fetch, signal, options),
  );
}

/** Use a separate worker so sorting the delta cannot stall the UI worker.
 * Aborting drops the builder. A published snapshot is always complete. */
export async function compact(
  createWorker: () => Worker,
  stream: Stream,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const { db, close } = connect(createWorker());
  signal?.addEventListener("abort", close, { once: true });
  try {
    return await db({ op: "compact", stream });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", close);
    close();
  }
}
