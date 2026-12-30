import { SELF, env } from "cloudflare:test";
import { expect, it } from "vite-plus/test";
import worker from "../src/index";
import { signedIn } from "./accounts";

const base = "http://localhost:8792";
const extension = "chrome-extension://" + "a".repeat(32);
const call = (path: string, init: RequestInit) => SELF.fetch(base + path, init);

it("only opts a specific Arctic extension into the scoped data routes", async () => {
  const cookie = await signedIn(call, "http://localhost:5175");
  const headers = { Cookie: cookie, Origin: extension };
  const request = (path: string, method = "GET", extra = {}) =>
    worker.fetch(
      new Request(base + path, { method, headers: { ...headers, ...extra } }),
      { ...env, ARCTIC_EXTENSION_ORIGIN: extension },
    );
  const me = "/api/apps/arctic/me";
  expect((await call(me, { headers })).status).toBe(403);
  expect(
    (await request(me, "GET", { Origin: extension.replace("aa", "bb") }))
      .status,
  ).toBe(403);
  expect((await request(me)).status).toBe(200);
  expect((await request(me, "GET", { Cookie: "" })).status).toBe(401);
  for (const path of [
    "/api/auth/get-session",
    "/login",
    "/api/me",
    "/api/apps/arctic/devices",
    "/api/apps/reader/sync/v3/state",
    "/api/apps/spaced/sync/v3/state",
    "/api/apps/arctic-content/files",
    "/api/apps/arctic-content/sync/v3/push",
  ])
    expect((await request(path)).status, path).toBe(403);
  expect((await request("/api/arctic/page", "POST")).status).toBe(403);
  expect((await request("/api/auth/sign-out", "POST")).status).toBe(403);
  const file = "/api/apps/arctic-content/files/xxh64:0123456789abcdef";
  const preflight = await request(file, "OPTIONS", {
    "Access-Control-Request-Method": "PUT",
  });
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(extension);
  expect((await request(file, "DELETE")).status).toBe(403);
  expect((await request(file, "PUT")).status).toBe(409);
  const other = await signedIn(call, "http://localhost:5175");
  for (const ns of [
    "arctic",
    "arctic-annotations",
    "arctic-content",
    "arctic-reading",
  ]) {
    const sync = "/api/apps/" + ns + "/sync/v3/";
    const state = await request(sync + "state");
    const old = {
      "X-Sync-Scope": state.headers.get("X-Sync-Scope")!,
      Cookie: other,
    };
    for (const [path, method] of [
      [sync + "push", "POST"],
      [sync + "pull", "GET"],
      [sync + "pull-stream", "GET"],
      ...(ns === "arctic-content"
        ? [
            [file, "GET"],
            [file, "PUT"],
          ]
        : []),
    ])
      expect((await request(path!, method, old)).status, path).toBe(409);
  }
});
