import { bindSyncScope, checkSyncIdentity, type SyncClientStateStore } from "./client-state.js";
import { SyncHttpError, SyncNetworkError, SyncScopeError } from "./errors.js";
import {
  syncScopeSchema,
  syncPullResponseSchema,
  syncPushResponseSchema,
  type SyncPullBody,
  type SyncScope,
} from "./protocol.js";
import type { SyncRemote } from "./storage.js";
import { readSyncPullStream } from "./stream.js";

export { SyncHttpError } from "./errors.js";

/** A rejected fetch is a transport failure; a caller's abort stays an abort. */
async function fetchOrNetworkError(
  send: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await send(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new SyncNetworkError("The sync server could not be reached", {
      cause: error,
    });
  }
}

/** A captive portal or proxy page is not a server answer. */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new SyncNetworkError("The sync server sent an unreadable response", {
      cause: error,
    });
  }
}

/** One transport per local store. The server authenticates every request. */
export function createNamespacedHttpClient(options: {
  origin: string;
  namespace: string;
  /** Pin the owner even before a namespace has received its first scope. */
  expectedUserId?: string;
  /** Confirm the account and epoch in the database before binding or sending. */
  guardScope?: (scope: SyncScope) => Promise<void>;
  stateStore: SyncClientStateStore;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}) {
  const origin = new URL(options.origin).origin;
  const base = `${origin}/api/apps/${encodeURIComponent(options.namespace)}`;
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const signal = (other?: AbortSignal | null, timeoutMs = 30_000) =>
    AbortSignal.any([
      ...(options.signal ? [options.signal] : []),
      ...(other ? [other] : []),
      AbortSignal.timeout(timeoutMs),
    ]);
  function currentState() {
    const state = options.stateStore.read();
    if (!state) throw new SyncScopeError("Missing sync state");
    return state;
  }
  function checkEndpoint(scope: SyncScope) {
    if (
      scope.origin !== origin ||
      scope.namespace !== options.namespace ||
      (options.expectedUserId !== undefined && scope.userId !== options.expectedUserId)
    )
      throw new SyncScopeError("Incorrect sync server scope");
  }
  async function getScope() {
    options.signal?.throwIfAborted();
    const initial = currentState();
    const response = await fetchOrNetworkError(send, `${base}/sync/v3/state`, {
      credentials: "include",
      signal: signal(),
    });
    if (!response.ok) throw new SyncHttpError(response.status, response);
    const next = syncScopeSchema.parse(await readJson(response));
    checkEndpoint(next);
    if (initial.scope) checkEndpoint(initial.scope);
    if (options.guardScope) {
      checkSyncIdentity(initial, options.stateStore.read());
      options.signal?.throwIfAborted();
      await options.guardScope(initial.scope ?? next);
    }
    checkSyncIdentity(initial, options.stateStore.read());
    options.signal?.throwIfAborted();
    bindSyncScope(options.stateStore, next);
    return next;
  }
  let asking: Promise<SyncScope> | undefined;
  /**
   * Without `refresh`, the scope the store has bound, which the server
   * checked when it was bound; with none bound, one request that concurrent
   * callers share. The store, not this client, is read each time, so a
   * store that sync resets and binds again is followed. The server still
   * refuses a request whose scope no longer holds.
   */
  async function knownScope() {
    options.signal?.throwIfAborted();
    const initial = currentState();
    const known = initial.scope;
    if (known) {
      checkEndpoint(known);
      if (options.guardScope) {
        await options.guardScope(known);
        options.signal?.throwIfAborted();
        checkSyncIdentity(initial, options.stateStore.read());
      }
      return known;
    }
    asking ??= getScope().finally(() => {
      asking = undefined;
    });
    return asking;
  }
  /** A request and the scope it sent, which the response carried back. */
  async function scopedRequest(
    path: string,
    init: RequestInit,
    refresh: boolean,
    timeoutMs?: number,
  ) {
    options.signal?.throwIfAborted();
    const initial = currentState();
    const scope = refresh ? await getScope() : await knownScope();
    options.signal?.throwIfAborted();
    init.signal?.throwIfAborted();
    const expected = { ...initial, scope };
    checkSyncIdentity(expected, options.stateStore.read());
    const headers = new Headers(init.headers);
    headers.set("X-Sync-Scope", JSON.stringify(scope));
    const response = await fetchOrNetworkError(send, `${base}${path}`, {
      ...init,
      headers,
      credentials: "include",
      signal: signal(init.signal, timeoutMs),
    });
    options.signal?.throwIfAborted();
    checkSyncIdentity(expected, options.stateStore.read());
    if (!response.ok) throw new SyncHttpError(response.status, response);
    if (response.headers.get("X-Sync-Scope") !== JSON.stringify(scope))
      throw new SyncScopeError("Sync response scope changed");
    return { response, expected };
  }
  // A large file may take longer than a record sync. Keep both cancellation
  // signals and the normal scope lookup deadline even for a longer transfer.
  async function request(
    path: string,
    { timeoutMs, ...init }: RequestInit & { timeoutMs?: number } = {},
    refresh = true,
  ) {
    return (await scopedRequest(path, init, refresh, timeoutMs)).response;
  }
  /** A server without the prefix filter refused it; do not ask again. */
  let prefixRefused = false;
  /** The pages of one pull-stream request, of keys with `prefixes` if any. */
  async function* streamPages(
    deviceId: string,
    query: SyncPullBody,
    prefixes: readonly string[],
    streamSignal: AbortSignal,
  ) {
    const params = new URLSearchParams(
      Object.entries(query).map(([key, value]) => [key, String(value)]),
    );
    for (const prefix of prefixes) params.append("prefix", prefix);
    const { response, expected } = await scopedRequest(
      `/sync/v3/pull-stream?${params}`,
      { headers: { "X-Device-ID": deviceId }, signal: streamSignal },
      false,
    );
    for await (const page of readSyncPullStream(response, streamSignal)) {
      checkSyncIdentity(expected, options.stateStore.read());
      yield page;
    }
  }
  const remote: SyncRemote = {
    getScope: async (mode) => (mode === "allow-bound" ? knownScope() : getScope()),
    async pull(deviceId, query) {
      const params = new URLSearchParams(
        Object.entries(query).map(([key, value]) => [key, String(value)]),
      );
      return syncPullResponseSchema.parse(
        await readJson(
          await request(`/sync/v3/pull?${params}`, { headers: { "X-Device-ID": deviceId } }, false),
        ),
      );
    },
    pullStream: (deviceId, query, streamSignal) => streamPages(deviceId, query, [], streamSignal),
    async *pullPrefixed(deviceId, query, prefixes, streamSignal) {
      if (prefixRefused) return;
      try {
        yield* streamPages(deviceId, query, prefixes, streamSignal);
      } catch (error) {
        // An older server refuses the unknown parameter, or has no route. A
        // later window (with a head) failing is not that: it propagates.
        if (
          error instanceof SyncHttpError &&
          [400, 404, 405].includes(error.status) &&
          query.head === undefined
        ) {
          prefixRefused = true;
          await error.response?.body?.cancel().catch(() => {});
          return;
        }
        throw error;
      }
    },
    async push(deviceId, changes) {
      return syncPushResponseSchema.parse(
        await readJson(
          await request(
            "/sync/v3/push",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Device-ID": deviceId,
              },
              body: JSON.stringify({ changes }),
            },
            false,
          ),
        ),
      );
    },
  };
  return { remote, request };
}
