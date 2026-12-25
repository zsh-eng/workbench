import { Hono } from "hono";
import { DatabaseSync } from "node:sqlite";
import { expect, onTestFinished } from "vite-plus/test";
import type { SyncPushChange } from "@zsh-eng/local-sync";
import {
  createSyncHonoRoutes,
  NAMESPACED_SYNC_D1_SCHEMA_SQL,
} from "@zsh-eng/local-sync/hono";
import { sqliteD1 } from "./sqlite-d1";

export const ORIGIN = "https://sync.test";
const BASE = `${ORIGIN}/api/apps/library`;

/**
 * A namespaced host like apps/sync-server: the scope on every response, a
 * changed scope refused with 409 before the sync routes, and the package's
 * routes and SQL on SQLite. `held` delays the full pull's request (a pull
 * stream without `prefix`) until `release`.
 */
export function host(userId = "user") {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(NAMESPACED_SYNC_D1_SCHEMA_SQL);
  onTestFinished(() => sqlite.close());
  const { database } = sqliteD1(sqlite);
  let epoch = "one";
  const scope = () =>
    JSON.stringify({
      origin: ORIGIN,
      userId,
      namespace: "library",
      epoch,
    });
  const requests: string[] = [];
  const app = new Hono()
    .use("/api/apps/library/*", async (c, next) => {
      const url = new URL(c.req.url);
      requests.push(
        url.pathname.slice(BASE.length - ORIGIN.length) +
          (url.searchParams.has("prefix") ? "?prefix" : ""),
      );
      const current = scope();
      const sent = c.req.header("X-Sync-Scope");
      if (
        /\/sync\/v3\/(push|pull|pull-stream)$/.test(c.req.path) &&
        sent !== current
      )
        return c.json({ error: "SYNC_SCOPE_CHANGED" }, 409, {
          "X-Sync-Scope": current,
        });
      await next();
      // After the route: a streamed Response does not carry earlier headers.
      c.res.headers.set("X-Sync-Scope", current);
    })
    .get("/api/apps/library/sync/v3/state", (c) =>
      c.body(scope(), 200, { "Content-Type": "application/json" }),
    )
    .route(
      "/api/apps/library/sync/v3",
      createSyncHonoRoutes({
        requireAuth: (_, next) => next(),
        getIdentity: (c) => ({
          userId,
          namespace: "library",
          deviceId: c.req.header("X-Device-ID"),
        }),
        getDatabase: () => database,
      }),
    );
  let release = () => {};
  let held: Promise<void> | undefined;
  return {
    requests,
    hold() {
      held = new Promise((resolve) => (release = resolve));
    },
    release: () => release(),
    resetEpoch() {
      epoch = "two";
    },
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const url = String(input instanceof Request ? input.url : input);
      if (held && url.includes("/pull-stream?") && !url.includes("prefix="))
        await held;
      return app.request(url, init);
    },
    /** Another device's writes, straight to the server. */
    async push(changes: SyncPushChange[]) {
      const response = await app.request(`${BASE}/sync/v3/push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "phone",
          "X-Sync-Scope": scope(),
        },
        body: JSON.stringify({ changes }),
      });
      expect(response.status).toBe(200);
    },
  };
}
