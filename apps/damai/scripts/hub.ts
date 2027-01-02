import { timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { AgentHub } from "./agent-hub";
import { checkPrivate, HubStore, maxAsset, maxPush, Problem } from "./hub-db";

export interface HubOptions {
  home: string;
  port?: number;
  staticRoot?: string;
  allowedOrigins?: string[];
  tokenFile?: string;
  apiOnly?: boolean;
  proxyOrigin?: string;
}

const allowedHeaders = ["authorization", "content-type", "x-damai", "x-damai-hub"];
const blobPath = /^\/api\/blob\/([a-f0-9]{64})$/;
const forbidden = () => new Problem(403, "Access denied.");

function pairing(options: HubOptions, root: string) {
  const origins = new Set(options.allowedOrigins);
  if (!options.tokenFile && !origins.size) return;
  if (!options.tokenFile || !origins.size)
    throw new Problem(400, "Pairing requires both --token-file and --allow-origin.");
  for (const value of origins) {
    if (value.includes("*") || !URL.canParse(value))
      throw new Problem(400, "Invalid pairing origin.");
    const url = new URL(value);
    if (
      url.origin !== value ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
    )
      throw new Problem(400, "Allow only exact HTTPS or loopback origins.");
  }
  checkPrivate(options.tokenFile);
  if (
    realpathSync(options.tokenFile).startsWith(root + sep) ||
    lstatSync(options.tokenFile).size > 512
  )
    throw new Problem(400, "Choose a private token file outside the static app.");
  const token = readFileSync(options.tokenFile, "utf8").trim();
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(token))
    throw new Problem(400, "Expected a random token of at least 32 characters.");
  const expected = Bun.SHA256.hash("Bearer " + token);
  return { origins, valid: (auth: string) => timingSafeEqual(Bun.SHA256.hash(auth), expected) };
}

async function bytes(req: Request, limit: number) {
  if (Number(req.headers.get("content-length")) > limit)
    throw new Problem(413, "Request too large.");
  // Bun also limits incoming HTTP bodies before they reach the handler.
  const data = new Uint8Array(await req.arrayBuffer());
  if (data.byteLength > limit) throw new Problem(413, "Request too large.");
  return data;
}
async function json(req: Request, limit: number): Promise<unknown> {
  const data = await bytes(req, limit);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    throw new Problem(400, "Expected UTF-8 JSON.");
  }
}

function staticApp(req: Request, root: string, url: URL) {
  if (req.method !== "GET" && req.method !== "HEAD") throw forbidden();
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    throw forbidden();
  }
  if (path === "/") path = "/index.html";
  if (path.includes("\\") || path.includes("\0") || path.split("/").some((p) => p.startsWith(".")))
    throw forbidden();
  const file = join(root, path);
  if (
    !file.startsWith(root + sep) ||
    !existsSync(file) ||
    realpathSync(file) !== file ||
    !lstatSync(file).isFile() ||
    lstatSync(file).nlink !== 1
  )
    throw new Problem(404, "App file not found.");
  const data = Bun.file(file);
  return new Response(req.method === "HEAD" ? null : data, {
    headers: {
      "Content-Type": data.type || "application/octet-stream",
      "Cache-Control": "no-cache",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "base-uri 'none'; frame-ancestors 'none'; object-src 'none'",
    },
  });
}

