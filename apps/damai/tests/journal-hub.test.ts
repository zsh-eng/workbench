import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";
import { createEvent, parseEvent, type JournalEvent } from "../src/journal/model";

const cli = fileURLToPath(new URL("../scripts/journal-hub.ts", import.meta.url));
const origin = "https://journal.example";
const uuid = (n: number) => "00000000-0000-4000-8000-" + n.toString(16).padStart(12, "0");
const revision = (n: number, parents: JournalEvent[] = []) =>
  createEvent(
    { kind: "text", text: "Day 🌊 " + n },
    uuid(1000 + (n % 3)),
    parents,
    { at: 1700000000000 + (n % 3), offset: 480 },
    uuid(n),
  );
const empty = { events: [], low: 0, high: 0, more: false };

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "damai-journal-"));
  const token = randomBytes(32).toString("hex"),
    file = join(home, "pairing");
  writeFileSync(file, token, { mode: 0o600 });
  const args = [cli, "--home", home, "--token-file", file, "--port", "0", "--allow-origin", origin];
  let stop = async () => {};
  onTestFinished(async () => {
    try {
      await stop();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  async function start() {
    await stop();
    const child = spawn("bun", [...args, "--allow-origin", "http://localhost:5299"]);
    let log = "";
    child.stderr.on("data", (data) => {
      log += data;
    });
    const exit = once(child, "exit");
    stop = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGTERM");
      const grace = setTimeout(() => child.kill("SIGKILL"), 2000);
      try {
        expect((await exit)[0], log).toBe(0);
      } finally {
        clearTimeout(grace);
      }
    };
    const startup = await Promise.race([
      once(child.stdout, "data").then(([data]) => JSON.parse(data.toString())),
      exit.then(() => {
        throw Error("Journal exited. " + log);
      }),
    ]);
    expect(startup).toEqual({ url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) });
    const url = startup.url + "/api/journal";
    const auth = { Origin: origin, "X-Damai": "1", Authorization: "Bearer " + token };
    const hello = await fetch(url, { headers: auth });
    expect(hello.status).toBe(200);
    const { id, version } = await hello.json();
    expect(version).toBe(3);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const headers = { ...auth, "X-Damai-Hub": id, "X-Damai-History": "0" };
    const call = (path: string, init: RequestInit = {}) => fetch(url + path, { headers, ...init });
    async function post(events: unknown, status = 200) {
      const res = await call("/events", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ events }),
      });
      expect(res.status).toBe(status);
      if (status !== 200) return;
      const reply = await res.json();
      expect(reply.ok).toBe(true);
      return reply.history as string;
    }
    async function page(query = "") {
      const res = await call("/changes" + query);
      expect(res.status).toBe(200);
      const { history, ...page } = await res.json();
      expect(history).toMatch(/^(0|\d+:[a-f0-9]{32})$/);
      return page;
    }
    return { id, headers, call, post, page, stop };
  }
  return { home, args, file, start };
}

it("requires a private key, directory and explicit HTTPS or loopback origin", () => {
  const { args, home, file } = fixture();
  function refused(argv: string[]) {
    const result = spawnSync("bun", argv, { encoding: "utf8", timeout: 4000 });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(readFileSync(file, "utf8"));
  }
  for (const value of [
    "https://*.example",
    "http://journal.example",
    "https://journal.example/extra",
  ])
    refused([...args.slice(0, -1), value]);
  chmodSync(file, 0o644);
  refused(args);
  chmodSync(file, 0o600);
  symlinkSync(home, join(home, "objects"));
  refused(args);
});

