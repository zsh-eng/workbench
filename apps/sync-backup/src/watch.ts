/**
 * Realtime sync watcher (`wb watch`): keeps an outbound hibernatable WebSocket
 * to `GET /api/events` (with automatic cursor-poll fallback), pulls incremental
 * deltas into `mirror.sqlite`, and runs pluggable derived reactions.
 *
 * Notifications are treated strictly as wake-up hints. All durability comes
 * from D1's monotonic cursors + `mirror.sqlite`'s `cursors` and
 * `reaction_cursors` tables, so Mac sleep or dropped connections never lose an
 * event.
 */
import { acquireWriterLock, watcherLock } from "./lock";
import {
  initReactionCursors,
  runReactions,
  type Reaction,
  type ReactionContext,
} from "./reactions";
import { NAMESPACES, Store } from "./store";
import { identity, namespaces as discoverNamespaces, pull, readFetch } from "./sync";

export interface WatchOptions {
  origin: string;
  token: string;
  directory: string;
  reactions: readonly Reaction[];
  /** Optional explicit namespace filter (defaults to the reactions' namespaces). */
  namespaces?: readonly string[];
  /** Start fresh reactions at cursor 0 instead of current mirror head. */
  backfill?: boolean;
  /** Run one sync + reaction pass and exit. */
  once?: boolean;
  /** Disable WebSocket and rely only on incremental polling. */
  noWs?: boolean;
  /** Coalescing delay (ms) after a wake-up poke before pulling (default 250). */
  debounceMs?: number;
  /** Polling interval (ms) while WebSocket is disconnected or disabled (default 30_000). */
  pollIntervalMs?: number;
  /** Safety-net polling interval (ms) while WebSocket is connected (default 300_000). */
  connectedPollIntervalMs?: number;
  /** Keepalive ping interval (ms) for hibernatable WebSocket (default 30_000). */
  pingIntervalMs?: number;
  /** Initial WebSocket reconnect backoff (ms, default 1_000). */
  wsReconnectBaseMs?: number;
  /** Maximum WebSocket reconnect backoff (ms, default 30_000). */
  wsReconnectMaxMs?: number;
  signal?: AbortSignal;
  onEvent?: (event: Record<string, unknown>) => void;
}

export interface WatchSummary {
  namespaces: string[];
  reactions: string[];
  pulls: number;
  batches: number;
}

