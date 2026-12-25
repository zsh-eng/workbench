import type { SyncClientState } from "./protocol.js";

export type SyncWakeups = (
  userId: string,
  wake: () => void,
) => (() => void) | undefined;

/** One visible tab per library owns the socket. Polling stays independent. */
export function browserSyncWakeups(
  origin: string,
  namespace: string,
  read: () => SyncClientState | null,
): SyncWakeups {
  return (userId, wake) => {
    if (typeof WebSocket === "undefined" || !globalThis.navigator?.locks)
      return;
    const state = read();
    const scope = state?.scope;
    if (
      !state?.bootstrapped ||
      !scope ||
      scope.origin !== origin ||
      scope.userId !== userId ||
      scope.namespace !== namespace
    )
      return;
    const url = new URL(
      "/api/apps/" + encodeURIComponent(namespace) + "/events",
      origin,
    );
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("epoch", scope.epoch);
    url.searchParams.set("device", state.deviceId);

    const stop = new AbortController();
    const { signal } = stop;
    const lock = JSON.stringify(["sync-events", origin, namespace, userId]);
    void navigator.locks
      .request(lock, { signal }, async () => {
        if (signal.aborted) return;
        await new Promise<void>((resolve) => {
          let socket: WebSocket | undefined;
          let retry: ReturnType<typeof setTimeout> | undefined;
          let delay = 1000;
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(retry);
              socket?.close();
              resolve();
            },
            { once: true },
          );
          function connect() {
            if (signal.aborted) return;
            const ws = new WebSocket(url);
            socket = ws;
            let openedAt: number | undefined;
            ws.onopen = () => {
              if (signal.aborted) return;
              openedAt = Date.now();
              // Catch writes between our last pull and this subscription.
              wake();
            };
            ws.onmessage = ({ data }) => {
              if (!signal.aborted && data === "sync") wake();
            };
            ws.onclose = () => {
              if (signal.aborted) return;
              if (openedAt !== undefined && Date.now() - openedAt >= 30000)
                delay = 1000;
              retry = setTimeout(connect, delay * (0.5 + Math.random() * 0.5));
              delay = Math.min(60000, delay * 2);
            };
          }
          connect();
        });
      })
      .catch(() => {
        // Aborted waiter or browser policy blocking locks/sockets. Keep polling.
      });
    return () => stop.abort();
  };
}