it("blocks data and pairing keys anywhere inside the project before creating files", () => {
  // Run a copy of the CLI in a synthetic checkout. Even a broken guard
  // could write only to the disposable tree.
  const { home, file } = fixture();
  const app = join(home, "synthetic", "apps", "damai");
  const scripts = join(app, "scripts"),
    pub = join(app, "public"),
    alias = join(home, "alias");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(pub);
  for (const script of ["journal-hub.ts", "journal-db.ts"])
    copyFileSync(join(dirname(cli), script), join(scripts, script));
  symlinkSync(join(dirname(cli), "../src"), join(app, "src"));
  symlinkSync(pub, alias);
  symlinkSync(home, join(pub, "outside"));
  copyFileSync(file, join(pub, "pairing"));
  for (const [directory, token] of [
    [join(pub, "private"), file],
    [join(alias, "nested", "private"), file],
    [join(app, "new"), file],
    [join(home, "secret"), join(alias, "pairing")],
    [join(home, "secret"), join(pub, "pairing")],
    [join(pub, "outside", "private"), file],
  ]) {
    const result = spawnSync(
      "bun",
      [
        join(scripts, "journal-hub.ts"),
        "--home",
        directory,
        "--token-file",
        token,
        "--allow-origin",
        origin,
        "--port",
        "0",
      ],
      { encoding: "utf8", timeout: 3000 },
    );
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("outside the project");
    expect(existsSync(directory)).toBe(false);
  }
});

it("gates discovery, CORS, journal identity and object access separately from the vault", async () => {
  const { headers, call } = await fixture().start();
  const get = await call("");
  expect(get.headers.get("cache-control")).toBe("no-store");
  expect(
    (await call("", { headers: { ...headers, Origin: "http://localhost:5299" } })).status,
  ).toBe(200);
  expect((await call("", { headers: {} })).status).toBe(403);
  expect((await call("/changes", { headers: { ...headers, "X-Damai-Hub": "" } })).status).toBe(409);
  expect(get.headers.get("access-control-allow-origin")).toBe(origin);
  expect(get.headers.get("access-control-allow-credentials")).toBeNull();
  for (const bad of [
    { Origin: "" },
    { Origin: origin + ".other" },
    { Authorization: "Bearer wrong" },
    { "X-Damai": "0" },
  ])
    expect((await call("", { headers: { ...headers, ...bad } })).status).toBe(403);
  expect((await call("/changes", { headers: { ...headers, "X-Damai-Hub": uuid(0) } })).status).toBe(
    409,
  );
  expect((await call("/../presence")).status).toBe(404);
  expect((await call("/../changes")).status).toBe(404);
  const preflight = (names: string) =>
    call("/events", {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": names,
      },
    });
  const allowed = "authorization,content-type,x-damai,x-damai-hub,x-damai-history";
  expect((await preflight(allowed)).status).toBe(204);
  expect((await preflight(allowed + ",x-agent")).status).toBe(403);
  expect((await preflight("content-type")).status).toBe(403);
  for (const query of [
    "?after=-1",
    "?after=0&before=2",
    "?before=0&before=1",
    "?limit=0",
    "?limit=129",
    "?after=1e3",
    "?before=9007199254740992",
    "?token=oops",
  ])
    expect((await call("/changes" + query)).status).toBe(400);
  expect((await call("/changes?after=1")).status).toBe(409);
});

it("keeps canonical v1 bytes and only uses v2 for an immutable reply", async () => {
  const original = revision(1);
  expect(JSON.stringify(original)).toBe(
    JSON.stringify({
      v: 1,
      id: uuid(1),
      message: uuid(1),
      actor: uuid(1001),
      clock: 1,
      parents: [],
      createdAt: 1700000000001,
      editedAt: 1700000000001,
      offset: 480,
      body: { kind: "text", text: "Day 🌊 1" },
    }),
  );
  const quote = revision(2, [original]);
  const reply = { message: original.message, revision: quote.id };
  const sent = createEvent({ kind: "text", text: "Yes" }, uuid(99), [], undefined, uuid(3), reply);
  const edited = revision(4, [sent]);
  expect(sent).toMatchObject({ v: 2, message: uuid(3), clock: 1, parents: [], reply });
  expect(edited).toMatchObject({ v: 2, message: uuid(3), clock: 2, parents: [sent.id], reply });
  for (const bad of [
    { v: 1 },
    { v: 3 },
    { reply: undefined },
    { reply: null },
    { reply: { ...reply, text: "Unexpected" } },
    { reply: { ...reply, revision: "bad" } },
    { reply: { ...reply, message: sent.id } },
    { reply: { ...reply, revision: sent.id } },
  ])
    expect(() => parseEvent({ ...sent, ...bad })).toThrow(/Invalid journal revision/);

  // Replies may precede their targets. Only actual edit parents must exist.
  const { post, page } = await fixture().start();
  await post([sent]);
  await post([{ ...edited, v: 1, reply: undefined }], 409);
  await post([{ ...edited, reply: { ...reply, revision: original.id } }], 409);
  await post([edited, original, quote]);
  await post([original, sent, edited]);
  expect((await page("?after=0")).events).toEqual([sent, edited, original, quote]);
});

