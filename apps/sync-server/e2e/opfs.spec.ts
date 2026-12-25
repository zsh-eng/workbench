import {
  fixtureFiles,
  removeFixture,
} from "../../../packages/local-sync/lab/fixture";
import { scaleInPage } from "./opfs-scale";
import { test as base, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import type { bind, Database, Profile, Stream } from "@zsh-eng/local-sync/opfs";

// WebKit needs a disk-backed profile for synchronous OPFS handles.
const test = base.extend({
  context: async ({ playwright, browserName }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", {
      headless: true,
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
});

// Load the package from a secure, isolated origin. Real workers and OPFS handles.
const origin = "https://storage.test";
const profile: Profile = {
  app: "library",
  origin,
  owner: { kind: "account", id: "a" },
};
const other: Profile = { ...profile, owner: { kind: "account", id: "b" } };
type Hold = {
  start: number;
  locked: number;
  wait: number;
  at: number;
  io: number;
  flush: number;
  handles: number;
};
type Timing = Hold & { end: number; holds: Hold[] };
declare global {
  interface Window {
    lastEditTiming?: Timing;
    builderHolds?: Hold[];
    db: Database;
    run: ReturnType<typeof bind>;
    closeWorker(): void;
    stream: Stream;
    hints: unknown[];
    select(profile: Profile, expected?: number): Promise<void>;
  }
}

const maintenanceTest =
  "foreground writes during incremental maintenance survive reopen";
test.beforeEach(async ({ context }, info) => {
  profile.app = other.app = "library-" + crypto.randomUUID();
  const bundle = (name: string) =>
    execFileSync(
      "bun",
      [
        "build",
        name === "calibration" || name === "trace"
          ? "e2e/opfs-" + name + ".ts"
          : "../../packages/local-sync/src/opfs/" + name + ".ts",
        "--target=browser",
        "--format=esm",
      ],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
  const bodies: Record<string, string> = {
    "/": "<!doctype html><title>OPFS test</title>",
    "/index.js": bundle("index"),
    "/worker.js": bundle("worker") + "\n",
    "/calibration.js": bundle("calibration"),
    "/entry.js":
      process.env.OPFS_TRACE && info.title === maintenanceTest
        ? bundle("trace")
        : 'import { installWorker } from "./worker.js"; installWorker(self);',
  };
  await context.route(origin + "/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      body: bodies[path] ?? "",
      contentType: path === "/" ? "text/html" : "text/javascript",
    });
  });
});

test.afterEach(async ({ context }) => {
  const pages = context
    .pages()
    .filter((page) => page.url().startsWith(origin + "/"));
  if (!pages.length) return;
  for (const page of pages) await page.evaluate(() => window.closeWorker?.());
  const names = await Promise.all(
    [profile, other].map((profile) =>
      fixtureFiles({
        profile,
        generation: 1,
        epoch: "one",
        namespace: "books",
      }),
    ),
  );
  await pages[0]!.evaluate(removeFixture, names.flat());
});

async function open(page: Page, create = false) {
  await page.goto(origin);
  await page.evaluate(
    async ({ profile, create }) => {
      const url = "/index.js";
      const { connect, bind } = await import(url);
      window.hints = [];
      const worker = new Worker("/entry.js", { type: "module" });
      worker.addEventListener("message", ({ data }) => {
        if (data.trace) window.lastEditTiming = data.trace;
      });
      const { db, close } = connect(worker, (event: unknown) =>
        window.hints.push(event),
      );
      window.db = db;
      window.closeWorker = close;
      window.select = async (profile, expected) => {
        const lease = await db(
          expected === undefined
            ? { op: "join", profile }
            : { op: "activate", profile, expected },
        );
        const stream: Stream = { ...lease, epoch: "one", namespace: "books" };
        window.stream = stream;
        window.run = bind(db, stream);
      };
      await window.select(profile, create ? 0 : undefined);
    },
    { profile, create },
  );
}
const stats = (tab: Page) => tab.evaluate(() => window.run({ op: "stats" }));

