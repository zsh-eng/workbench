// Run only against a disposable, booted simulator. The test origin is
// ephemeral and accepts only local traffic. There is no sync endpoint.
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const [simulator] = Bun.argv.slice(2);
if (!simulator || !/^[0-9A-F-]{36}$/i.test(simulator))
  throw Error("Pass the disposable simulator UDID");
const build = await Bun.build({
  target: "browser",
  entrypoints: ["safari.ts", "worker.ts"].map((p) => join(import.meta.dir, p)),
});
if (!build.success) throw new AggregateError(build.logs);
const assets = new Map(
  build.outputs.map((file) => [file.path.split("/").at(-1), file]),
);
let finish: (result: unknown) => void;
const output = new Promise((resolve) => {
  finish = resolve;
});
const path = "/" + crypto.randomUUID() + "/";
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  maxRequestBodySize: 8192,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.origin !== server.url.origin || !url.pathname.startsWith(path))
      return new Response(null, { status: 404 });
    const leaf = url.pathname.slice(path.length);
    if (leaf === "result" && req.method === "POST") {
      finish(await req.json());
      return new Response(null, { status: 204 });
    }
    if (!leaf)
      return new Response(
        '<!doctype html><meta name="viewport" content="width=device-width"><body>Opening worker<script type="module" src="./safari.js"></script>',
        { headers: { "Content-Type": "text/html" } },
      );
    const asset = assets.get(leaf);
    return asset
      ? new Response(asset, { headers: { "Content-Type": "text/javascript" } })
      : new Response(null, { status: 404 });
  },
});
const timer = setTimeout(
  () => finish({ error: "Timed out waiting for Safari" }),
  150_000,
);
try {
  execFileSync("xcrun", [
    "simctl",
    "openurl",
    simulator,
    new URL(path, server.url).href,
  ]);
  const result = await output;
  console.log(JSON.stringify(result));
  if (
    !(
      result &&
      typeof result === "object" &&
      "rows" in result &&
      result.rows === 100001
    )
  )
    process.exitCode = 1;
} finally {
  clearTimeout(timer);
  server.stop(true);
}
