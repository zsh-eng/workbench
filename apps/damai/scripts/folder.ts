// Run from Workbench with bun apps/damai/scripts/folder.ts --root /absolute/path.
import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { parseArgs } from "node:util";
import { FolderError, maxAsset } from "./folder-files";
import { FolderStore } from "./folder-store";

const denied = () => new FolderError(403, "Access denied.");
const missing = () => new FolderError(404, "Not found.");
function app(root: string, req: Request, url: URL) {
  if (!["GET", "HEAD"].includes(req.method)) throw denied();
  if ((url.pathname === "/" && url.search !== "?folder=1") || url.pathname === "/index.html")
    return Response.redirect(url.origin + "/?folder=1", 302);
  let name: string;
  try {
    name = decodeURIComponent(url.pathname);
  } catch {
    throw denied();
  }
  if (name.includes("\\") || name.includes("\0") || name.split("/").some((p) => p.startsWith(".")))
    throw denied();
  const file = join(root, name === "/" ? "/index.html" : name);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (
    !stat?.isFile() ||
    stat.nlink !== 1 ||
    realpathSync(file) !== file ||
    !file.startsWith(root + sep)
  )
    throw missing();
  const data = Bun.file(file);
  return new Response(req.method === "HEAD" ? null : data, {
    headers: {
      "Content-Type": data.type || "application/octet-stream",
      "Cache-Control": "no-cache",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-DNS-Prefetch-Control": "off",
      // Send the same policy with dedicated worker scripts. Local fonts,
      // the formatter and the PDF renderer never need third-party access.
      "Content-Security-Policy": [
        "default-src 'self'",
        "connect-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self' data:",
        "img-src 'self' blob: data:",
        "media-src 'self' blob:",
        "worker-src 'self' blob:",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "frame-src 'none'",
        "object-src 'none'",
        "form-action 'none'",
      ].join("; "),
    },
  });
}
export function serveFolder(options: { root: string; port?: number; staticRoot?: string }) {
  const site = realpathSync(options.staticRoot ?? join(import.meta.dir, "../dist"));
  const root = realpathSync(options.root);
  if (
    !lstatSync(join(site, "index.html")).isFile() ||
    root === site ||
    site.startsWith(root + sep) ||
    root.startsWith(site + sep)
  )
    throw new FolderError(400, "Choose a folder separate from the Damai build.");
  const store = new FolderStore(options.root);
  // Bind access to this launch. A loopback client can forge Fetch Metadata
  // but cannot discover the secret through the static site or discovery API.
  const access = crypto.randomUUID();
  function start() {
    return Bun.serve({
      hostname: "127.0.0.1",
      port: options.port ?? 4278,
      reusePort: false,
      development: false,
      maxRequestBodySize: maxAsset,
      idleTimeout: 60,
      async fetch(req, server) {
        const headers = {
          "Cache-Control": "no-store",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Content-Type-Options": "nosniff",
        };
        const reply = (body: unknown, status = 200) => Response.json(body, { headers, status });
        try {
          const url = new URL(req.url);
          const host = req.headers.get("host");
          if (host !== "127.0.0.1:" + server.port && host !== "localhost:" + server.port)
            throw denied();
          if (!url.pathname.startsWith("/api/")) {
            if (decodeURIComponent(url.pathname) !== url.pathname) throw denied();
            return app(site, req, url);
          }
          const origin = req.headers.get("origin");
          if (
            req.headers.get("x-damai") !== "1" ||
            req.headers.get("x-damai-access") !== access ||
            req.headers.get("sec-fetch-site") !== "same-origin" ||
            (origin !== null && origin !== "http://" + host)
          )
            throw denied();
          const path = url.pathname;
          if (path === "/api/folder" && req.method === "GET") return reply(store.folder);
          if (
            req.headers.get("x-damai-folder") !== store.folder.id ||
            req.headers.get("x-damai-epoch") !== store.folder.epoch
          )
            throw new FolderError(409, "Folder or session changed. Reopen this folder.");
          if (path === "/api/folder/changes" && req.method === "GET") {
            const after = url.searchParams.get("after") ?? "0";
            if (!/^\d+$/.test(after)) throw new FolderError(400, "Invalid cursor.");
            return reply(store.changes(Number(after), url.searchParams.get("rescan") === "1"));
          }
          if (path === "/api/folder/commit" && req.method === "POST") {
            let input: unknown;
            try {
              input = JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(await req.arrayBuffer()),
              );
            } catch {
              throw new FolderError(400, "Expected UTF-8 JSON.");
            }
            return reply(await store.commit(input));
          }
          const hash = /^\/api\/folder\/blob\/([0-9a-f]{64})$/.exec(path)?.[1];
          if (hash && req.method === "GET")
            return new Response(store.blob(hash), {
              headers: { ...headers, "Content-Type": "application/octet-stream" },
            });
          if (hash && req.method === "PUT") {
            store.putBlob(hash, new Uint8Array(await req.arrayBuffer()));
            return reply({ ok: true });
          }
          throw missing();
        } catch (error) {
          const problem =
            error instanceof FolderError
              ? error
              : new FolderError(500, "Could not access the folder.");
          return reply({ error: problem.message }, problem.status);
        }
      },
    });
  }
  try {
    const server = start();
    const url = "http://127.0.0.1:" + server.port;
    return {
      url,
      access,
      launchURL: url + "/?folder=1#access=" + access,
      folder: store.folder,
      async stop() {
        await server.stop(true);
        store.close();
      },
    };
  } catch (e) {
    store.close();
    throw e;
  }
}
const choose = `try
  return POSIX path of (choose folder with prompt "Open a folder in Damai. Edits will be saved directly in this folder.")
on error number -128
  return ""
end try`;

function launch() {
  if (process.platform !== "darwin") throw new Error("Open Folder requires macOS.");
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      root: { type: "string" },
      port: { type: "string", default: "4278" },
      open: { type: "boolean" },
    },
  });
  if (values.root === "" || !/^\d+$/.test(values.port) || Number(values.port) > 65535)
    throw new Error("Usage: bun run damai:folder [--root DIR] [--port 4278] [--open]");
  let root = values.root;
  if (root === undefined) {
    const picked = spawnSync("/usr/bin/osascript", ["-e", choose], { encoding: "utf8" });
    if (picked.status !== 0)
      throw new Error("Could not open the folder picker. Specify --root DIR.");
    root = picked.stdout.replace(/\n$/, "");
    if (!root) return;
  }
  const server = serveFolder({ root, port: Number(values.port) });
  const opened = values.open && spawnSync("/usr/bin/open", [server.launchURL]).status === 0;
  console.log(
    JSON.stringify({
      url: opened ? server.url + "/?folder=1" : server.launchURL,
      folder: server.folder.label,
    }),
  );
  if (!opened) console.error("Open the private URL above in your browser. Do not share it.");
  process.once("SIGINT", () => server.stop());
  process.once("SIGTERM", () => server.stop());
}
if (import.meta.main) {
  try {
    launch();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Failed to open folder.");
    process.exitCode = 1;
  }
}
