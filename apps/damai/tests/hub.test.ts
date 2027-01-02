import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";
import { changeText, newAsset, newNote, renameEntry, trashEntry } from "../src/vault/records";
import type { Changes, Entry, Hub } from "../src/vault/types";

const app = fileURLToPath(new URL("../", import.meta.url));
const origin = "http://127.0.0.1:5298";
const local = { "X-Damai": "1", "Sec-Fetch-Site": "same-origin" };
const cliPath = join(app, "scripts/cli.ts");
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");

function temporary() {
  const root = mkdtempSync(join(tmpdir(), "damai-hub-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function command(home: string, args: string[], status = 0, stdin?: string) {
  const result = spawnSync("bun", [cliPath, ...args, "--home", home], {
    encoding: "utf8",
    input: stdin,
    timeout: 10000,
  });
  expect(result.status, result.stderr).toBe(status);
  return JSON.parse(status ? result.stderr : result.stdout);
}

// Vitest runs on Node. Exercise the actual Bun HTTP server, SQLite journal
// and CLI processes together against fresh, synthetic vaults.
async function server(paired = false, apiOnly = false) {
  const root = temporary(),
    home = join(root, "private"),
    site = join(root, "dist");
  mkdirSync(site);
  writeFileSync(join(site, "index.html"), "Synthetic shell");
  const token = randomBytes(32).toString("hex");
  const tokenFile = join(root, "pair-token");
  writeFileSync(tokenFile, token, { mode: 0o600 });
  symlinkSync(tokenFile, join(site, "outside.txt"));
  const args = apiOnly
    ? [
        cliPath,
        "serve",
        "--api-only",
        "--proxy-origin",
        "https://mac.test",
        "--home",
        home,
        "--port",
        "0",
        "--allow-origin",
        origin,
        "--token-file",
        tokenFile,
      ]
    : paired
      ? [
          "-e",
          'import {serveHub} from "./scripts/hub";' +
            "const s=serveHub(JSON.parse(process.env.DAMAI_FIXTURE));" +
            'console.log(JSON.stringify({hub:s.hub,url:s.url}));process.once("SIGTERM",()=>s.stop());',
        ]
      : [cliPath, "serve", "--home", home, "--port", "0"];
  const child = spawn("bun", args, {
    cwd: app,
    env: {
      ...process.env,
      DAMAI_FIXTURE: JSON.stringify({
        home,
        port: 0,
        allowedOrigins: [origin],
        tokenFile,
        staticRoot: site,
      }),
    },
  });
  let diagnostics = "";
  child.stderr.on("data", (buf: Buffer) => {
    diagnostics += buf.toString();
  });
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      const timeout = setTimeout(() => child.kill("SIGKILL"), 2000);
      try {
        await exited;
      } finally {
        clearTimeout(timeout);
      }
    }
    expect(diagnostics.includes(token)).toBe(false);
  });
  const ready = await new Promise<string>((resolve, reject) => {
    child.stdout.once("data", (buf: Buffer) => resolve(buf.toString()));
    child.once("exit", () => reject(Error("Server exited. " + diagnostics)));
    child.once("error", reject);
  });
  expect(ready.includes(token)).toBe(false);
  const { url, hub } = JSON.parse(ready) as { url: string; hub: Hub };
  const pinned = { ...local, "X-Damai-Hub": hub.id };
  function call(
    path: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = pinned,
  ) {
    const data =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body));
    return new Promise<{ status: number; data: Buffer; allowed?: string; json: () => unknown }>(
      (resolve, reject) => {
        const req = request(
          url + path,
          {
            method,
            headers: { ...headers, ...(data ? { "Content-Length": String(data.length) } : {}) },
          },
          (response) => {
            const parts: Buffer[] = [];
            response.on("data", (chunk: Buffer) => parts.push(chunk));
            response.on("end", () => {
              const data = Buffer.concat(parts);
              resolve({
                status: response.statusCode!,
                data,
                allowed: response.headers["access-control-allow-origin"],
                json: () => JSON.parse(data.toString()),
              });
            });
            response.on("error", reject);
          },
        );
        req.on("error", reject);
        req.end(data);
      },
    );
  }
  const push = (items: Entry[]) => call("/api/changes", "POST", { items });
  const pull = async (after = 0) => {
    const reply = await call("/api/changes?after=" + after);
    expect(reply.status).toBe(200);
    return reply.json() as Changes;
  };
  return { url, hub, home, token, call, push, pull };
}

