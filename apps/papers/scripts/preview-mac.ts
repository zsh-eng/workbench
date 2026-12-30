// Personal Papers preview. The server has no route for Library.papers,
// Reading files or audit material. The native command only accepts PDF bytes.
import { homedir } from "node:os";
import { maxPDF, macPDF } from "./mac-pdf";
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";
const port = 4291;
const root = realpathSync(join(import.meta.dir, "site"));
const manifest = JSON.parse(readFileSync(join(import.meta.dir, "static.json"), "utf8")) as Record<
  string,
  string
>;
const version = manifest["index.html"];
const host = "localhost:" + port;
const url = "http://" + host + "/";
const marker = "X-Papers-Preview";
const launch = async () => {
  if (process.env.PAPERS_NO_OPEN !== "1") await Bun.spawn(["/usr/bin/open", url]).exited;
};
const running = await fetch(url + "manifest.webmanifest", {
  redirect: "error",
  cache: "no-store",
  signal: AbortSignal.timeout(1500),
}).catch(() => null);
if (running) {
  if (running.headers.get(marker) !== version)
    throw Error("Another server has this address. Close it before running Papers.");
  await launch();
  process.exit(0);
}
const headers: Record<string, string> = {
  "Cache-Control": "no-cache",
  "Cross-Origin-Resource-Policy": "same-origin",
  [marker]: version,
};
const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>();
for (const [name, digest] of Object.entries(manifest)) {
  const path = join(root, name);
  if (!path.startsWith(root + sep) || realpathSync(path) !== path || !lstatSync(path).isFile())
    throw Error("Missing or invalid app file.");
  const bytes = readFileSync(path);
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error(name + " no longer matches this preview.");
  if (name === "_headers") {
    for (const row of bytes.toString().split("\n")) {
      const pos = row.indexOf(":");
      if (pos > 0)
        headers[row.slice(0, pos).trim()] = row
          .slice(pos + 1)
          .trim()
          .replace("blob: https: wss:", "blob:");
    }
    continue;
  }
  const type = name.endsWith(".webmanifest")
    ? "application/manifest+json"
    : name.endsWith(".mjs") || name.endsWith(".js")
      ? "text/javascript"
      : Bun.file(path).type || "application/octet-stream";
  files.set("/" + name, { bytes, type });
}
Bun.serve({
  reusePort: false,
  hostname: "127.0.0.1",
  port,
  development: false,
  maxRequestBodySize: maxPDF,
  fetch(req) {
    if (req.headers.get("Host") !== host) return new Response("Invalid host", { status: 403 });
    if (new URL(req.url).pathname === "/api/local/pdf" && process.platform === "darwin") {
      return macPDF(
        req,
        "http://" + host,
        join(homedir(), "Downloads", "Papers PDFs"),
        (args) => Bun.spawn(args).exited,
      );
    }
    if (!["GET", "HEAD"].includes(req.method)) return new Response(null, { status: 405 });
    const path = new URL(req.url).pathname;
    const file = files.get(path === "/" ? "/index.html" : path);
    if (!file) return new Response(null, { status: 404 });
    return new Response(req.method === "HEAD" ? null : file.bytes, {
      headers: { ...headers, "Content-Type": file.type },
    });
  },
});
console.log("\nPapers is open at " + url + "\n");
console.log("The first time, drop Library.papers into the browser.");
console.log(
  "Look in Library settings for the offline status. Keep a separate backup of new notes.",
);
console.log("Leave this window open while using the preview. Press Control-C to stop it.\n");
await launch();
