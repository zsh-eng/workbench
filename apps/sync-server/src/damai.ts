import { DurableObject } from "cloudflare:workers";
import type { Context } from "hono";
import { damaiOrigins, type AppEnv, type Bindings } from "./env";

const jsonLimit = 2 * 1024 * 1024;
const messageLimit = 256 * 1024;
const blobLimit = 32 * 1024 * 1024;
const pageLimit = 100;

type Envelope = { id: string; data: string };

function encoded(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length % 4 === 0 &&
    value.length <= messageLimit &&
    /^[a-zA-Z0-9+/]+={0,2}$/.test(value)
  );
}

function envelope(item: unknown): item is Envelope {
  return (
    !!item &&
    typeof item === "object" &&
    "id" in item &&
    typeof item.id === "string" &&
    /^[A-Za-z0-9_-]{1,128}$/.test(item.id) &&
    "data" in item &&
    encoded(item.data)
  );
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

// Session and CORS checks run at the Worker boundary. The DO receives
// neither the browser cookie nor a caller-supplied user identity.
export async function damaiRoute(c: Context<AppEnv>) {
  const { DAMAI_VAULTS: vaults, DAMAI_USERS: users } = c.env;
  if (!vaults) return fail(503, "Hosted vaults are disabled");
  const origin = c.req.header("Origin");
  if (!origin || !damaiOrigins(c.env).includes(origin) || c.get("cli"))
    return fail(403, "Damai browser required");
  const user = c.get("user").id;
  // This opt-in pilot has separate retention and storage from the record
  // quota. Production admission must be explicit, including the owner.
  if (c.env.LOCAL_DEVELOPMENT !== "true" && !users?.split(",").some((id) => id.trim() === user))
    return fail(403, "Hosted vaults are not enabled for this account");
  const route =
    /^\/api\/damai\/([A-Za-z0-9_-]{1,100})\/(hub|key|changes|events|blob\/[a-f0-9]{64})$/.exec(
      c.req.path,
    );
  if (!route) return fail(404, "Unknown Damai endpoint");
  const [, name, resource] = route;
  const method = c.req.method;
  const write = method === "POST" || method === "PUT";
  if (write) {
    const length = Number(c.req.header("Content-Length"));
    if (!Number.isSafeInteger(length) || length <= 0 || c.req.header("Content-Encoding"))
      return fail(400, "Expected a known body length and no content encoding");
    if (length > (resource === "key" ? 4096 : resource === "changes" ? jsonLimit : blobLimit))
      return fail(413, "Payload too large");
  } else if (method !== "GET") return fail(405, "Unsupported method");

  const socket = resource === "events";
  if (socket && (method !== "GET" || c.req.header("Upgrade")?.toLowerCase() !== "websocket"))
    return fail(426, "WebSocket required");
  const id = vaults.idFromName(JSON.stringify(["damai", user, name]));
  const url = new URL("https://damai/" + resource);
  url.search = new URL(c.req.url).search;
  return vaults.get(id).fetch(url.href, {
    method,
    headers: {
      // Browsers cannot set custom headers on an upgrade. Only the public
      // stream epoch goes in the URL. The cookie already selected the DO.
      "X-Damai-Hub": (socket ? c.req.query("epoch") : c.req.header("X-Damai-Hub")) ?? "",
      ...(socket
        ? {
            Upgrade: "websocket",
            "X-Damai-Expires": String(
              Math.min(Date.now() + 300_000, c.get("session").expiresAt.getTime()),
            ),
          }
        : {}),
      "X-Damai-User": user,
    },
    body: write ? c.req.raw.body : undefined,
  });
}

class Collision extends Error {}

// One append-only stream per (account, vault). Ciphertext is opaque. Two
// devices that edit the same note offline publish *different* envelopes.
// The generic sync service's winning-record rule would discard one edit.
export class DamaiVault extends DurableObject<Bindings> {
  private sql: SqlStorage;
  private epoch: string;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS hub(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch TEXT NOT NULL, key_check TEXT
    );
    CREATE TABLE IF NOT EXISTS messages(
      seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL
    )`);
    this.sql.exec("INSERT OR IGNORE INTO hub(singleton,epoch) VALUES(1,?)", crypto.randomUUID());
    this.epoch = this.sql.exec<{ epoch: string }>("SELECT epoch FROM hub").one().epoch;
  }

  private head() {
    return this.sql
      .exec<{ head: number }>("SELECT coalesce(max(seq),0) AS head FROM messages")
      .one().head;
  }

  private keyCheck() {
    return this.sql.exec<{ key_check: string | null }>("SELECT key_check FROM hub").one().key_check;
  }

  override async fetch(request: Request) {
    const { pathname, searchParams } = new URL(request.url);
    const { method } = request;
    if (pathname === "/hub" && method === "GET") {
      return Response.json({
        id: this.epoch,
        label: "Damai",
        userId: request.headers.get("X-Damai-User"),
        head: this.head(),
        key: this.keyCheck() ?? undefined,
      });
    }
    if (request.headers.get("X-Damai-Hub") !== this.epoch)
      return fail(409, "The account or vault changed");
    if (pathname === "/events") {
      const expires = Number(request.headers.get("X-Damai-Expires"));
      if (!Number.isSafeInteger(expires) || expires <= Date.now()) return fail(401, "Expired");
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(expires);
      // Cover a commit between the client's last pull and this upgrade.
      server.send(JSON.stringify({ head: this.head() }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (pathname === "/key" && method === "PUT") {
      const body = await request.json<{ data?: unknown }>().catch(() => null);
      if (!encoded(body?.data)) return fail(400, "Expected an encrypted key check");
      // A concurrent first connection must verify the winning ciphertext
      // before publishing anything. Never replace a prior key check.
      this.sql.exec("UPDATE hub SET key_check=? WHERE key_check IS NULL", body.data);
      return Response.json({ data: this.keyCheck() });
    }
    if (method !== "GET" && !this.keyCheck()) return fail(409, "Set the vault key check first");
    if (pathname === "/changes") {
      if (method === "GET") return this.pull(searchParams.get("after"));
      if (method === "POST") {
        const body = await request.json<{ items?: unknown }>().catch(() => null);
        const items = body?.items;
        if (
          !Array.isArray(items) ||
          items.length === 0 ||
          items.length > pageLimit ||
          !items.every(envelope) ||
          new Set(items.map((row) => row.id)).size !== items.length
        )
          return fail(400, "Invalid batch");
        return this.push(items);
      }
    }
    if (pathname.startsWith("/blob/")) return this.blob(pathname.slice(6), request);
    return fail(405, "Unsupported method");
  }

  private pull(raw: string | null) {
    if (!raw || !/^(0|[1-9][0-9]*)$/.test(raw) || !Number.isSafeInteger(Number(raw)))
      return fail(400, "Invalid cursor");
    let cursor = Number(raw);
    const head = this.head();
    if (cursor > head) return fail(409, "Cursor ahead of vault");
    const items: Envelope[] = [];
    let bytes = 0;
    const rows = this.sql.exec<Envelope & { seq: number }>(
      "SELECT seq,id,data FROM messages WHERE seq>? ORDER BY seq LIMIT ?",
      cursor,
      pageLimit,
    );
    for (const { seq, id, data } of rows) {
      bytes += id.length + data.length + 20;
      if (bytes > jsonLimit) break;
      items.push({ id, data });
      cursor = seq;
    }
    return Response.json({ items, cursor, more: cursor < head });
  }

  // Hints carry no payload. Expiry is checked on every delivery, even
  // after hibernation. An expired socket can never read a new sequence.
  private notify(head: number) {
    const payload = JSON.stringify({ head });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const expires: unknown = ws.deserializeAttachment();
        if (typeof expires === "number" && expires > Date.now()) ws.send(payload);
        else ws.close(4001, "Reconnect to authenticate");
      } catch {
        // A closing peer cannot cause a committed append to fail.
      }
    }
  }

  override webSocketMessage(ws: WebSocket) {
    ws.close(1008, "Read only");
  }

  override webSocketClose(ws: WebSocket) {
    // A client can omit its close code. The resulting 1005 is reserved
    // and cannot be echoed onto the wire.
    ws.close(1000);
  }

  private push(items: Envelope[]) {
    let changed = false;
    try {
      this.ctx.storage.transactionSync(() => {
        for (const { id, data } of items) {
          const insert = this.sql.exec(
            "INSERT OR IGNORE INTO messages(id,data) VALUES(?,?)",
            id,
            data,
          );
          if (insert.rowsWritten) changed = true;
          else if (
            !this.sql.exec("SELECT 1 FROM messages WHERE id=? AND data=?", id, data).next().value
          )
            throw new Collision();
        }
      });
    } catch (error) {
      if (error instanceof Collision) return fail(409, "Envelope ID already in use");
      throw error;
    }
    const head = this.head();
    if (changed) this.notify(head);
    return Response.json({ ok: true, head });
  }

  private async blob(digest: string, request: Request) {
    // Keep ciphertext out of the generic file catalogue. Include both the
    // authenticated DO identity and its epoch to isolate resets.
    const key = "damai/" + this.ctx.id.toString() + "/" + this.epoch + "/" + digest;
    if (request.method === "GET") {
      const file = await this.env.FILES.get(key);
      if (!file) return fail(404, "Unknown blob");
      return new Response(file.body, {
        headers: {
          "Content-Length": String(file.size),
          "Content-Type": "application/octet-stream",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (request.method !== "PUT" || !request.body) return fail(405, "Unsupported method");
    // R2 verifies SHA-256 while streaming, before publishing the object.
    // A replay cannot change its bytes even if the prior response was lost.
    try {
      await this.env.FILES.put(key, request.body, { sha256: digest });
    } catch (error) {
      if (error instanceof Error && /checksum|digest/i.test(error.message))
        return fail(400, "Blob digest mismatch");
      throw error;
    }
    return Response.json({ ok: true });
  }
}