it("commits a parent-first batch atomically and replays exact IDs only", async () => {
  const { post, page } = await fixture().start();
  const a = revision(1),
    b = revision(2, [a]),
    c = revision(3, [a]),
    merged = revision(4, [b, c]);
  const other = revision(5);
  await post([a, merged, b, c], 409);
  await post([a, { ...a, body: other.body }], 409);
  await post([a, { ...b, parents: [a.id, a.id] }], 400);
  await post([a, { ...b, id: a.id }], 400);
  await post(Array(129).fill(a), 400);
  for (const bad of [
    { clock: 3 },
    { offset: 10 },
    { message: other.id },
    { createdAt: 14 },
    { parents: [other.id] },
  ])
    await post([a, other, { ...b, ...bad }], 409);
  expect(await page()).toEqual(empty);
  await post([]);
  await Promise.all([post([a, b, c, merged]), post([a, b, c, merged])]);
  await post([merged, Object.fromEntries(Object.entries(a).reverse()), b, b, c]);
  await post([other, { ...b, body: other.body }], 409);
  expect(await page("?after=0")).toEqual({
    events: [a, b, c, merged],
    low: 1,
    high: 4,
    more: false,
  });
  expect(await page("?before=1")).toEqual(empty);
  expect(await page("?after=4")).toEqual(empty);
});

it("migrates legacy event rows once, issuing durable receipts even for a replayed event", async () => {
  const { home, start } = fixture();
  const event = revision(1);
  const setup = spawnSync(
    "bun",
    [
      "-e",
      `
    import { Database } from "bun:sqlite";
    import { chmodSync } from "node:fs";
    const db=new Database("journal.sqlite");
    db.exec("CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,payload TEXT NOT NULL)");
    db.query("INSERT INTO events(id,payload) VALUES(?,?)").run(${JSON.stringify(event.id)},${JSON.stringify(JSON.stringify(event))});
    db.close();
    chmodSync("journal.sqlite",0o600);
  `,
    ],
    { cwd: home, encoding: "utf8" },
  );
  expect(setup.status, setup.stderr).toBe(0);
  const hub = await start();
  const history = await hub.post([event]);
  expect(history).toMatch(/^1:[a-f0-9]{32}$/);
  const reopened = await start();
  expect(await reopened.post([event])).toBe(history);
  const later = await reopened.post([revision(2)]);
  expect(later).toMatch(/^2:/);
  const resumed = await reopened.call("/changes?after=1", {
    headers: { ...reopened.headers, "X-Damai-History": history! },
  });
  expect(await resumed.json()).toMatchObject({ history: later, events: [revision(2)] });
});

