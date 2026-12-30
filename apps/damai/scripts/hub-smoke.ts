// Synthetic integration only. Run via bun run heavy bun apps/damai/scripts/hub-smoke.ts.
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Vault } from "../src/vault/store";
import type { Sync } from "../src/vault/sync";
import { serveHub } from "./hub";

type Client = Pick<typeof import("idb"), "openDB"> &
  typeof import("../src/vault/records") &
  typeof import("../src/vault/store") &
  typeof import("../src/vault/sync") & { db: Vault; sync: Sync; pass: () => Promise<unknown> };

process.umask(0o077);
delete process.env.DEBUG;
delete process.env.PWDEBUG;
const folder = mkdtempSync(join(tmpdir(), "damai-probe-"));
const staticRoot = join(folder, "site");
const tokenFile = join(folder, "key");
const token = randomBytes(32).toString("hex");
const servers: ReturnType<typeof serveHub>[] = [];
try {
  const { build } = await import("vite");
  const root = resolve(import.meta.dir, "..");
  const entry = join(root, "src/hubProbe.ts");
  await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "silent",
    envFile: false,
    plugins: [
      {
        name: "hub-probe",
        resolveId(id) {
          return id === entry ? entry : null;
        },
        load(id) {
          if (id === entry)
            return (
              'import * as records from "./vault/records";import {Vault} from "./vault/store";' +
              'import {Sync,exchange} from "./vault/sync";import {openDB} from "idb";' +
              "window.probe={...records,Vault,Sync,exchange,openDB};"
            );
        },
      },
    ],
    build: {
      target: "es2023",
      outDir: staticRoot,
      rollupOptions: { input: entry, output: { entryFileNames: "probe.js" } },
    },
  });
  writeFileSync(join(staticRoot, "index.html"), '<script type="module" src="/probe.js"></script>');
  writeFileSync(tokenFile, token, { mode: 0o600 });
  const second = serveHub({ home: join(folder, "second"), port: 0, staticRoot });
  servers.push(second);
  const first = serveHub({
    home: join(folder, "first"),
    port: 0,
    staticRoot,
    tokenFile,
    allowedOrigins: [second.url],
  });
  servers.push(first);
  const { chromium, webkit } = await import("@playwright/test");
  const profiles = [
    [chromium, false],
    [webkit, false],
    [webkit, true],
  ] as const;
  for (const [index, [engine, ephemeral]] of profiles.entries()) {
    const profile = ephemeral ? "private" : "persistent";
    const name = engine.name() + "-" + profile;
    // The server persists across runs. A new digest forces this profile to
    // exercise both the local file write and the second replica's download.
    const bytes = [1, 2, index + 3];
    const browser = ephemeral
      ? await engine.launch({ headless: true })
      : await engine.launchPersistentContext(join(folder, name), { headless: true });
    const errors: string[] = [];
    try {
      const a = await browser.newPage(),
        b = await browser.newPage();
      for (const [page, origin] of [
        [a, first.url],
        [b, second.url],
      ] as const) {
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(origin);
        await page.evaluate(
          async ({ address, key }) => {
            const h = (window as unknown as { probe: Client }).probe;
            h.db = await h.Vault.open("test");
            h.sync = new h.Sync(h.db);
            const { hub, pair } = await h.sync.check(address, key);
            await h.sync.attach({ hub, pair });
            const generation = (await h.db.binding())!.generation;
            h.pass = () => h.exchange(h.db, generation, pair, new AbortController().signal);
            h.sync.destroy();
            // The installed app precaches Loro. Warm it explicitly in this script-only page.
            await h.changeText(h.newNote("warm.md", "", h.db.actor), "warm", h.db.actor);
          },
          { address: first.url, key: page === a ? "" : token },
        );
      }
      const { id, assetId } = await a.evaluate(
        async ({ name, data }) => {
          const h = (window as unknown as { probe: Client }).probe;
          const item = h.newNote(name + ".md", "middle", h.db.actor);
          const bytes = new Uint8Array(data),
            digest = await h.sha(bytes.buffer);
          const asset = h.newAsset(
            name + ".bin",
            { digest, size: bytes.length, type: "application/octet-stream" },
            h.db.actor,
          );
          await h.db.commit([item, asset], { files: new Map([[digest, new Blob([bytes])]]) });
          await h.pass();
          return { id: item.id, assetId: asset.id };
        },
        { name, data: bytes },
      );
      const pass = () => (window as unknown as { probe: Client }).probe.pass();
      await b.evaluate(pass);
      for (const page of [a, b]) {
        await page.context().setOffline(true);
        const pending = await page.evaluate(
          async ({ id, left }) => {
            const h = (window as unknown as { probe: Client }).probe;
            const e = h.db.entries.get(id)!;
            await h.db.commit([
              await h.changeText(e, left ? "left " + e.text : e.text + " right", h.db.actor),
            ]);
            try {
              await h.pass();
              return -1;
            } catch {
              return h.db.count();
            }
          },
          { id, left: page === a },
        );
        assert.equal(pending, 1);
        await page.context().setOffline(false);
      }
      for (let i = 0; i < 2; i++) await Promise.all([a.evaluate(pass), b.evaluate(pass)]);
      const storage: string[] = [];
      for (const page of [a, b]) {
        // Playwright's WebKit offline mode also breaks arrayBuffer() on
        // plain in-memory Blobs. Reject HTTP while checking local bytes.
        let requests = 0;
        await page.route(/^https?:\/\//, (route) => {
          requests++;
          return route.abort("internetdisconnected");
        });
        const { format, ...state } = await page.evaluate(
          async ({ id, assetId }) => {
            const h = (window as unknown as { probe: Client }).probe;
            h.db.close();
            const db = await h.Vault.open("test");
            const { digest } = db.entries.get(assetId)!.asset!;
            const bytes = await (await db.object(digest))!.arrayBuffer();
            // Inspect the actual IDB representation separately from the Vault
            // adapter, which always exposes a Blob to callers.
            const raw = await h.openDB("damai.v1.test");
            const stored: unknown = await raw.get("objects", digest);
            raw.close();
            const pending = await db.count();
            db.close();
            return {
              format:
                stored instanceof Blob
                  ? "Blob"
                  : stored instanceof ArrayBuffer
                    ? "ArrayBuffer"
                    : "unexpected",
              text: db.entries.get(id)?.text,
              pending,
              asset: [...new Uint8Array(bytes)],
            };
          },
          { id, assetId },
        );
        assert.equal(requests, 0);
        assert.notEqual(format, "unexpected");
        storage.push(format);
        assert.deepEqual(state, { text: "left middle right", pending: 0, asset: bytes });
      }
      assert.deepEqual(errors, []);
      console.log(
        JSON.stringify({ engine: engine.name(), profile, storage, replicas: 2, verified: true }),
      );
    } finally {
      await browser.close();
    }
  }
} catch (error) {
  const reason =
    error instanceof Error
      ? error.message.replaceAll(token, "[redacted]").slice(0, 400)
      : "Unknown failure";
  console.error(JSON.stringify({ error: "Hub browser check failed.", reason }));
  process.exitCode = 1;
} finally {
  for (const server of servers) await server.stop();
  rmSync(folder, { recursive: true, force: true });
}
