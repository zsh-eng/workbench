/// <reference types="bun" />
// Run the macOS Swift harness against the real loopback CLI hub in a new
// private directory. The proxy introduces faults only on this connection.
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveHub } from "../../scripts/hub";
import { HubStore } from "../../scripts/hub-db";
import { changeText, renameEntry, trashEntry } from "../../src/vault/records";

const root = mkdtempSync(join(tmpdir(), "damai-note-sync-"));
const home = join(root, "hub");
const tokenFile = join(root, "key");
writeFileSync(tokenFile, randomBytes(32).toString("hex"), { mode: 0o600 });
const fault = join(root, "fault");
writeFileSync(fault, "");
const hub = serveHub({
  home,
  port: 0,
  tokenFile,
  allowedOrigins: ["https://notes.damai.invalid"],
});
let lost = false;
let desktop = false;
let corrupt = false;
let redirected = false;
let leaked = false;
const proxy = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  development: false,
  async fetch(req) {
    const mode = readFileSync(fault, "utf8");
    const { pathname, search } = new URL(req.url);
    const changes = pathname === "/api/changes";
    if (pathname === "/redirected") {
      redirected = true;
      return Response.json({ id: hub.hub.id, label: "Redirected" });
    }
    if (mode === "redirect") return Response.redirect(new URL("/redirected", req.url).href, 307);
    if (mode === "wrong-hub") return Response.json({ id: crypto.randomUUID(), label: "Other" });
    if (changes && mode === "bad-cursor")
      return Response.json({ items: [], cursor: 1, more: false });
    if (changes && mode === "bad-item")
      return Response.json({ items: [{}], cursor: 1, more: false });
    if (changes && mode === "cursor-behind") return new Response(null, { status: 409 });
    if (changes && mode === "desktop" && !desktop) {
      const store = new HubStore(home);
      try {
        const row = store.find("Draft.md");
        const edit = await changeText(row.entry, row.entry.text + "→", "desktop");
        const rename = renameEntry(edit, "Desktop.md", "desktop");
        await store.commit(row, trashEntry(rename, true, "desktop"));
        desktop = true;
      } finally {
        store.close();
      }
    }
    const headers = new Headers(req.headers);
    headers.delete("host");
    const body =
      req.method === "POST" || req.method === "PUT" ? await req.arrayBuffer() : undefined;
    if (changes && body && new TextDecoder().decode(body).includes("syncedGeneration"))
      leaked = true;
    const reply = await fetch(hub.url + pathname + search, { method: req.method, headers, body });
    if (mode === "lost-post" && req.method === "POST" && reply.ok) {
      lost = true;
      return new Response(null, { status: 503 });
    }
    if (mode === "hold" && req.method === "POST" && reply.ok) {
      writeFileSync(join(root, "held"), "1");
      for (let i = 0; i < 1000 && readFileSync(fault, "utf8") === "hold"; i++) await Bun.sleep(10);
    }
    if (mode === "corrupt" && pathname.startsWith("/api/blob/") && reply.ok) {
      const data = new Uint8Array(await reply.arrayBuffer());
      data[0] ^= 1;
      corrupt = true;
      return new Response(data);
    }
    return reply;
  },
});
try {
  writeFileSync(join(root, "address"), "http://127.0.0.1:" + proxy.port);
  const child = Bun.spawn([process.argv[2], root], { stdout: "inherit", stderr: "inherit" });
  assert.equal(await child.exited, 0);
  assert.deepEqual(
    { lost, desktop, corrupt, redirected, leaked },
    {
      lost: true,
      desktop: true,
      corrupt: true,
      redirected: false,
      leaked: false,
    },
  );
  const check = new HubStore(home);
  try {
    assert.equal(check.all(true).length, 206);
    assert.equal(check.find("Desktop.md").entry.text, "←中🌒文→");
  } finally {
    check.close();
  }
} finally {
  await proxy.stop(true);
  await hub.stop();
  rmSync(root, { recursive: true, force: true });
}
