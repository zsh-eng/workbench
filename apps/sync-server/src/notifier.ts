import { cliReadPath } from "./cli-auth";
import { DurableObject } from "cloudflare:workers";
import type { Bindings, Namespace } from "./env";

export interface SyncNotification {
  type: "sync";
  namespace: Namespace;
  cursor?: number;
  deviceId?: string;
}

/**
 * Per-user hibernatable WebSocket hub that pokes connected clients when a
 * sync push commits accepted records. Stores no state: D1 owns every cursor,
 * and notifications are wake-up hints only.
 *
 * Uses the WebSocket Hibernation API (`ctx.acceptWebSocket` + auto-response
 * `ping` -> `pong`) so idle connections consume 0 GB-seconds of DO duration.
 */
export class SyncNotifier extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        expires: Number(url.searchParams.get("expires")),
        namespace: url.searchParams.get("namespace"),
        device: url.searchParams.get("device"),
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/notify" && request.method === "POST") {
      const payload = await request.text();
      const event: SyncNotification = JSON.parse(payload);
      for (const socket of this.ctx.getWebSockets()) {
        try {
          const subscription = socket.deserializeAttachment();
          if (!subscription || subscription.expires <= Date.now()) {
            socket.close(4001, "Reconnect to authenticate");
            continue;
          }
          if (subscription.namespace === null) {
            if (cliReadPath(`/api/apps/${event.namespace}/sync/v3/state`))
              socket.send(payload);
          } else if (
            subscription.namespace === event.namespace &&
            subscription.device !== event.deviceId
          )
            socket.send("sync");
        } catch {
          try {
            socket.close(1011, "Send failed");
          } catch {
            /* Already closed. */
          }
        }
      }
      return new Response(null, { status: 204 });
    }

    return new Response("Not found", { status: 404 });
  }

  override webSocketMessage(
    _ws: WebSocket,
    _message: string | ArrayBuffer,
  ): void {
    // Keepalive "ping" is answered by setWebSocketAutoResponse without waking.
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      /* Already closed. */
    }
  }

  override webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      /* Already closed. */
    }
  }
}

/** Sends a non-blocking wake-up poke to the user's SyncNotifier DO if bound. */
export function notifySyncChange(
  env: Bindings,
  userId: string,
  event: Omit<SyncNotification, "type">,
): Promise<void> {
  if (!env.SYNC_NOTIFIER) return Promise.resolve();
  const stub = env.SYNC_NOTIFIER.get(env.SYNC_NOTIFIER.idFromName(userId));
  const payload: SyncNotification = { type: "sync", ...event };
  return stub
    .fetch("https://notifier/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    .then((res) => res.body?.cancel())
    .catch(() => undefined);
}
