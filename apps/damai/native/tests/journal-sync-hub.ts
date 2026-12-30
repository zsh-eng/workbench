/// <reference types="bun" />
// Loopback only. JournalSyncTests launches this in a fresh synthetic directory.
import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { serveJournal } from "../../scripts/journal-hub";

if (basename(process.cwd()) !== process.env.DAMAI_TEST_FIXTURE || existsSync("hub"))
  throw Error("Use the native Journal test harness.");
const hub = serveJournal({
  home: "hub",
  tokenFile: "key",
  allowedOrigins: ["https://journal.damai.invalid"],
  port: 0,
});
const proxy = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  development: false,
  async fetch(req) {
    const { pathname, search } = new URL(req.url);
    const mode = readFileSync("fault", "utf8");
    const method = req.method;
    let action = method;
    if (pathname === "/api/journal") action = "hello";
    if (pathname.endsWith("/changes"))
      action = search.includes("before") ? "before" : search.includes("after") ? "after" : "newest";
    appendFileSync("calls", action + "\n");
    if (mode === "redirect") return Response.redirect(hub.url + pathname, 307);
    if (mode === "identity") return Response.json({ id: crypto.randomUUID(), version: 3 });
    if (mode === "legacy" && action === "hello") return Response.json({ id: hub.id, version: 2 });
    if (mode === "oversize") return new Response("!".repeat(1025));
    if (mode === "stop-" + action) return new Response(null, { status: 503 });
    if (mode === "auth" && action === "GET") return new Response("No access", { status: 403 });
    const headers = new Headers(req.headers);
    headers.delete("host");
    const reply = await fetch(hub.url + pathname + search, {
      method,
      headers,
      body: method === "POST" || method === "PUT" ? await req.arrayBuffer() : undefined,
    });
    if (reply.ok && mode === "hold-" + action) {
      writeFileSync("held", "1");
      for (let i = 0; i < 1000 && existsSync("held"); i++) await Bun.sleep(5);
    }
    if (reply.ok && mode === "fork" && action === "POST") {
      // Simulate restoring an earlier same-ID SQLite snapshot and replaying
      // its last record at the original sequence, with a fresh receipt.
      const db = new Database("hub/journal.sqlite");
      db.exec(
        "UPDATE events SET receipt=lower(hex(randomblob(16))) WHERE seq=(SELECT max(seq) FROM events)",
      );
      db.close();
    }
    if (reply.ok && mode === "lost-" + action) return new Response(null, { status: 503 });
    if (reply.ok && mode === "damaged" && action === "GET") {
      const data = new Uint8Array(await reply.arrayBuffer());
      data[0] ^= 1;
      return new Response(data);
    }
    if (reply.ok && mode === "regress" && action === "after")
      return Response.json({ ...(await reply.json()), history: "0" });
    if (reply.ok && mode === "malformed" && action === "newest")
      return Response.json({ ...(await reply.json()), more: "yes" });
    if (reply.ok && mode === "bad-parent" && action === "newest") {
      const body = await reply.json();
      body.events.at(-1).clock = 0;
      return Response.json(body);
    }
    return reply;
  },
});
console.log(
  JSON.stringify({ direct: hub.url, proxy: "http://127.0.0.1:" + proxy.port, id: hub.id }),
);
process.once("SIGTERM", async () => {
  await proxy.stop(true);
  await hub.stop();
});