it("serves only loopback hosts, checked browser fetches and pinned hub identities", async () => {
  const { url, hub, call, home } = await server();
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect((await call("/api/hub", "GET", undefined, local)).json()).toEqual(hub);
  expect(
    (await call("/api/hub", "GET", undefined, { ...local, Host: "localhost:" + new URL(url).port }))
      .status,
  ).toBe(200);
  for (const headers of [
    {},
    { "X-Damai": "1" },
    { ...local, Host: "other.example" },
    { ...local, Origin: "https://other.example" },
    { ...local, "Sec-Fetch-Site": "cross-site" },
  ]) {
    const denied = await call("/api/hub", "GET", undefined, headers as Record<string, string>);
    expect(denied.status).toBe(403);
    expect(denied.allowed).toBeUndefined();
  }
  expect((await call("/api/changes", "GET", undefined, local)).status).toBe(409);
  expect(
    (await call("/api/changes", "POST", { items: [] }, { ...local, "X-Damai-Hub": "other" }))
      .status,
  ).toBe(409);
  expect((await call("/api/changes?after=-1")).status).toBe(400);
  expect((await call("/api/changes?after=1")).status).toBe(409);
  expect(command(home, ["list"]).hub).toEqual(hub);
  expect(command(join(temporary(), "fresh"), ["list"]).hub.id).not.toBe(hub.id);
  expect(statSync(home).mode & 0o077).toBe(0);
  for (const name of readdirSync(home)) expect(statSync(join(home, name)).mode & 0o077).toBe(0);
});

it("pairs only an explicit origin and secret, never exposing the secret or serving linked files", async () => {
  const { call, token, hub } = await server(true);
  expect((await call("/")).data.toString()).toBe("Synthetic shell");
  expect((await call("/outside.txt")).status).toBe(404);
  expect((await call("/%2e%2e%2fpair-token")).status).toBe(403);
  const preflight = {
    Origin: origin,
    "Access-Control-Request-Method": "GET",
    "Access-Control-Request-Headers": "authorization, x-damai-hub",
  };
  const pre = await call("/api/hub", "OPTIONS", undefined, preflight);
  expect([pre.status, pre.allowed]).toEqual([204, origin]);
  const auth = { Origin: origin, Authorization: "Bearer " + token };
  const paired = await call("/api/hub", "GET", undefined, auth);
  expect(paired.allowed).toBe(origin);
  expect(paired.json()).toEqual(hub);
  expect(
    (await call("/api/changes", "GET", undefined, { ...auth, "X-Damai-Hub": hub.id })).status,
  ).toBe(200);
  for (const headers of [
    { ...auth, Origin: "https://unknown.example" },
    { ...auth, Authorization: "Bearer incorrect" },
    { Origin: origin },
  ]) {
    const denied = await call("/api/hub", "GET", undefined, headers as Record<string, string>);
    expect(denied.status).toBe(403);
    expect(denied.data.toString().includes(token)).toBe(false);
  }
});

it("rejects tokenless loopback requests and never serves static files or presence on the private API", async () => {
  const { call, token, hub } = await server(true, true);
  const headers = {
    Origin: origin,
    Authorization: "Bearer " + token,
    "X-Damai-Hub": hub.id,
    "X-Damai": "1",
  };
  for (const path of [
    "/",
    "/index.html",
    "/api/hub",
    "/api/changes",
    "/api/config",
    "/api/presence",
  ]) {
    expect((await call(path, "GET", undefined, local)).status).toBe(403);
  }
  expect(
    (await call("/api/hub", "GET", undefined, { ...headers, Origin: "https://elsewhere.test" }))
      .status,
  ).toBe(403);
  expect(
    (await call("/api/hub", "GET", undefined, { ...headers, Authorization: "Bearer incorrect" }))
      .status,
  ).toBe(403);
  expect((await call("/api/hub", "GET", undefined, headers)).json()).toEqual(hub);
  expect((await call("/api/presence", "GET", undefined, headers)).status).toBe(404);
  expect(
    (await call("/api/changes", "GET", undefined, { ...headers, "X-Damai-Hub": "other" })).status,
  ).toBe(409);
  expect(
    (await call("/api/hub", "GET", undefined, { ...headers, Host: "mac.test" })).json(),
  ).toEqual(hub);
  expect(
    (await call("/api/hub", "GET", undefined, { ...headers, Host: "other.test" })).status,
  ).toBe(403);
  const note = newNote("Note.md", "test", "web");
  expect((await call("/api/changes", "POST", { items: [note] }, headers)).status).toBe(200);
  expect((await call("/api/changes", "GET", undefined, headers)).json()).toEqual({
    items: [note],
    cursor: 1,
    more: false,
  });
});