export function serveHub(options: HubOptions) {
  const path = resolve(options.staticRoot ?? join(import.meta.dir, "../dist"));
  if (existsSync(path) && !lstatSync(path).isDirectory())
    throw new Problem(400, "Expected a static app directory.");
  const root = existsSync(path) ? realpathSync(path) : path;
  const pair = pairing(options, root);
  if (options.apiOnly && !pair)
    throw new Problem(400, "API-only service requires a pairing key and an allowed origin.");
  const proxy =
    options.proxyOrigin && URL.canParse(options.proxyOrigin)
      ? new URL(options.proxyOrigin)
      : undefined;
  if (
    options.proxyOrigin !== undefined &&
    (!options.apiOnly ||
      proxy?.protocol !== "https:" ||
      proxy.origin !== options.proxyOrigin ||
      proxy.host.includes("*"))
  )
    throw new Problem(400, "Use an exact HTTPS --proxy-origin with --api-only.");
  const store = new HubStore(options.home, root);

  const agents = new AgentHub();
  let tail = Promise.resolve();
  const server = Bun.serve({
    reusePort: false,
    hostname: "127.0.0.1",
    port: options.port ?? 4277,
    development: false,
    maxRequestBodySize: maxAsset,
    idleTimeout: 60,
    async fetch(req, server) {
      const headers = new Headers({
        "Cache-Control": "no-store",
        Vary: "Origin",
        "X-Content-Type-Options": "nosniff",
      });
      const reply = (value: unknown, status = 200) => Response.json(value, { status, headers });
      try {
        const url = new URL(req.url);
        const host = req.headers.get("host");
        if (
          host !== "127.0.0.1:" + server.port &&
          host !== "localhost:" + server.port &&
          host !== proxy?.host
        )
          throw forbidden();
        const path = url.pathname;
        if (!path.startsWith("/api/")) {
          if (options.apiOnly) throw forbidden();
          return staticApp(req, root, url);
        }
        const origin = req.headers.get("origin");
        const auth = req.headers.get("authorization");
        if (
          pair &&
          origin &&
          pair.origins.has(origin) &&
          (auth || req.method === "OPTIONS" || origin !== "http://" + host)
        ) {
          headers.set("Access-Control-Allow-Origin", origin);
          if (req.method === "OPTIONS") {
            const requested = (req.headers.get("access-control-request-headers") ?? "")
              .toLowerCase()
              .split(",")
              .map((h) => h.trim());
            if (
              !["GET", "PUT", "POST"].includes(
                req.headers.get("access-control-request-method") ?? "",
              ) ||
              !requested.includes("authorization") ||
              requested.some((h) => !allowedHeaders.includes(h))
            )
              throw forbidden();
            headers.set("Access-Control-Allow-Methods", "GET, PUT, POST");
            headers.set("Access-Control-Allow-Headers", allowedHeaders.join(", "));
            return new Response(null, { status: 204, headers });
          }
          if (!auth || !pair.valid(auth)) throw forbidden();
        } else if (
          options.apiOnly ||
          auth ||
          req.headers.get("x-damai") !== "1" ||
          req.headers.get("sec-fetch-site") !== "same-origin" ||
          (origin !== null && origin !== "http://" + host)
        )
          throw forbidden();

        if (path === "/api/hub" && req.method === "GET") return reply(store.hub);
        if (req.headers.get("x-damai-hub") !== store.hub.id)
          throw new Problem(409, "Hub identity changed. Reconnect explicitly.");
        if (!options.apiOnly && path === "/api/presence" && req.method === "GET")
          return reply(await agents.read(url.searchParams.get("after"), req.signal));
        if (path === "/api/config") {
          if (req.method === "GET") return reply(store.config());
          if (req.method === "PUT") return reply(store.configure(await json(req, 65536)));
        }
        if (path === "/api/changes") {
          if (req.method === "GET") {
            const after = url.searchParams.get("after") ?? "0";
            if (!/^\d+$/.test(after)) throw new Problem(400, "Invalid cursor.");
            if (agents.available) {
              headers.set("X-Damai-Presence", "1");
              headers.set("Access-Control-Expose-Headers", "X-Damai-Presence");
            }
            return reply(store.changes(Number(after)));
          }
          if (req.method === "POST") {
            const body = await json(req, maxPush);
            if (!body || typeof body !== "object" || !("items" in body))
              throw new Problem(400, "Missing entries.");
            const work = tail.then(() => store.merge(body.items));
            tail = work.catch(() => {});
            await work;
            return reply({ ok: true });
          }
        }
        const digest = blobPath.exec(path)?.[1];
        if (digest) {
          if (req.method === "GET") {
            headers.set("Content-Type", "application/octet-stream");
            return new Response(store.blob(digest), { headers });
          }
          if (req.method === "PUT") {
            store.putBlob(digest, await bytes(req, maxAsset));
            return reply({ ok: true });
          }
        }
        throw new Problem(404, "Unknown route.");
      } catch (e) {
        const problem = e instanceof Problem ? e : new Problem(500, "Hub request failed.");
        return reply({ error: problem.message }, problem.status);
      }
    },
  });
  const presence = !options.apiOnly && server.port ? agents.listen(store, server.port) : false;
  return {
    presence,
    url: "http://127.0.0.1:" + server.port,
    hub: store.hub,
    async stop() {
      agents.stop();
      await server.stop(true);
      await tail;
      store.close();
    },
  };
}
