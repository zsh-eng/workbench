import { Hono, type Context, type Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { createSyncHonoRoutes } from "@zsh-eng/local-sync/hono";
import { syncDeviceIdSchema } from "@zsh-eng/local-sync";
import { UAParser } from "ua-parser-js";
import { scheduled } from "./cleanup";
import { createAuth } from "./auth";
import {
  cliAuth,
  cliBatchReadPath,
  cliIdentity,
  cliReadPath,
  cliWritePath,
  devicePage,
} from "./cli-auth";
import { cliLinkPushProblem } from "./cli-links";
import { cliSpacedWriteProblem } from "./cli-spaced";
import { quotaError, type TrafficLimits } from "./quota";
import { accountUsage, recordUsage } from "./usage";
import { createFileRoutes } from "./files";
import { DamaiVault, damaiRoute } from "./damai";
import { loginPage } from "./login";
import { nativeAuth } from "./native-auth";
import { notifySyncChange, SyncNotifier } from "./notifier";
import { pageRoute, previewRoute } from "./preview";
import {
  isNamespace,
  NAMESPACES,
  RECORDS_ONLY,
  trustedOrigins,
  damaiOrigins,
  type AppEnv,
} from "./env";

const app = new Hono<AppEnv & { Bindings: TrafficLimits }>();
app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  const rejection = quotaError(c, error);
  if (rejection) return rejection;
  console.error(error);
  return c.text("Internal Server Error", 500);
});
app.use("*", async (c, next) => {
  if (c.env.MIGRATION_MODE === "closed" && c.req.path !== "/health") {
    c.header("Cache-Control", "no-store");
    return c.json({ error: "Migration verification in progress" }, 503);
  }
  // The development configuration must not run on a public host.
  if (
    c.env.LOCAL_DEVELOPMENT === "true" &&
    !["localhost", "127.0.0.1"].includes(new URL(c.req.url).hostname)
  )
    return c.json({ error: "Local service only" }, 403);
  const origin = c.req.header("Origin");
  // Extension consent grants access only to Arctic's account check, sync
  // and copy files. Never make this a sign-in, callback or preview origin.
  const origins = trustedOrigins(c.env);
  // A standalone Damai origin can check its account and sync with the
  // Damai API. Login runs at the API origin. No other namespaces are shared.
  const damai = c.req.path.startsWith("/api/damai/");
  if (damai || c.req.path === "/api/me") origins.push(...damaiOrigins(c.env));
  if (origin && origin === c.env.ARCTIC_EXTENSION_ORIGIN && /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) {
    const method = c.req.method === "OPTIONS" ? c.req.header("Access-Control-Request-Method") : c.req.method;
    const path = c.req.path;
    const allowed =
      (method === "GET" && path === "/api/apps/arctic/me") ||
      (method === "GET" && /^\/api\/apps\/arctic(?:-content|-reading|-annotations)?\/sync\/v3\/(state|pull|pull-stream)$/.test(path)) ||
      (method === "POST" && /^\/api\/apps\/arctic(?:-content|-reading|-annotations)?\/sync\/v3\/push$/.test(path)) ||
      ((method === "GET" || method === "PUT") && /^\/api\/apps\/arctic-content\/files\/xxh64:[a-f0-9]{16}$/.test(path));
    if (allowed) origins.push(origin);
  }
  if (origin && !origins.includes(origin))
    return c.json({ error: "Untrusted origin" }, 403);
  c.header("Cache-Control", "private, no-store");
  return cors({
    origin: origins,
    credentials: true,
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    // Cache the CORS permission only. Every request still checks the
    // browser session, account allowlist and vault epoch.
    maxAge: damai ? 600 : undefined,
    allowHeaders: damai
      ? ["Content-Type", "X-Damai-Hub"]
      : ["Content-Type", "X-Device-ID", "X-Sync-Scope"],
    exposeHeaders: ["X-Sync-Scope", "Content-Length", "Retry-After"],
  })(c, next);
});
app.on(["GET", "POST"], "/api/auth/*", (c) =>
  createAuth(c.env).handler(c.req.raw),
);
app.route("/api/arctic/auth", nativeAuth);
app.route("/api/cli", cliAuth);
app.get("/device", c => {
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Security-Policy", "frame-ancestors 'none'");
  return c.html(devicePage(c.env.LOCAL_DEVELOPMENT === "true"));
});
app.get("/login", (c) => {
  const returnTo =
    c.req.query("returnTo") ?? c.env.APP_ORIGINS.split(",")[0].trim();
  if (![...trustedOrigins(c.env), ...damaiOrigins(c.env)].includes(returnTo))
    return c.text("Invalid return origin", 400);
  return c.html(
    loginPage(returnTo, {
      local: c.env.LOCAL_DEVELOPMENT === "true",
      google: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(c.env.GITHUB_CLIENT_ID && c.env.GITHUB_CLIENT_SECRET),
    }),
  );
});
const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.header("Authorization")) {
    const identity = await cliIdentity(c);
    if (!identity) return c.json({ error: "Unauthorized" }, 401);
    const allowed =
      (c.req.method === "GET" && cliReadPath(c.req.path)) ||
      cliBatchReadPath(c.req.method, c.req.path) ||
      cliWritePath(c.req.method, c.req.path);
    if (!allowed) return c.json({ error: "Not allowed for a CLI credential" }, 403);
    c.set("cli", true);
    c.set("user", identity.user);
    c.set("session", { id: "cli", token: "", userId: identity.user.id, createdAt: new Date(0), updatedAt: new Date(0), expiresAt: identity.expiresAt });
    return next();
  }
  const { response: auth, headers } = await createAuth(c.env).api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  for (const cookie of headers.getSetCookie())
    c.header("Set-Cookie", cookie, { append: true });
  if (!auth) return c.json({ error: "Unauthorized" }, 401);
  c.set("user", auth.user);
  c.set("session", auth.session);
  await next();
});
app.get("/api/me", requireUser, (c) =>
  c.json({
    user: c.get("user"),
    userId: c.get("user").id,
    expiresAt: c.get("session").expiresAt,
  }),
);
app.all("/api/damai/:vault/*", requireUser, damaiRoute);
app.get("/api/usage", requireUser, accountUsage);
// First-party CLI releases validate discovery against the streams they
// understand. Advertise only namespaces that credential can actually read.
app.get("/api/namespaces", requireUser, c =>
  c.json({
    namespaces: c.get("cli")
      ? NAMESPACES.filter(name => cliReadPath(`/api/apps/${name}/sync/v3/state`))
      : NAMESPACES,
  }),
);
// CLI watchers receive the full hint for all of their namespaces.
app.get("/api/events", requireUser, (c) => {
  if (!c.get("cli")) return c.json({ error: "CLI credential required" }, 403);
  return connectNotifier(c);
});
// A saved link's preview, and a whole page for its text, for Arctic for the
// web (src/preview.ts).
app.post("/api/arctic/preview", requireUser, previewRoute);
app.post("/api/arctic/page", requireUser, pageRoute);
app.use("/api/apps/:namespace/*", requireUser, async (c, next) => {
  const namespace = c.req.param("namespace");
  if (!namespace || !isNamespace(namespace)) return c.json({ error: "Unknown app" }, 404);
  c.set("namespace", namespace);
  const userId = c.get("user").id;
  const readStream = () =>
    c.env.DATABASE.prepare(`SELECT epoch, EXISTS(
        SELECT 1 FROM sync_policy WHERE enabled=1 AND owner_id IS NOT sync_streams.user_id
      ) AS limited FROM sync_streams WHERE user_id=? AND namespace=?`)
      .bind(userId, namespace)
      .first<{ epoch: string; limited: number }>();
  let stream = await readStream();
  if (!stream) {
    await c.env.DATABASE.prepare(
      "INSERT OR IGNORE INTO sync_streams(user_id,namespace,epoch) VALUES(?,?,?)",
    )
      .bind(userId, namespace, crypto.randomUUID())
      .run();
    stream = await readStream();
  }
  const scope = {
    origin: new URL(c.env.BASE_URL).origin,
    userId,
    namespace,
    epoch: stream!.epoch,
  };
  c.set("scope", scope);
  c.header("X-Sync-Scope", JSON.stringify(scope));
  const expected = c.req.header("X-Sync-Scope");
  const syncOperation = /\/sync\/v3\/(push|pull|pull-stream)$/.test(c.req.path);
  const extensionFile = c.env.ARCTIC_EXTENSION_ORIGIN &&
    c.req.header("Origin") === c.env.ARCTIC_EXTENSION_ORIGIN && c.req.path.includes("/files/");
  if ((syncOperation || extensionFile || expected) && expected !== JSON.stringify(scope))
    return c.json({ error: "SYNC_SCOPE_CHANGED", scope }, 409);
  const batchRead = c.req.method === "POST" && c.req.path.endsWith("/files/batch");
  if (stream!.limited && c.req.method !== "GET" && !batchRead) {
    if (!c.env.WRITE_RATE) return c.json({ error: "Write limiter unavailable" }, 503);
    const allowed = await c.env.WRITE_RATE.limit({ key: userId });
    if (!allowed.success) {
      c.header("Retry-After", "60");
      return c.json({ error: "rate_limited" }, 429);
    }
  }
  // A CLI credential writes to `arctic` only to save links, in the phone's
  // exact records; any other write there is refused here, before the route.
  if (c.get("cli") && namespace === "arctic" && c.req.method !== "GET") {
    const problem = await cliLinkPushProblem(c);
    if (problem)
      return c.json({ error: `Not allowed for a CLI credential: ${problem}` }, 403);
  }
  // A CLI credential changes Spaced cards only through the records the app
  // writes for edits, suspensions and new cards, and uploads only images for
  // them; see cli-spaced.ts.
  if (
    c.get("cli") &&
    namespace === "spaced" &&
    c.req.method !== "GET" &&
    !cliBatchReadPath(c.req.method, c.req.path)
  ) {
    const problem = await cliSpacedWriteProblem(c);
    if (problem)
      return c.json({ error: `Not allowed for a CLI credential: ${problem}` }, 403);
  }
  const device = syncDeviceIdSchema.safeParse(c.req.header("X-Device-ID"));
  if (device.success) {
    const now = Date.now();
    await c.env.DATABASE.prepare(`INSERT INTO client_devices(user_id,namespace,client_id,user_agent,created_at,last_active_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(user_id,namespace,client_id) DO UPDATE SET last_active_at=excluded.last_active_at,user_agent=excluded.user_agent
      WHERE client_devices.last_active_at <= excluded.last_active_at - 60000`)
      .bind(
        userId,
        namespace,
        device.data,
        (c.req.header("User-Agent") ?? "").slice(0, 512),
        now,
        now,
      )
      .run();
  }
  await next();
});
// WebSockets cannot set X-Sync-Scope. Check the unique stream epoch
// against the authenticated account and app before upgrading.
app.get("/api/apps/:namespace/events", (c) => {
  if (!c.req.header("Origin") || c.get("cli"))
    return c.json({ error: "Browser session required" }, 403);
  if (c.req.query("epoch") !== c.get("scope").epoch)
    return c.json({ error: "SYNC_SCOPE_CHANGED" }, 409);
  const device = syncDeviceIdSchema.safeParse(c.req.query("device"));
  if (!device.success) return c.json({ error: "Invalid device" }, 400);
  return connectNotifier(c, { namespace: c.get("namespace"), device: device.data });
});

