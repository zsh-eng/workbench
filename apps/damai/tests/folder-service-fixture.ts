import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveFolder } from "../scripts/folder";
import { FolderFiles, digest } from "../scripts/folder-files";
import { FolderStore } from "../scripts/folder-store";
import { newAsset, newNote } from "../src/vault/records";
import type { Entry } from "../src/vault/types";

type Row = Entry & { revision: string };
type Page = ReturnType<FolderStore["changes"]>;
const parent = mkdtempSync(join(tmpdir(), "damai-folder-probe-"));
const root = join(parent, "root"),
  site = join(parent, "site");
const file = (name: string) => join(root, name);
const seedNote = (path: string, text = "ok") => newNote(path, text, "fixture");
const read = (path: string) => readFileSync(file(path), "utf8");
const stale = (e: unknown) => e instanceof Error && "status" in e && e.status === 409;
const scenario = Bun.argv[2];

async function http() {
  const outside = join(parent, "outside");
  mkdirSync(outside);
  mkdirSync(site);
  writeFileSync(join(site, "index.html"), "Synthetic app");
  writeFileSync(join(outside, "private.txt"), "never expose");
  symlinkSync(outside, join(site, "link"));
  symlinkSync(outside, file("elsewhere"));
  linkSync(join(outside, "private.txt"), file("hard.md"));
  for (const name of [".git", "node_modules", "__pycache__", ".obsidian"]) {
    mkdirSync(file(name));
    writeFileSync(file(name + "/private.md"), "never expose");
  }
  mkdirSync(file("Notes"));
  writeFileSync(file("Notes/A.md"), "\ufeff☕\r\ncoffee\n", { mode: 0o640 });
  writeFileSync(file("Bad.md"), new Uint8Array([255, 254]));
  writeFileSync(file("Binary.md"), new Uint8Array([0, 64]));
  chmodSync(file("Notes/A.md"), 0o640);
  const s = serveFolder({ root, port: 0, staticRoot: site });
  try {
    const local = { "X-Damai-Access": s.access, "X-Damai": "1", "Sec-Fetch-Site": "same-origin" };
    const headers = { ...local, "X-Damai-Epoch": s.folder.epoch, "X-Damai-Folder": s.folder.id };
    const api = s.url + "/api/folder";
    const get = (path: string) => fetch(api + path, { headers });
    const pull = async (after = 0, rescan = true) =>
      (await (await get("/changes?after=" + after + (rescan ? "&rescan=1" : ""))).json()) as Page;
    const post = (entry: Entry, revision: string | null, status = 200) =>
      fetch(api + "/commit", {
        headers,
        method: "POST",
        body: JSON.stringify({ entry, revision }),
      }).then(async (r) => {
        const data = await r.json();
        assert.equal(r.status, status, JSON.stringify(data));
        return data as Row;
      });
    const app = await fetch(s.url);
    assert.equal(app.url, s.url + "/?folder=1");
    assert.equal(await app.text(), "Synthetic app");
    assert.equal((await fetch(s.url + "/link/private.txt")).status, 404);
    assert.equal((await fetch(s.url + "/Notes/A.md")).status, 404);
    assert.equal((await fetch(api)).status, 403);
    assert.equal(
      (await fetch(api, { headers: { ...local, "X-Damai-Access": "wrong" } })).status,
      403,
    );
    assert.equal((await fetch(s.url + "/index.html?vault=sample")).url, s.url + "/?folder=1");
    assert.match(app.headers.get("Content-Security-Policy") ?? "", /connect-src 'self'/);
    assert.equal(s.launchURL.split("#")[0], app.url);
    assert.equal(
      (await fetch(api, { headers: { ...local, Origin: "https://example.org" } })).status,
      403,
    );
    assert.equal(
      (await fetch(api, { headers: { ...local, "Sec-Fetch-Site": "cross-site" } })).status,
      403,
    );
    assert.deepEqual(await (await fetch(api, { headers: local })).json(), s.folder);
    assert.equal((await fetch(api + "/changes", { headers: local })).status, 409);
    assert.equal(
      (await fetch(api + "/changes", { headers: { ...headers, "X-Damai-Epoch": "old" } })).status,
      409,
    );
    assert.equal(
      (await fetch(api + "/changes", { headers: { ...headers, "X-Damai-Folder": "other" } }))
        .status,
      409,
    );
    assert.equal((await get("/changes?after=-1")).status, 400);
    const first = await pull();
    assert.ok(first.reset);
    assert.deepEqual(first.folders, []);
    assert.equal(first.items.length, 1);
    assert.ok(first.skipped >= 4);
    mkdirSync(file("Empty/Nested"), { recursive: true });
    mkdirSync(file("Empty/Sibling/.hidden"), { recursive: true });
    const newDirs = await pull(first.cursor);
    assert.deepEqual(newDirs.folders, ["Empty/Nested", "Empty/Sibling"]);
    assert.deepEqual(newDirs.items, []);
    assert.ok(newDirs.cursor > first.cursor);
    assert.equal((await pull(newDirs.cursor)).folders, undefined);
    const filled = await post(seedNote("Empty/Nested/New.md"), null);
    const withFile = await pull(newDirs.cursor, false);
    assert.deepEqual(withFile.folders, ["Empty/Sibling"]);
    assert.deepEqual(withFile.items, [filled]);
    await post({ ...filled, deleted: true }, filled.revision);
    const emptied = await pull(withFile.cursor, false);
    assert.deepEqual(emptied.folders, newDirs.folders);
    renameSync(file("Empty/Nested"), file("Empty/Renamed"));
    const movedDir = await pull(emptied.cursor);
    assert.deepEqual(movedDir.items, []);
    assert.deepEqual(movedDir.folders, ["Empty/Renamed", "Empty/Sibling"]);
    rmSync(file("Empty"), { recursive: true });
    const emptyAgain = await pull(movedDir.cursor);
    assert.ok(emptyAgain.cursor > movedDir.cursor);
    assert.deepEqual(emptyAgain.items, []);
    assert.deepEqual(emptyAgain.folders, []);
    const [row] = first.items;
    assert.equal(row.text, "☕\ncoffee\n");
    assert.equal(row.snapshot, undefined);
    for (const path of [
      "../victim.md",
      "..\\victim.md",
      "/tmp/other.md",
      "x//y.md",
      ".git/config.md",
      "x/.hidden.md",
      "NODE_MODULES/x.md",
      "a/../../escape.md",
      "x\0y.md",
      "bad\ud800.md",
    ]) {
      await post({ ...seedNote("valid.md"), path }, null, 400);
    }
    await post(seedNote("elsewhere/new.md"), null, 409);
    await post(seedNote("hard.md"), null, 409);
    await post(seedNote("Notes/A.md"), null, 409);
    assert.deepEqual(readdirSync(outside), ["private.txt"]);
    assert.equal(readFileSync(join(outside, "private.txt"), "utf8"), "never expose");
    const saved = await post({ ...row, text: "☕\ntea\n" }, row.revision);
    assert.equal(read(row.path), "\ufeff☕\r\ntea\n");
    assert.equal(statSync(file(row.path)).mode & 0o777, 0o640);
    await post(row, row.revision, 409);
    writeFileSync(file(row.path), "externally edited");
    await post(saved, saved.revision, 409);
    assert.equal(read(row.path), "externally edited");
    // Verify the watcher path without a forced rescan.
    const until = Date.now() + 4500;
    let changed = await pull(emptyAgain.cursor, false);
    while (!changed.items.some((r) => r.text === "externally edited") && Date.now() < until) {
      await Bun.sleep(40);
      changed = await pull(emptyAgain.cursor, false);
    }
    assert.equal(changed.items[0].text, "externally edited");
    assert.equal(changed.items[0].id, row.id);
    const external = changed.items[0];
    const moved = await post({ ...external, path: "Moved/B.md" }, external.revision);
    assert.equal(read(moved.path), external.text);
    const trashed = await post({ ...moved, deleted: true }, moved.revision);
    assert.equal(read(".damai-trash/" + moved.id + "/" + moved.path), external.text);
    const replacement = await post(seedNote(moved.path, "replacement"), null);
    await post({ ...trashed, deleted: false }, trashed.revision, 409);
    assert.equal(read(moved.path), replacement.text);
    const restored = await post(
      { ...trashed, deleted: false, path: "restored.md" },
      trashed.revision,
    );
    assert.equal(read("restored.md"), external.text);
    unlinkSync(file("restored.md"));
    const removal = (await pull(changed.cursor)).items.find((i) => i.id === restored.id);
    assert.equal(removal?.revision, "missing");
    assert.equal(removal?.deleted, true);
    const bytes = Uint8Array.of(0, 2, 5, 255),
      hash = digest(bytes),
      path = api + "/blob/" + hash;
    const upload = (body: Uint8Array<ArrayBuffer>) => fetch(path, { method: "PUT", body, headers });
    assert.equal((await upload(Uint8Array.of(0))).status, 400);
    assert.equal((await upload(bytes)).status, 200);
    const asset = newAsset(
      "docs/blob.bin",
      { digest: hash, type: "application/octet-stream", size: bytes.length },
      "probe",
    );
    const created = await post(asset, null);
    assert.deepEqual(readFileSync(file(asset.path)), Buffer.from(bytes));
    const download = await fetch(path, { headers });
    assert.equal(download.headers.get("content-type"), "application/octet-stream");
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
    const renamed = await post({ ...created, path: "Moved/blob.bin" }, created.revision);
    assert.deepEqual(readFileSync(file(renamed.path)), Buffer.from(bytes));
    writeFileSync(file(renamed.path), "changed");
    assert.equal((await fetch(path, { headers })).status, 404);
    mkdirSync(file("Legacy "));
    writeFileSync(file("Legacy /A.md"), "original");
    const legacy = (await pull()).items.find((item) => item.path === "Legacy /A.md");
    assert.ok(legacy);
    await post({ ...legacy, text: "edited" }, legacy.revision);
    assert.equal(read("Legacy /A.md"), "edited");
    assert(!existsSync(file("Legacy/A.md")));
  } finally {
    await s.stop();
  }
}