test("two tabs serialize conflicting edits and fence old sessions through A-B-A", async ({
  page,
  context,
}) => {
  const peer = await context.newPage();
  await open(page, true);
  await open(peer);
  const insert = (tab: Page, value: string) =>
    tab.evaluate(
      (value) =>
        window.run({
          op: "edit",
          now: 100,
          edits: [{ key: "k", expected: null, value }],
        }),
      value,
    );
  const race = await Promise.allSettled([insert(page, "a"), insert(peer, "b")]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(String(race.find((r) => r.status === "rejected")?.reason)).toContain(
    "Version conflict",
  );
  const sent = await page.evaluate(() => window.run({ op: "pending" }));
  const { deviceId } = await stats(page);
  await peer.evaluate(() =>
    window.run({ op: "edit", now: 1, edits: [{ key: "k", value: "later" }] }),
  );
  await page.evaluate(
    ({ sent, deviceId }) =>
      window.run({
        op: "receive",
        sent,
        records: [{ ...sent[0]!, deviceId, serverSeq: 1 }],
      }),
    { sent, deviceId },
  );
  expect(await stats(page)).toMatchObject({
    pending: 1,
    rows: 1,
    hlc: { wallTimeMs: 100, counter: 1 },
  });
  await page.evaluate((profile) => window.select(profile, 1), other);
  expect(await stats(page)).toMatchObject({ pending: 0, rows: 0 });
  await expect
    .poll(() => peer.evaluate(() => window.hints))
    .toContainEqual({
      app: profile.app,
      origin,
      reason: "profile",
    });
  await expect
    .poll(() => page.evaluate(() => window.hints))
    .toContainEqual({
      app: profile.app,
      origin,
      reason: "data",
    });
  await expect(stats(peer)).rejects.toThrow("Profile changed");
  await page.evaluate((profile) => window.select(profile, 2), profile);
  await expect(insert(peer, "stale")).rejects.toThrow("Profile changed");
  await page.close();
  await open(peer);
  expect(
    await peer.evaluate(() => window.run({ op: "pending" })),
  ).toMatchObject([{ value: "later" }]);
});

test("parallel batches survive worker termination and cold replay", async ({
  page,
  context,
  browserName,
}, info) => {
  const peer = await context.newPage();
  await open(page, true);
  await open(peer);
  const write = (tab: Page, prefix: string) =>
    tab.evaluate(async (prefix) => {
      const times = [];
      for (let n = 0; n < 10; n++) {
        const edits = Array.from({ length: 100 }, (_, i) => ({
          key: prefix + (n * 100 + i),
          value: "r".repeat(512),
        }));
        const start = performance.now();
        await window.run({ op: "edit", now: 100, edits });
        times.push(performance.measure("commit", { start }).duration);
      }
      return times;
    }, prefix);
  const times = (await Promise.all([write(page, "a"), write(peer, "b")]))
    .flat()
    .sort((a, b) => a - b);
  await page.evaluate(() => window.closeWorker());
  await peer.evaluate(() => window.closeWorker());
  await open(page);
  const start = await page.evaluate(() => performance.now());
  const state = await stats(page);
  const coldMs = await page.evaluate(
    (start) => performance.measure("reopen", { start }).duration,
    start,
  );
  expect(state).toMatchObject({
    rows: 2000,
    pending: 2000,
    hlc: { wallTimeMs: 100, counter: 1999 },
  });
  const result = JSON.stringify({
    browserName,
    ms: times,
    coldMs,
    fileBytes: state.fileBytes,
  });
  console.log(result);
  await info.attach("opfs-timings.json", {
    body: result,
    contentType: "application/json",
  });
});

test("compaction swaps files without trusting a peer's old cache", async ({
  page,
  context,
}) => {
  const peer = await context.newPage();
  await open(page, true);
  await open(peer);
  await peer.evaluate(async () => {
    for (let i = 0; i < 20; i++)
      await window.run({
        op: "edit",
        now: 1,
        edits: [{ key: "x", value: "" + i }],
      });
  });
  const compact = () =>
    page.evaluate(() => window.db({ op: "compact", stream: window.stream }));
  const result = await compact();
  expect(result.after).toBeLessThan(result.before);
  expect(result.reclaimed).toBe(true);
  await page.evaluate(() =>
    window.run({ op: "edit", now: 1, edits: [{ key: "x", value: "final" }] }),
  );
  await compact();
  expect(
    await peer.evaluate(() => window.run({ op: "pending" })),
  ).toMatchObject([{ value: "final" }]);
  expect(await stats(peer)).toMatchObject({
    pending: 1,
    rows: 1,
    hlc: { counter: 20 },
  });
});

// Opt-in. Direct IndexedDB is a point-read control, without a row cache.
// Both paths return exactly the same records to the main thread.
test("warm multi-key reads and cold replay by library size", async ({
  page,
  browserName,
}, info) => {
  test.skip(
    !process.env.OPFS_BENCH,
    "Set OPFS_BENCH=1 to measure scaled storage",
  );
  test.setTimeout(240_000);
  await open(page, true);
  const result = await page.evaluate(async () => {
    const idb = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(crypto.randomUUID(), 1);
      open.onupgradeneeded = () =>
        open.result.createObjectStore("records", { keyPath: "key" });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    const samples = [];
    const levels = [1000, 10000, 100000];
    let offset = 0;
    for (const total of levels) {
      const writes = [];
      for (; offset < total; offset += 500) {
        const records = Array.from({ length: 500 }, (_, i) => ({
          key: "k" + (offset + i),
          value: "v" + (offset + i) + "x".repeat(400),
          deviceId: "peer",
          serverSeq: 1 + offset + i,
          schemaVersion: 1,
          hlc: { wallTimeMs: 5, counter: offset + i },
          isDeleted: false,
        }));
        const start = performance.now();
        await window.run({ op: "receive", records });
        writes.push(performance.measure("apply-500", { start }).duration);
        const tx = idb.transaction("records", "readwrite");
        const store = tx.objectStore("records");
        for (const row of records) store.put(row);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      }
      const sizes = [];
      for (const count of [1, 100, 500]) {
        const indexed: number[] = [],
          opfs: number[] = [];
        for (let trial = 0; trial < 12; trial++) {
          const keys = Array.from(
            { length: count },
            (_, i) => "k" + ((i * 7919 + trial * 1171) % total),
          );
          const readFile = async () => {
            const start = performance.now();
            const values = await window.run({ op: "read", keys });
            opfs.push(performance.measure("opfs-read", { start }).duration);
            return values;
          };
          const readIDB = async () => {
            const start = performance.now();
            const tx = idb.transaction("records");
            const store = tx.objectStore("records");
            const req = keys.map((k) => store.get(k));
            await new Promise<void>((resolve, reject) => {
              tx.oncomplete = () => resolve();
              tx.onabort = () => reject(tx.error);
            });
            const rows = req.map((r) => r.result);
            indexed.push(performance.measure("idb-read", { start }).duration);
            return rows;
          };
          const a = trial % 2 ? await readFile() : await readIDB();
          const b = trial % 2 ? await readIDB() : await readFile();
          if (
            a.length !== count ||
            b.length !== count ||
            a.some(
              (row, i) =>
                Object.keys(row).length !== Object.keys(b[i]).length ||
                Object.keys(row).some(
                  (k) => JSON.stringify(row[k]) !== JSON.stringify(b[i][k]),
                ),
            )
          )
            throw new Error("Read parity");
        }
        sizes.push({ count, indexed, opfs });
      }
      const { profile } = window.stream;
      window.closeWorker();
      const url = "/index.js";
      const { connect, bind } = await import(url);
      const start = performance.now();
      window.hints = [];
      const { db, close } = connect(
        new Worker("/entry.js", { type: "module" }),
        (event: unknown) => window.hints.push(event),
      );
      window.db = db;
      window.closeWorker = close;
      const lease = await db({ op: "join", profile });
      window.run = bind(db, { ...window.stream, ...lease });
      const stats = await window.run({ op: "stats" });
      const coldMs = performance.measure("opfs-cold", { start }).duration;
      if (stats.rows !== total || stats.pending !== 0)
        throw new Error("Incomplete restore");
      samples.push({
        total,
        sizes,
        writes,
        coldMs,
        fileBytes: stats.fileBytes,
      });
    }
    idb.close();
    return samples;
  });
  const output = JSON.stringify({
    browserName,
    version: page.context().browser()?.version(),
    samples: result,
  });
  console.log("OPFS_RESULT " + output);
  await info.attach("opfs-read-timings.json", {
    body: output,
    contentType: "application/json",
  });
});

test("calibrate OPFS and worker costs", async ({ page, browserName }) => {
  test.skip(!process.env.OPFS_SCALE);
  await page.goto(origin);
  const samples = await page.evaluate(async () => {
    const worker = new Worker("/calibration.js", { type: "module" });
    function request(cmd: string) {
      return new Promise<any>((resolve, reject) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage(cmd);
      });
    }
    try {
      const result = await request("measure");
      for (const cmd of ["ping", "copy"]) {
        const times = [];
        for (let i = 0; i < 6; i++) {
          const start = performance.now();
          for (let j = 0; j < 32; j++) {
            const values = await request(cmd);
            if (cmd === "copy" && values.length !== 500)
              throw Error("Missing values");
          }
          times.push((performance.now() - start) / 32);
        }
        result[cmd] = times;
      }
      return result;
    } finally {
      worker.terminate();
    }
  });
  console.log("CALIBRATION " + JSON.stringify({ browserName, samples }));
});