function connectNotifier(
  c: Context<AppEnv>,
  browser?: { namespace: string; device: string },
) {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    return c.json({ error: "Expected WebSocket upgrade" }, 426);
  if (!c.env.SYNC_NOTIFIER)
    return c.json({ error: "Realtime events are not enabled" }, 503);
  const stub = c.env.SYNC_NOTIFIER.get(
    c.env.SYNC_NOTIFIER.idFromName(c.get("user").id),
  );
  const url = new URL("https://notifier/connect");
  url.searchParams.set("expires", String(c.get("session").expiresAt.getTime()));
  if (browser) {
    url.searchParams.set("namespace", browser.namespace);
    url.searchParams.set("device", browser.device);
  }
  return stub.fetch(url.href, { headers: c.req.raw.headers });
}

app.get("/api/apps/:namespace/sync/v3/state", (c) => c.json(c.get("scope")));
// Notify connected watchers whenever a sync push commits accepted changes.
app.use("/api/apps/:namespace/sync/v3/push", async (c, next) => {
  await next();
  if (c.req.method !== "POST" || c.res.status !== 200 || !c.env.SYNC_NOTIFIER) {
    return;
  }
  let executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined;
  try {
    executionCtx = c.executionCtx;
  } catch {
    /* Synthetic Hono tests may omit ExecutionContext. */
  }
  const userId = c.get("user").id;
  const namespace = c.get("namespace");
  const deviceId = c.req.header("X-Device-ID") ?? undefined;
  const cloned = c.res.clone();
  const task = cloned
    .json()
    .then((body) => {
      const results = (
        body as {
          results?: { accepted?: boolean; winner?: { serverSeq?: number } }[];
        }
      )?.results;
      if (!Array.isArray(results) || !results.some((item) => item?.accepted)) {
        return;
      }
      let cursor: number | undefined;
      for (const item of results) {
        const seq = item?.winner?.serverSeq;
        if (typeof seq === "number" && (cursor === undefined || seq > cursor)) {
          cursor = seq;
        }
      }
      return notifySyncChange(c.env, userId, {
        namespace,
        cursor,
        deviceId,
      });
    })
    .catch(() => undefined);
  if (executionCtx) {
    executionCtx.waitUntil(task);
  } else {
    await task;
  }
});
app.route(
  "/api/apps/:namespace/sync/v3",
  createSyncHonoRoutes<AppEnv>({
    requireAuth: requireUser,
    getIdentity: (c) => ({
      userId: c.get("user").id,
      namespace: c.get("namespace"),
      deviceId: c.req.header("X-Device-ID"),
    }),
    beforePush: recordUsage,
    getDatabase: (c) => c.env.DATABASE,
  }),
);
app.get("/api/apps/:namespace/me", (c) =>
  c.json({
    user: c.get("user"),
    userId: c.get("user").id,
    expiresAt: c.get("session").expiresAt,
  }),
);
app.get("/api/apps/:namespace/sessions", async (c) => {
  const sessions = await createAuth(c.env).api.listSessions({
    headers: c.req.raw.headers,
  });
  return c.json({
    sessions: sessions.map((s) => ({
      id: s.id,
      ...agentInfo(s.userAgent),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      isCurrent: s.id === c.get("session").id,
    })),
  });
});
app.get("/api/apps/:namespace/devices", async (c) => {
  const rows = await c.env.DATABASE.prepare(
    "SELECT * FROM client_devices WHERE user_id=? AND namespace=? ORDER BY last_active_at DESC",
  )
    .bind(c.get("user").id, c.get("namespace"))
    .all<{
      client_id: string;
      user_agent: string;
      created_at: number;
      last_active_at: number;
    }>();
  return c.json({
    devices: rows.results.map((row) => ({
      id: row.client_id,
      clientId: row.client_id,
      deviceName: row.client_id.startsWith("arctic-chrome-") && c.get("namespace").startsWith("arctic") ? "Chrome extension" : null,
      browser: agentInfo(row.user_agent).browser.name,
      os: agentInfo(row.user_agent).os.name,
      deviceType: agentInfo(row.user_agent).deviceType,
      createdAt: new Date(row.created_at).toISOString(),
      lastActiveAt: new Date(row.last_active_at).toISOString(),
      isCurrent: row.client_id === c.req.header("X-Device-ID"),
    })),
  });
});
// Native Arctic keeps its media to itself: its namespaces sync records only.
// Article text that the web app reads lives in `arctic-content` (files.ts
// limits it).
const recordsOnly = async (c: Context<AppEnv>, next: Next) =>
  (RECORDS_ONLY as readonly string[]).includes(c.req.param("namespace") ?? "")
    ? c.json({ error: "Media sync is not enabled" }, 404)
    : next();
app.use("/api/apps/:namespace/files", recordsOnly);
app.use("/api/apps/:namespace/files/*", recordsOnly);
app.route("/api/apps/:namespace/files", createFileRoutes());
app.get("/health", (c) =>
  c.json({ ok: true, apps: NAMESPACES }),
);
function agentInfo(ua?: string | null) {
  const parsed = new UAParser(ua ?? "").getResult();
  return {
    browser: {
      name: parsed.browser.name ?? "Unknown",
      version: parsed.browser.version ?? "",
    },
    os: { name: parsed.os.name ?? "Unknown", version: parsed.os.version ?? "" },
    deviceType: parsed.device.type ?? "desktop",
  };
}
export { SyncNotifier, DamaiVault };
export default { fetch: app.fetch, scheduled };
