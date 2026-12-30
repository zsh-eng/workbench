// This launcher serves only the checked web build. It never opens a hub,
// user-selected folder, CLI distribution or additional files in the package.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

const port = 4292;
const host = "localhost:" + port;
const url = "http://" + host + "/";
const marker = "X-Damai-Preview";
const manifest = readFileSync(join(import.meta.dir, "static.json"), "utf8");
const version = new Bun.SHA256()
  .update(readFileSync(import.meta.path))
  .update(manifest)
  .digest("hex");
const headers = {
  [marker]: version,
  "Cache-Control": "no-cache",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": [
    "default-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "frame-src blob:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' blob: http://127.0.0.1:* http://localhost:*",
  ].join("; "),
};
const root = join(realpathSync(import.meta.dir), "dist");
const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>();
for (const [name, hash] of Object.entries(JSON.parse(manifest))) {
  const path = join(root, name);
  if (!path.startsWith(root + sep) || realpathSync(path) !== path || !lstatSync(path).isFile())
    throw Error("Missing or invalid app file.");
  const bytes = readFileSync(path);
  if (Bun.SHA256.hash(bytes, "hex") !== hash)
    throw Error(name + " no longer matches this preview.");
  const type = name.endsWith(".webmanifest")
    ? "application/manifest+json"
    : Bun.file(path).type || "application/octet-stream";
  files.set("/" + name, { bytes, type });
}

function serve(hostname: string) {
  return Bun.serve({
    hostname,
    port,
    development: false,
    reusePort: false,
    maxRequestBodySize: 1024,
    fetch(req) {
      if (req.headers.get("Host") !== host) return new Response(null, { status: 403 });
      if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405 });
      const path = new URL(req.url).pathname;
      const file = files.get(path === "/" ? "/index.html" : path);
      if (!file) return new Response(null, { status: 404 });
      return new Response(req.method === "HEAD" ? null : file.bytes, {
        headers: { ...headers, "Content-Type": file.type },
      });
    },
  });
}

async function matches(address: string) {
  const response = await fetch("http://" + address + ":" + port + "/manifest.webmanifest", {
    headers: { Host: host },
    method: "HEAD",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(1500),
  }).catch(() => null);
  return response?.ok && response.headers.get(marker) === version;
}

// Browsers can choose either address for localhost. Never open another app
// or an older version if just one of the two loopback ports is occupied.
const servers: ReturnType<typeof serve>[] = [];
try {
  servers.push(serve("127.0.0.1"));
  servers.push(serve("::1"));
} catch {
  await Promise.all(servers.map((server) => server.stop(true)));
  const existing = await Promise.all([matches("127.0.0.1"), matches("[::1]")]);
  if (!existing.every(Boolean)) {
    console.error(
      "Damai needs localhost:4292. Close the other server or earlier preview and try again.",
    );
    process.exit(1);
  }
  console.log("This Damai preview is already running.");
}
console.log("\nDamai  " + url);
if (servers.length === 2) {
  console.log("Leave this window open. Press Control-C to stop the preview.");
  console.log("Back up your notes in Settings → Vaults → Export ZIP.\n");
}
if (process.env.DAMAI_NO_OPEN !== "1") await Bun.spawn(["/usr/bin/open", url]).exited;