for (const model of ["reader", "spaced"] as const) {
  test("large restore " + model, async ({ page, browserName }, info) => {
    test.skip(!process.env.OPFS_SCALE);
    test.setTimeout(600_000);
    await open(page, true);
    const total = model === "reader" ? 500_000 : 1_000_000;
    const samples = await page.evaluate(scaleInPage, { model, total });
    const result = JSON.stringify({
      browserName,
      version: page.context().browser()?.version(),
      ...samples,
    });
    console.log("SCALE " + result);
    await info.attach("scale.json", {
      body: result,
      contentType: "application/json",
    });
  });
}

test(maintenanceTest, async ({ page, browserName }) => {
  test.setTimeout(300_000);
  await open(page, true);
  const finishTrace =
    process.env.OPFS_TRACE && browserName === "chromium"
      ? await traceGC(page)
      : undefined;
  const result = await page.evaluate(
    async ({ total, reopen }) => {
      const url = "/index.js";
      const { compact, connect, bind } = (await import(
        url
      )) as typeof import("@zsh-eng/local-sync/opfs");
      for (let i = 0; i < total; i += 500) {
        const records = Array.from({ length: 500 }, (_, j) => ({
          key: "history/" + (i + j),
          value: "x".repeat(256),
          schemaVersion: 1,
          deviceId: "peer",
          isDeleted: false,
          serverSeq: i + j + 1,
          hlc: { wallTimeMs: i + j, counter: 0 },
        }));
        await window.run({ op: "receive", records });
      }
      let version = 0;
      const samples = [];
      for (const phase of ["log", "indexed"]) {
        let reopenMs: number | undefined;
        if (reopen && phase === "indexed") {
          // Controlled handoff. The last edit has settled. Include the
          // cost of opening the replacement separately from the edits.
          const before = performance.now();
          window.closeWorker();
          const worker = new Worker("/entry.js", { type: "module" });
          worker.addEventListener("message", ({ data }) => {
            if (data.trace) window.lastEditTiming = data.trace;
          });
          const { db, close } = connect(worker);
          window.closeWorker = close;
          window.db = db;
          window.run = bind(db, window.stream);
          const [change] = await window.run({ op: "pending" });
          if (change?.value !== String(version))
            throw Error("Pending edit lost on handoff");
          reopenMs = performance.now() - before;
        }
        let done = false;
        const staging = reopen && phase === "log";
        if (staging)
          await window.run({
            op: "edit",
            now: total,
            edits: [{ key: "position", value: String(++version) }],
          });
        const start = performance.mark("opfs-" + phase).startTime;
        const job = compact(() => {
          const worker = new Worker("/entry.js", { type: "module" });
          worker.addEventListener("message", ({ data }) => {
            window.builderHolds = data.trace?.holds;
          });
          return worker;
        }, window.stream).finally(() => {
          done = true;
        });
        const latencies: number[] = [];
        const timings: (Hold & {
          elapsed: number;
          dispatch: number;
          reply: number;
          ms: number;
        })[] = [];
        try {
          while (!done && !staging) {
            const t = performance.now();
            await window.run({
              op: "edit",
              now: total,
              edits: [{ key: "position", value: String(++version) }],
            });
            const end = performance.now();
            latencies.push(end - t);
            if (window.lastEditTiming) {
              const {
                start: entered,
                end: left,
                holds: _,
                ...parts
              } = window.lastEditTiming;
              timings.push({
                ...parts,
                start: entered,
                elapsed: t - start,
                dispatch: entered - (performance.timeOrigin + t),
                reply: performance.timeOrigin + end - left,
                ms: end - t,
              });
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        } finally {
          const report = await job;
          latencies.sort((a, b) => a - b);
          samples.push({
            phase,
            reopenMs,
            staging,
            ...report,
            elapsed: performance.now() - start,
            count: latencies.length,
            p50: latencies[Math.floor(latencies.length * 0.5)],
            p99: latencies[Math.floor(latencies.length * 0.99)],
            worst: latencies.at(-1),
            slow: timings.length
              ? timings
                  .sort((a, b) => b.ms - a.ms)
                  .slice(0, 10)
                  .map(({ start: entered, ...sample }) => ({
                    ...sample,
                    builder: window.builderHolds
                      ?.filter(
                        (h) =>
                          h.start < entered + sample.wait &&
                          h.start + h.locked > entered,
                      )
                      .map(({ start, ...h }) => ({
                        ...h,
                        relative: start - entered,
                      })),
                  }))
              : undefined,
          });
        }
      }
      window.closeWorker();
      return { total, version, samples };
    },
    {
      total: process.env.OPFS_MAINTENANCE ? 1_000_000 : 15_000,
      reopen: !!process.env.OPFS_REOPEN,
    },
  );
  await open(page);
  expect(await stats(page)).toMatchObject({
    rows: result.total + 1,
    pending: 1,
  });
  expect(
    await page.evaluate(() => window.run({ op: "pending" })),
  ).toMatchObject([{ key: "position", value: String(result.version) }]);
  if (finishTrace)
    console.log("WORKERS " + JSON.stringify(await finishTrace()));
  console.log("MAINTENANCE " + JSON.stringify({ browserName, ...result }));
  for (const sample of result.samples) {
    if (sample.staging) expect(sample.count).toBe(0);
    else expect(sample.tailFrames).toBeGreaterThan(0);
  }
});

// Keep long V8 events on the test workers only. Align to page marks
// using the trace clock. No URLs, application keys or row values.
async function traceGC(page: Page) {
  const session = await page.context().newCDPSession(page);
  type Event = {
    name: string;
    ts: number;
    dur: number;
    pid: number;
    tid: number;
  };
  const events: Event[] = [];
  const names = new Map<string, string>();
  const id = (e: Event) => e.pid + "-" + e.tid;
  session.on("Tracing.dataCollected", ({ value }) => {
    for (const raw of value) {
      // CDP types describe an open string dictionary. Trace clocks
      // and process identifiers arrive as numbers.
      const e: Event = {
        name: raw.name!,
        ts: Number(raw.ts),
        dur: Number(raw.dur),
        pid: Number(raw.pid),
        tid: Number(raw.tid),
      };
      if (e.name === "opfs-edit" || e.name === "opfs-build")
        names.set(id(e), e.name);
      if (e.name === "opfs-log" || e.name === "opfs-indexed" || e.dur >= 5000)
        events.push(e);
    }
  });
  await session.send("Tracing.start", {
    categories: "blink.user_timing,v8",
    transferMode: "ReportEvents",
  });
  return async () => {
    const done = new Promise<void>((resolve) =>
      session.once("Tracing.tracingComplete", () => resolve()),
    );
    await session.send("Tracing.end");
    await done;
    await session.detach();
    const marks = events
      .filter((e) => e.name === "opfs-log" || e.name === "opfs-indexed")
      .sort((a, b) => a.ts - b.ts);
    if (marks.length !== 2 || new Set(names.values()).size !== 2)
      throw Error("Missing clock marks");
    return events
      .filter(
        (e) =>
          names.has(id(e)) &&
          e.ts >= marks[0]!.ts &&
          /GC|CollectGarbage|Scavenge|MarkCompact/.test(e.name),
      )
      .map((e) => {
        const mark = e.ts >= marks[1]!.ts ? marks[1]! : marks[0]!;
        return {
          worker: names.get(id(e)),
          phase: mark.name.slice(5),
          event: e.name,
          start: (e.ts - mark.ts) / 1000,
          ms: e.dur / 1000,
        };
      });
  };
}