function eventsWebSocketUrl(origin: string): string {
  const url = new URL("/api/events", origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Runs the realtime sync watcher until `signal` aborts (or once if `once: true`).
 */
export async function watch(options: WatchOptions): Promise<WatchSummary> {
  const {
    origin,
    token,
    directory,
    reactions,
    backfill = false,
    once = false,
    noWs = false,
    debounceMs = 250,
    pollIntervalMs = 30_000,
    connectedPollIntervalMs = 300_000,
    pingIntervalMs = 30_000,
    wsReconnectBaseMs = 1_000,
    wsReconnectMaxMs = 30_000,
    signal,
  } = options;

  const log = (event: Record<string, unknown>) => {
    options.onEvent?.({ at: new Date().toISOString(), ...event });
  };

  const releaseWatcher = watcherLock(directory);
  let ws: WebSocket | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let activeDrain: Promise<void> | undefined;

  try {
    const send = readFetch(origin, token);
    const me = await identity(send, origin);
    const available = await discoverNamespaces(send, origin);

    const requested = new Set<string>();
    if (options.namespaces?.length) {
      for (const ns of options.namespaces) requested.add(ns);
    } else {
      for (const reaction of reactions) {
        for (const ns of reaction.namespaces) requested.add(ns);
        for (const ns of reaction.auxNamespaces ?? []) requested.add(ns);
      }
      if (!requested.size) {
        for (const ns of NAMESPACES) requested.add(ns);
      }
    }
    const watched = [...requested].filter((ns) => available.includes(ns));
    if (!watched.length) {
      throw Error("No available namespaces selected for watch");
    }

    const withWriteLock = async <T>(
      fn: (store: Store) => Promise<T> | T,
      lockOptions?: { ignoreAbort?: boolean },
    ): Promise<T> => {
      const unlock = await acquireWriterLock(directory, {
        signal: lockOptions?.ignoreAbort ? undefined : signal,
        timeoutMs: lockOptions?.ignoreAbort ? 3_000 : undefined,
      });
      let store: Store | undefined;
      try {
        store = new Store(directory);
        store.bindIdentity(origin, me.userId);
        return await fn(store);
      } finally {
        store?.close();
        unlock();
      }
    };

    let pulls = 0;
    let batches = 0;

    const syncNamespace = async (namespace: string) => {
      if (signal?.aborted) return;
      const result = await withWriteLock((store) =>
        pull(store, origin, token, namespace),
      );
      pulls++;
      if (result.saved > 0) {
        log({
          event: "synced",
          namespace,
          saved: result.saved,
          cursor: result.cursor,
        });
      }
    };

    const ctx: ReactionContext = {
      origin,
      token,
      directory,
      signal,
      withWriteLock,
      syncNamespace,
      log,
    };

    log({
      event: "start",
      origin,
      namespaces: watched,
      reactions: reactions.map((reaction) => reaction.name),
      transport: once ? "once" : noWs ? "poll" : "websocket",
    });

    // Initial catch-up pull, cursor initialization, and pending reaction drain.
    for (const ns of watched) {
      if (signal?.aborted) break;
      await syncNamespace(ns);
    }
    if (!signal?.aborted) {
      await initReactionCursors(reactions, ctx, backfill);
      batches += await runReactions(reactions, watched, ctx);
    }

    if (once || signal?.aborted) {
      return {
        namespaces: watched,
        reactions: reactions.map((reaction) => reaction.name),
        pulls,
        batches,
      };
    }

    // Coalesced, serialized sync+react pump.
    const pending = new Set<string>();

    const drain = async () => {
      while (pending.size > 0 && !signal?.aborted) {
        const targets = [...pending];
        pending.clear();
        const synced: string[] = [];
        for (const ns of targets) {
          if (signal?.aborted) break;
          try {
            await syncNamespace(ns);
            synced.push(ns);
          } catch (error) {
            if (signal?.aborted) break;
            log({
              event: "sync_error",
              namespace: ns,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        if (synced.length && !signal?.aborted) {
          try {
            batches += await runReactions(reactions, synced, ctx);
          } catch (error) {
            if (signal?.aborted) break;
            log({
              event: "drain_error",
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    };

    const startDrain = () => {
      if (activeDrain || signal?.aborted) return;
      const promise = drain()
        .catch((error) => {
          if (signal?.aborted) return;
          log({
            event: "drain_error",
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          if (activeDrain === promise) activeDrain = undefined;
          if (pending.size > 0 && !signal?.aborted) {
            startDrain();
          }
        });
      activeDrain = promise;
    };

    const enqueue = (namespacesToSync: readonly string[], immediate = false) => {
      if (signal?.aborted) return;
      for (const ns of namespacesToSync) {
        if (watched.includes(ns)) pending.add(ns);
      }
      if (!pending.size) return;
      if (immediate || debounceMs <= 0) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
        startDrain();
        return;
      }
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        startDrain();
      }, debounceMs);
    };

    let connected = false;

    const schedulePoll = () => {
      clearTimeout(pollTimer);
      if (signal?.aborted) return;
      const delay =
        connected && !noWs ? connectedPollIntervalMs : pollIntervalMs;
      pollTimer = setTimeout(() => {
        enqueue(watched, true);
        schedulePoll();
      }, delay);
    };

    schedulePoll();

    if (!noWs) {
      const wsUrl = eventsWebSocketUrl(origin);
      let backoffMs = wsReconnectBaseMs;

      const connectLoop = async () => {
        while (!signal?.aborted) {
          await new Promise<void>((resolve) => {
            if (signal?.aborted) return resolve();
            let settled = false;
            let awaitingPong = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              const wasConnected = connected;
              connected = false;
              clearInterval(pingTimer);
              pingTimer = undefined;
              // Only reschedule poll timer when transitioning from connected to
              // disconnected; failed reconnect attempts must not reset and starve
              // an active fallback poll countdown.
              if (wasConnected) {
                schedulePoll();
              }
              resolve();
            };

            try {
              const WebSocketCtor = WebSocket as unknown as new (
                url: string,
                init?: { headers?: Record<string, string> },
              ) => WebSocket;
              ws = new WebSocketCtor(wsUrl, {
                headers: {
                  Authorization: `Bearer ${token}`,
                  "User-Agent": "WorkbenchBackup/1",
                },
              });
            } catch (error) {
              log({
                event: "ws_error",
                error: error instanceof Error ? error.message : String(error),
              });
              return finish();
            }

            const socket = ws;
            const onAbort = () => {
              try {
                socket.close(1000, "stopping");
              } catch {
                /* Already closed. */
              }
              finish();
            };
            signal?.addEventListener("abort", onAbort, { once: true });

            socket.addEventListener("open", () => {
              if (settled || signal?.aborted) {
                try {
                  socket.close(1000, "stopping");
                } catch {
                  /* Already closed. */
                }
                return;
              }
              connected = true;
              backoffMs = wsReconnectBaseMs;
              schedulePoll();
              log({ event: "connected", transport: "websocket" });
              // Catch up immediately to close any gap before/between connections.
              enqueue(watched, true);
              pingTimer = setInterval(() => {
                if (signal?.aborted || socket.readyState !== WebSocket.OPEN) {
                  return;
                }
                if (awaitingPong) {
                  log({ event: "ws_timeout" });
                  try {
                    socket.close(4000, "ping timeout");
                  } catch {
                    /* Already closed. */
                  }
                  return;
                }
                awaitingPong = true;
                try {
                  socket.send("ping");
                } catch {
                  /* Close handler will reconnect. */
                }
              }, pingIntervalMs);
            });

            socket.addEventListener("message", (event) => {
              const raw = String(event.data);
              if (raw === "pong") {
                awaitingPong = false;
                return;
              }
              try {
                const parsed = JSON.parse(raw) as {
                  type?: string;
                  namespace?: string;
                  cursor?: number;
                  deviceId?: string;
                };
                if (parsed.type === "sync" && parsed.namespace) {
                  log({
                    event: "poke",
                    namespace: parsed.namespace,
                    ...(parsed.cursor === undefined
                      ? {}
                      : { cursor: parsed.cursor }),
                    ...(parsed.deviceId ? { deviceId: parsed.deviceId } : {}),
                  });
                  enqueue([parsed.namespace]);
                }
              } catch {
                /* Ignore unrecognized frames. */
              }
            });

            socket.addEventListener("error", () => {
              log({ event: "ws_error" });
            });

            socket.addEventListener("close", (event) => {
              signal?.removeEventListener("abort", onAbort);
              if (!signal?.aborted) {
                log({
                  event: "disconnected",
                  code: event.code,
                  retryMs: backoffMs,
                });
              }
              finish();
            });
          });

          if (signal?.aborted) break;
          await abortableSleep(backoffMs, signal);
          backoffMs = Math.min(backoffMs * 2, wsReconnectMaxMs);
        }
      };

      await connectLoop();
    } else {
      await new Promise<void>((resolve) => {
        if (signal?.aborted) return resolve();
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    }

    return {
      namespaces: watched,
      reactions: reactions.map((reaction) => reaction.name),
      pulls,
      batches,
    };
  } finally {
    clearTimeout(debounceTimer);
    clearTimeout(pollTimer);
    clearInterval(pingTimer);
    try {
      ws?.close(1000, "stopping");
    } catch {
      /* Already closed. */
    }
    while (activeDrain) {
      await activeDrain;
    }
    releaseWatcher();
  }
}
