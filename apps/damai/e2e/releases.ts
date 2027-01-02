import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// The actual generated precache and two distinct worker scripts. Browser
// request interception cannot reliably see a service worker update fetch.
export async function releases(baseURL: string) {
  const worker = await readFile("dist-fixtures/sw.js", "utf8");
  let version = 1;
  const activated: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path.startsWith("/activated/")) {
      activated.push(path);
      res.end("ok");
    } else if (path === "/sw.js") {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "text/javascript");
      res.end(
        worker +
          '\nself.addEventListener("activate", e => e.waitUntil(fetch("/activated/' +
          version +
          '")));\n',
      );
    } else if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
      res.writeHead(404).end();
    } else {
      // Serve the same built assets as the rest of the suite on a private origin.
      void fetch(baseURL + path)
        .then(async (response) => {
          const bytes = Buffer.from(await response.arrayBuffer());
          res.writeHead(response.status, {
            "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
          });
          res.end(bytes);
        })
        .catch(() => res.writeHead(500).end());
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    publish() {
      version++;
    },
    activated,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