it("generates a private key once, verifies an archive and repins restores to a new identity", () => {
  const root = temporary(),
    home = join(root, "hub"),
    copy = join(root, "copy"),
    file = join(root, "vault.damai");
  const pairing = command(home, ["pair"]);
  const key = readFileSync(pairing.tokenFile, "utf8");
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(pairing)).not.toContain(key);
  expect(statSync(pairing.tokenFile).mode & 0o077).toBe(0);
  expect(command(home, ["pair"], 1).status).toBe(409);
  expect(readFileSync(pairing.tokenFile, "utf8")).toBe(key);
  const row = command(home, ["new", "Notes/A.md", "--text", "base"]);
  command(home, ["append", row.id, "--if-revision", row.revision, "--text", "!"]);
  const stats = command(home, ["backup", file]);
  expect(stats.entries).toBe(1);
  expect(readFileSync(file).includes(key)).toBe(false);
  expect(command(home, ["verify-backup", file]).checksum).toEqual(stats.checksum);
  expect(command(home, ["backup", file], 1).status).toBe(409);
  expect(command(home, ["restore-backup", file], 1).status).toBe(409);
  const restored = command(copy, ["restore-backup", file]);
  expect(restored.hub.id).not.toEqual(pairing.hub.id);
  expect(command(copy, ["read", row.id])).toMatchObject({ text: "base!", path: "Notes/A.md" });
  expect(readdirSync(copy)).not.toContain("pair-token");
  const mirror = join(root, "view");
  expect(command(copy, ["mirror", mirror])).toMatchObject({ files: 1, written: 1 });
  expect(readFileSync(join(mirror, "Notes/A.md"), "utf8")).toEqual("base!");
  expect(command(home, ["mirror", mirror], 1).status).toBe(409);
}, 15000);

it("coalesces duplicate pushes and advances only past delivered rows during concurrent paging", async () => {
  const { push, pull } = await server();
  const initial = Array.from({ length: 109 }, (_, i) =>
    newNote(i + ".md", "text " + i, "desktop", i),
  );
  expect((await push(initial)).json()).toEqual({ ok: true });
  const first = await pull();
  expect(first.items).toHaveLength(100);
  expect(first.more).toBe(true);
  const early = renameEntry(initial[0]!, "Moved.md", "phone", 120);
  const late = trashEntry(initial[106]!, true, "phone", 121);
  expect((await push([early, late])).status).toBe(200);
  const second = await pull(first.cursor);
  const state = new Map([...first.items, ...second.items].map((row) => [row.id, row]));
  expect(state.size).toBe(109);
  expect(state.get(early.id)?.path).toBe("Moved.md");
  expect(state.get(late.id)?.deleted).toBe(true);
  expect(second.more).toBe(false);
  expect((await push([early, late])).status).toBe(200);
  expect(await pull(second.cursor)).toEqual({ items: [], cursor: second.cursor, more: false });
  expect((await push([early, early])).status).toBe(400);
  expect(
    (
      await push([
        newNote("large.md", "x".repeat(2 * 1024 * 1024), "phone"),
        newNote("tail.md", "end", "phone"),
      ])
    ).status,
  ).toBe(200);
  const large = await pull(second.cursor);
  expect(large.items).toHaveLength(1);
  expect(large.more).toBe(true);
  expect((await pull(large.cursor)).items[0]?.path).toBe("tail.md");
});

it("merges independent offline edits, a move and a deletion without resurrection", async () => {
  const { push, pull } = await server();
  const base = newNote("page.md", "shared", "mac", 1);
  await push([base]);
  const a = await changeText(base, "left shared", "mac", 2);
  const b = await changeText(base, "shared right", "phone", 3);
  const results = await Promise.all([
    push([a]),
    push([b]),
    push([renameEntry(base, "later.md", "desktop", 4)]),
    push([trashEntry(base, true, "mac", 5)]),
  ]);
  expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  const { items, cursor } = await pull();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ text: "left shared right", path: "later.md", deleted: true });
  expect((await push([b])).status).toBe(200);
  expect((await pull(cursor)).items).toEqual([]);
  expect((await push([{ ...b, text: "tampered" }])).status).toBe(400);
});