async function race() {
  // Inject an edit after the revision read but before the Darwin swap.
  const files = new FolderFiles(root);
  try {
    writeFileSync(file("a.md"), "base");
    const before = files.read("a.md", 64);
    writeFileSync(file("a.md"), "concurrent");
    assert.throws(() => files.write("a.md", Buffer.from("from client"), before), stale);
    assert.equal(read("a.md"), "concurrent");
    assert.deepEqual(readdirSync(root), ["a.md"]);
    const same = files.read("a.md", 64);
    renameSync(file("a.md"), file("moved.md"));
    writeFileSync(file("a.md"), "concurrent");
    assert.throws(() => files.write("a.md", Buffer.from("from client"), same), stale);
    assert.equal(read("a.md"), "concurrent");
    assert.equal(read("moved.md"), "concurrent");
    // The replacement has the same visible Markdown but a different inode.
    assert.throws(() => files.move("a.md", ".damai-trash/hidden.md", same), stale);
    assert.equal(read("a.md"), "concurrent");
    const orig = files.read("a.md", 64);
    writeFileSync(file("a.md"), "\ufeffconcurrent");
    assert.throws(() => files.move("a.md", "moved-again.md", orig), stale);
    assert.equal(read("a.md"), "\ufeffconcurrent");
  } finally {
    files.close();
  }
  const store = new FolderStore(root);
  try {
    const [base] = store.changes(0).items;
    const unchanged = await store.commit({ entry: base, revision: base.revision });
    assert.equal(base.revision, unchanged.revision);
    chmodSync(file(base.path), 0o400);
    await assert.rejects(
      store.commit({ entry: { ...base, text: "readonly" }, revision: base.revision }),
      /read-only/,
    );
    chmodSync(file(base.path), 0o600);
    const race = await Promise.allSettled(
      ["a", "b"].map((text) => store.commit({ entry: { ...base, text }, revision: base.revision })),
    );
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(race.filter((r) => r.status === "rejected" && stale(r.reason)).length, 1);
    // A rename followed by a replacement in the same polling window must
    // keep the renamed note's identity and allocate a fresh replacement.
    const same = store.changes(0).items.find((r) => r.id === base.id)!;
    renameSync(file(same.path), file("renamed.md"));
    writeFileSync(file(same.path), "not the old note");
    const replaced = store.changes(0, true).items;
    assert.equal(replaced.find((r) => r.id === base.id)?.path, "renamed.md");
    assert.notEqual(replaced.find((r) => r.path === same.path)?.id, base.id);
    const created = await store.commit({ entry: seedNote("sub/test.md"), revision: null });
    renameSync(file("sub"), join(parent, "external"));
    symlinkSync(join(parent, "external"), file("sub"));
    await assert.rejects(
      store.commit({ entry: { ...created, text: "unsafe" }, revision: created.revision }),
      stale,
    );
    await assert.rejects(store.commit({ entry: seedNote("sub/new.md"), revision: null }), stale);
    assert.equal(readFileSync(join(parent, "external/test.md"), "utf8"), "ok");
    assert.deepEqual(readdirSync(join(parent, "external")), ["test.md"]);
    assert.ok(!store.changes(0, true).items.some((r) => r.path.startsWith("sub/")));
    renameSync(root, join(parent, "old"));
    mkdirSync(root);
    assert.throws(() => store.changes(0), stale);
  } finally {
    store.close();
  }
}