it("refuses stale receipts on metadata and object operations before publishing anything", async () => {
  const hub = await fixture().start();
  const history = await hub.post([revision(1)]);
  const headers = { ...hub.headers, "X-Damai-History": "1:" + "0".repeat(32) };
  const bytes = Buffer.from("Private bytes");
  const path = "/objects/" + createHash("sha256").update(bytes).digest("hex");
  expect((await hub.call("/changes", { headers })).status).toBe(412);
  expect((await hub.call(path, { method: "PUT", headers, body: bytes })).status).toBe(412);
  expect((await hub.call(path, { method: "HEAD", headers })).status).toBe(412);
  expect((await hub.call(path)).status).toBe(404);
  expect(
    (
      await hub.call("/events", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ events: [revision(2)] }),
      })
    ).status,
  ).toBe(412);
  for (const [value, status] of [
    ["", 428],
    ["not a receipt", 400],
    ["2:" + history!.split(":")[1], 412],
  ] as const)
    expect(
      (await hub.call("/changes", { headers: { ...headers, "X-Damai-History": value } })).status,
    ).toBe(status);
  expect(await hub.post([])).toBe(history);
});

it("publishes verified immutable Markdown separately, survives restart and refuses corrupt files", async () => {
  const { home, start } = fixture(),
    hub = await start();
  const bytes = Buffer.from("# Low tide\n\né and 🐚\n"),
    digest = createHash("sha256").update(bytes).digest("hex");
  const path = "/objects/" + digest,
    file = join(home, "objects", digest);
  const doc = (size: number) =>
    createEvent(
      {
        kind: "document",
        text: "Low tide",
        title: "Shore",
        file: { digest, size, type: "text/markdown" },
      },
      uuid(9),
    );
  const event = doc(bytes.length);
  await hub.post([event], 409);
  expect((await hub.call(path)).status).toBe(404);
  expect((await hub.call(path, { method: "PUT", body: "bad" })).status).toBe(400);
  for (let i = 0; i < 2; i++)
    expect((await hub.call(path, { method: "PUT", body: bytes })).status).toBe(200);
  await hub.post([doc(bytes.length - 1)], 409);
  await hub.post([event]);
  // Interrupted after the atomic link, before cleanup of the staging name.
  linkSync(file, join(home, "objects", ".staged"));
  const reopened = await start();
  expect(reopened.id).toBe(hub.id);
  expect((await reopened.page()).events).toEqual([event]);
  await reopened.post([event]);
  expect(
    (
      await reopened.call(path, {
        method: "HEAD",
        headers: { ...reopened.headers, "X-Damai-Hub": uuid(0) },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await reopened.call(path, {
        method: "HEAD",
        headers: { ...reopened.headers, Authorization: "" },
      })
    ).status,
  ).toBe(403);
  const check = await reopened.call(path, { method: "HEAD" });
  expect(check.status).toBe(200);
  expect(check.headers.get("content-length")).toBe(String(bytes.length));
  expect(await check.text()).toBe("");
  const object = await reopened.call(path);
  expect(object.headers.get("content-type")).toBe("application/octet-stream");
  expect(Buffer.from(await object.arrayBuffer())).toEqual(bytes);
  for (const item of [join(home, "journal.sqlite"), join(home, "objects"), file])
    expect(statSync(item).mode & 0o077).toBe(0);
  const corrupted = Buffer.alloc(bytes.length, 1);
  writeFileSync(file, corrupted);
  expect((await reopened.call(path, { method: "HEAD" })).status).toBe(422);
  expect((await reopened.call(path)).status).toBe(422);
  expect((await reopened.call(path, { method: "PUT", body: bytes })).status).toBe(422);
  expect(readFileSync(file)).toEqual(corrupted);
});

it("checks encoded byte and count limits, including non-ASCII JSON", async () => {
  const { call, headers, page, post } = await fixture().start();
  const submit = (body: BodyInit, type = "application/json") =>
    call("/events", { method: "POST", body, headers: { ...headers, "Content-Type": type } });
  expect((await submit(new Uint8Array([255]))).status).toBe(400);
  expect((await submit("{}", "text/plain")).status).toBe(415);
  const large = JSON.stringify({
    events: Array(44).fill({ ...revision(1), body: { kind: "text", text: "海".repeat(32768) } }),
  });
  expect((await submit(large)).status).toBe(413);
  const chunked = {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    duplex: "half",
    body: new Blob([large]).stream(),
  };
  expect((await call("/events", chunked)).status).toBe(413);
  expect(await page()).toEqual(empty);
  await post(Array.from({ length: 128 }, (_, i) => revision(i + 1)));
  expect((await page("?limit=128")).events).toHaveLength(128);
  expect((await page()).events).toHaveLength(64);
});

// Track the ordered IDs independently. A duplicate receipt or an empty
// sequence interval must not shift either page boundary.
const first = Number(process.env.DAMAI_JOURNAL_HUB_SEED ?? 903);
const runs = Number(
  process.env.DAMAI_JOURNAL_HUB_CASES ?? (process.env.DAMAI_JOURNAL_HUB_SEED ? 1 : 3),
);
if (first >>> 0 !== first || !Number.isInteger(runs) || runs < 1 || runs > 16)
  throw Error("Use an unsigned DAMAI_JOURNAL_HUB_SEED and 1–16 DAMAI_JOURNAL_HUB_CASES.");
for (let run = 0; run < runs; run++) {
  const seed = (first + run) >>> 0;
  it("backfills across gaps while new offline branches arrive, seed " + seed, async () => {
    let state = seed;
    const pick = (n: number) =>
      Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
    const { home, start } = fixture();
    let hub = await start();
    const root = revision(1),
      other = revision(2);
    await hub.post([root, other]);
    await hub.stop();
    // Simulate previously allocated but absent sequence numbers without
    // removing a journal event. The SQLite database is this test's alone.
    const gap = 1 + pick(19);
    const jump = spawnSync(
      "bun",
      [
        "-e",
        'import {Database} from "bun:sqlite"; const db=new Database("journal.sqlite"); db.query("UPDATE sqlite_sequence SET seq=? WHERE name=?").run(' +
          (gap + 2) +
          ',"events"); db.close()',
      ],
      { cwd: home, encoding: "utf8" },
    );
    expect(jump.status, jump.stderr).toBe(0);
    hub = await start();
    const log = [root, other];
    const sequence = (index: number) => (index < 2 ? index + 1 : index + 1 + gap);
    async function publish() {
      const original = log.length;
      const count = 1 + pick(4);
      for (let i = 0; i < count; i++) {
        const parent = log[pick(log.length)];
        log.push(revision(log.length + 1, [parent]));
      }
      const batch = [log[pick(original)], ...log.slice(original)];
      await hub.post(batch);
      await hub.post(batch); // lost reply
    }
    for (let i = 0; i < 3; i++) await publish();
    const split = log.length;
    let before = 0,
      after = sequence(split - 1);
    const earlier: JournalEvent[] = [],
      later: JournalEvent[] = [];
    for (let step = 0; step < split; step++) {
      const limit = 1 + pick(3);
      const page = await hub.page("?limit=" + limit + (before ? "&before=" + before : ""));
      const hi = split - earlier.length,
        lo = Math.max(hi - limit, 0);
      expect(page).toEqual({
        events: log.slice(lo, hi).reverse(),
        low: sequence(lo),
        high: sequence(hi - 1),
        more: lo > 0,
      });
      earlier.push(...page.events);
      before = page.low;
      await publish();
      if (!page.more) break;
    }
    for (let step = 0; step < log.length; step++) {
      const limit = 1 + pick(4);
      const page = await hub.page("?limit=" + limit + "&after=" + after);
      const lo = split + later.length,
        hi = Math.min(lo + limit, log.length);
      expect(page).toEqual({
        events: log.slice(lo, hi),
        low: sequence(lo),
        high: sequence(hi - 1),
        more: hi < log.length,
      });
      later.push(...page.events);
      after = page.high;
      if (!page.more) break;
    }
    expect([...earlier.reverse(), ...later]).toEqual(log);
    expect(await hub.page("?after=" + after)).toEqual(empty);
  });
}