it("verifies immutable binary bytes and commits a metadata batch atomically", async () => {
  const { push, pull, call } = await server();
  const bytes = Buffer.from([0, 255, 1, 129, 17]);
  const asset = newAsset(
    "Assets/pic.png",
    { digest: hash(bytes), size: bytes.length, type: "image/png" },
    "web",
  );
  const note = newNote("index.md", "![[pic.png]]", "web");
  const path = "/api/blob/" + hash(bytes);
  expect((await push([note, asset])).status).toBe(409);
  expect((await pull()).items).toEqual([]);
  expect((await call(path, "PUT", Buffer.from("wrong"))).status).toBe(400);
  expect((await call(path)).status).toBe(404);
  expect((await call(path, "PUT", bytes)).json()).toEqual({ ok: true });
  expect((await call(path)).data).toEqual(bytes);
  expect((await push([note, { ...asset, path: "../escape.png" }])).status).toBe(400);
  expect((await pull()).items).toEqual([]);
  expect((await push([note, asset])).status).toBe(200);
  expect((await pull()).items).toHaveLength(2);
});

it("uses a stable actor and checks revisions for CLI edits, moves, trash and restore", async () => {
  const { home, pull, push } = await server();
  const create = command(
    home,
    ["new", "My Folder /Plan.md", "--stdin"],
    0,
    "hello world\n[[Target]]",
  );
  expect(create.path).toBe("My Folder /Plan.md");
  const read = () => command(home, ["read", create.id]);
  expect(read().digest).toBe(hash("hello world\n[[Target]]"));
  expect(command(home, ["new", "my folder /PLAN.md"], 1).status).toBe(409);
  expect(command(home, ["patch", create.id, "--text", "blind"], 1).status).toBe(400);
  expect(
    command(home, ["append", create.id, "--text", "stale", "--expected-digest", "wrong"], 1).status,
  ).toBe(409);
  const patch = command(home, [
    "patch",
    create.id,
    "--find",
    "world",
    "--replace",
    "Damai",
    "--if-revision",
    create.revision,
  ]);
  expect(patch.revision).not.toBe(create.revision);
  expect(read().text).toBe("hello Damai\n[[Target]]");
  const append = command(
    home,
    ["append", create.id, "--stdin", "--expected-digest", patch.digest],
    0,
    "\nnext",
  );
  expect(
    command(home, ["rename", create.id, "later.md", "--if-revision", patch.revision], 1).status,
  ).toBe(409);
  const move = command(home, ["rename", create.id, "later.md", "--if-revision", append.revision]);
  const target = command(home, ["new", "Target.md"]);
  expect(command(home, ["links", target.id]).backlinks[0].sourceId).toBe(create.id);
  expect(command(home, ["search", "hello Damai"]).items[0].path).toBe("later.md");
  const deleted = command(home, ["trash", create.id, "--if-revision", move.revision]);
  expect(command(home, ["list"]).items).toHaveLength(1);
  expect(command(home, ["list", "--all"]).items).toHaveLength(2);
  const restored = command(home, ["restore", create.id, "--if-revision", deleted.revision]);
  const row = (await pull()).items.find((entry) => entry.id === create.id)!;
  expect(row).toMatchObject({
    deleted: false,
    path: "later.md",
    text: "hello Damai\n[[Target]]\nnext",
  });
  expect(row.editedAt.actor).toBe(row.trashAt.actor);
  expect(row.editedAt.actor).toBe(row.nameAt.actor);
  expect((await push([await changeText(row, row.text + " from web", "browser")])).status).toBe(200);
  expect(
    command(home, ["patch", create.id, "--text", "race", "--if-revision", restored.revision], 1)
      .status,
  ).toBe(409);
  expect(read().text).toContain("from web");
}, 15000);