async function windowReset() {
  const store = new FolderStore(root);
  try {
    const start = store.changes(0);
    for (let i = 0; i < 2049; i++) writeFileSync(file(i + ".md"), "note");
    const after = store.changes(start.cursor, true);
    assert.ok(after.reset);
    assert.equal(after.items.length, 2049);
    assert.equal(store.changes(start.cursor + 1).items.length, 2048);
    const first = after.items[0];
    unlinkSync(file(first.path));
    const missing = store.changes(after.cursor, true);
    assert.equal(missing.items.length, 1);
    assert.equal(missing.items[0].revision, "missing");
    writeFileSync(file(first.path), "re-added");
    const again = store.changes(after.cursor, true);
    assert.equal(again.items.length, 2);
    assert.equal(again.items.find((r) => r.id === first.id)?.revision, "missing");
    assert.equal(again.items.find((r) => r.id !== first.id)?.text, "re-added");
  } finally {
    store.close();
  }
}

// Replay two independent readers with a disk oracle. Every turn compares one
// incremental replica to the oracle and the real tree. The other may lag.
async function schedule(seed: number) {
  let rng = seed;
  const next = (n: number) => ((rng = (Math.imul(1664525, rng) + 1013904223) >>> 0) >>> 8) % n;
  const dir = file(String(seed));
  mkdirSync(dir);
  const path = (name: string) => join(dir, name);
  const model = new Map<string, string>();
  const clients = [0, 1].map(() => ({ cursor: 0, rows: new Map<string, Row>() }));
  let store = new FolderStore(dir);
  function check(client: (typeof clients)[number]) {
    const page = store.changes(client.cursor, true);
    if (page.reset) client.rows.clear();
    for (const row of page.items) {
      if (row.revision === "missing") client.rows.delete(row.id);
      else client.rows.set(row.id, row);
    }
    client.cursor = page.cursor;
    const live = [...client.rows.values()].filter((r) => !r.deleted);
    assert.equal(live.length, model.size);
    assert.deepEqual(new Map(live.map((r) => [r.path, r.text])), model);
    assert.deepEqual(
      readdirSync(dir)
        .filter((p) => !p.startsWith("."))
        .sort(),
      [...model.keys()].sort(),
    );
    for (const [key, value] of model) assert.equal(readFileSync(path(key), "utf8"), value);
    assert.deepEqual(store.changes(client.cursor, true).items, []);
  }
  try {
    for (let step = 0; step < 64; step++) {
      const client = clients[next(2)];
      const name = "f" + next(6) + ".md";
      const other = "f" + next(6) + ".md";
      const text = next(2) ? "茶 " + next(25) : "😀\n" + next(25);
      const cached = [...client.rows.values()].find((r) => r.path === name && !r.deleted);
      const op = next(9);
      if (op === 0 && model.has(name)) {
        unlinkSync(path(name));
        model.delete(name);
      } else if (op === 1 && model.has(name) && !model.has(other)) {
        renameSync(path(name), path(other));
        model.set(other, model.get(name)!);
        model.delete(name);
      } else if (op === 2 || op === 3) {
        writeFileSync(path(name), text);
        model.set(name, text);
      } else if (op === 4) {
        const old = store.folder;
        store.close();
        store = new FolderStore(dir);
        assert.equal(old.id, store.folder.id);
        assert.notEqual(old.epoch, store.folder.epoch);
        for (const c of clients) {
          c.cursor = 0;
          c.rows.clear();
        }
      } else {
        const target = cached
          ? {
              ...cached,
              deleted: op === 5,
              path: op === 6 ? other : name,
              text: op === 5 || op === 6 ? cached.text : text,
            }
          : seedNote(name, text);
        const staleContent = cached ? model.get(name) !== cached.text : model.has(name);
        try {
          const saved = await store.commit({ entry: target, revision: cached?.revision ?? null });
          assert.ok(!staleContent);
          if (saved.deleted || name !== saved.path) model.delete(name);
          if (!saved.deleted) model.set(saved.path, saved.text);
        } catch (error) {
          if (!stale(error)) throw error;
        }
      }
      check(client);
    }
    clients.forEach(check);
  } finally {
    store.close();
  }
}
try {
  mkdirSync(root);
  if (scenario === "http") await http();
  else if (scenario === "race") await race();
  else if (scenario === "window") await windowReset();
  else if (scenario === "dst") {
    const start = Number(process.env.DAMAI_FOLDER_SEED ?? 0);
    const cases = Number(
      process.env.DAMAI_FOLDER_CASES ?? (process.env.DAMAI_FOLDER_SEED ? 1 : 12),
    );
    for (let seed = start; seed < start + cases; seed++) {
      try {
        await schedule(seed);
      } catch (error) {
        console.error("DAMAI_FOLDER_SEED=" + seed);
        throw error;
      }
    }
  } else throw Error("Unknown fixture");
  console.log("passed " + scenario);
} finally {
  rmSync(parent, { recursive: true, force: true });
}