it("guards CLI creation, moves and restores against ancestor and child conflicts", () => {
  const home = temporary();
  const first = command(home, ["new", "Résumé.md", "--text", "first"]);
  const inside = "RE\u0301SUME\u0301.md/Child.md";
  expect(command(home, ["new", inside], 1).status).toBe(409);
  const deleted = command(home, ["trash", first.id, "--if-revision", first.revision]);
  const second = command(home, ["new", inside, "--text", "second"]);
  expect(command(home, ["new", "résumé.md"], 1).status).toBe(409);
  expect(command(home, ["restore", first.id, "--if-revision", deleted.revision], 1).status).toBe(
    409,
  );
  expect(command(home, ["read", first.id])).toMatchObject({ deleted: true, text: "first" });
  const other = command(home, ["new", "Other.md"]);
  expect(
    command(home, ["rename", other.id, "résumé.md", "--if-revision", other.revision], 1).status,
  ).toBe(409);
  expect(command(home, ["new", "node_modules/Plan.md"], 1).status).toBe(400);
  expect(command(home, ["read", second.id]).text).toBe("second");
});

it("allows only one writer with a given revision across concurrent CLI processes", async () => {
  const { home } = await server();
  const base = command(home, ["new", "Start.md", "--text", "base"]);
  const write = async (text: string) => {
    const child = spawn("bun", [
      cliPath,
      "append",
      base.id,
      "--text",
      text,
      "--if-revision",
      base.revision,
      "--home",
      home,
    ]);
    const [status] = await once(child, "close");
    return Number(status);
  };
  const results = await Promise.all([write(" left"), write(" right")]);
  expect(results.sort((a, b) => a - b)).toEqual([0, 1]);
  expect(["base left", "base right"]).toContain(command(home, ["read", base.id]).text);
});

it("exchanges declarative config only with the expected revision and rejects unknown keys", async () => {
  const { call, home } = await server();
  const initial = { version: 1, revision: 0, settings: {} };
  expect((await call("/api/config")).json()).toEqual(initial);
  const settings = {
    theme: "dark",
    measure: 84,
    vim: true,
    lineHeight: 1.55,
    fontSize: 20,
    keymap: { "note.new": "Mod-K" },
  };
  expect((await call("/api/config", "PUT", { ...initial, settings })).json()).toEqual({
    ...initial,
    settings,
    revision: 1,
  });
  expect(command(home, ["config", "read"]).settings).toEqual(settings);
  expect(command(home, ["config", "set", "--if-revision", "0", "--json", "{}"], 1).status).toBe(
    409,
  );
  expect(
    command(home, ["config", "set", "--if-revision", "1", "--stdin"], 0, '{"theme":"light"}'),
  ).toEqual({
    version: 1,
    revision: 2,
    settings: { theme: "light" },
  });
  expect((await call("/api/config", "PUT", initial)).status).toBe(409);
  for (const bad of [
    { run: "no" },
    { path: "relative" },
    { theme: "unknown" },
    { fontSize: 100 },
  ]) {
    expect(
      (await call("/api/config", "PUT", { version: 1, revision: 2, settings: bad })).status,
    ).toBe(400);
  }
  expect(command(home, ["config", "read"]).revision).toBe(2);
});

it("replays offline merges, corrupt archives, independent writers and local Git mirrors", () => {
  const result = spawnSync("bun", [join(app, "tests/hub-portable-fixture.ts")], {
    encoding: "utf8",
    timeout: 40000,
  });
  expect(result.status, result.stderr || String(result.error)).toBe(0);
  expect(JSON.parse(result.stdout).ok).toBe(true);
}, 45000);

it("watches an existing hub across CLI processes and stops on a competing edit", async () => {
  const root = temporary(),
    home = join(root, "hub"),
    target = join(root, "view");
  const row = command(home, ["new", "Watch.md", "--text", "start"]);
  const child = spawn("bun", [cliPath, "mirror", target, "--home", home, "--watch"]);
  const close = once(child, "close");
  const line = () =>
    Promise.race([
      once(child.stdout, "data").then(([data]) => JSON.parse(data.toString())),
      close.then(() => {
        throw Error("Watcher exited early");
      }),
    ]);
  try {
    expect(await line()).toMatchObject({ written: 1 });
    const changed = command(home, [
      "append",
      row.id,
      "--if-revision",
      row.revision,
      "--text",
      " edited",
    ]);
    expect(await line()).toMatchObject({ written: 1 });
    const path = join(target, "Watch.md");
    expect(readFileSync(path, "utf8")).toBe("start edited");
    writeFileSync(path, "external");
    command(home, ["trash", row.id, "--if-revision", changed.revision]);
    expect((await close)[0]).toBe(1);
    expect(readFileSync(path, "utf8")).toBe("external");
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
  }
}, 15000);
