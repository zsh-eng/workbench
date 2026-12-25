/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import type { SyncPushResponse } from "@zsh-eng/local-sync";
import { SELF, env } from "cloudflare:test";
import { expect, it } from "vite-plus/test";
import xxhash from "xxhash-wasm";
import worker from "../src/index";
import type { Bindings } from "../src/env";
import { signedIn } from "./accounts";

const db = (env as { DATABASE: D1Database }).DATABASE;
const call = (path: string, init: RequestInit): Promise<Response> =>
  SELF.fetch("http://localhost:8792" + path, init);
const bytes = (text: string) => new TextEncoder().encode(text).length;
async function account() {
  const cookie = await signedIn(call, "http://localhost:5175");
  const get = (path: string) => call(path, { headers: { cookie } });
  async function scope(namespace: string) {
    const base = "/api/apps/" + namespace;
    const state = await (await get(base + "/sync/v3/state")).text();
    const request = (path: string, method: string, body?: string, device = "A") =>
      call(base + path, {
        method,
        body,
        headers: {
          cookie,
          "X-Sync-Scope": state,
          "Content-Type": "application/json",
          "X-Device-ID": device,
        },
      });
    return {
      id: JSON.parse(state).userId,
      push: (changes: unknown[], device?: string) =>
        request("/sync/v3/push", "POST", JSON.stringify({ changes }), device),
      file: (id: string, method: string, body?: string) => request("/files/" + id, method, body),
    };
  }
  return {
    get,
    cookie,
    scope,
    usage: async (query = "") => {
      const res = await get("/api/usage" + query);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toContain("no-store");
      return res.json<{ storage: unknown; namespaces: { daily: unknown[] }[] }>();
    },
  };
}
function change(key: string, value: string, counter = 1, isDeleted = false) {
  return { key, value, schemaVersion: 1, isDeleted, hlc: { wallTimeMs: 1, counter } };
}

it("counts only committed winners, with scoped inventory and UTC activity", async () => {
  const a = await account(),
    b = await account();
  const reader = await a.scope("reader"),
    spaced = await a.scope("spaced");
  expect((await call("/api/usage", {})).status).toBe(401);
  for (const days of ["0", "2.5", "91", "-1"])
    expect((await a.get("/api/usage?days=" + days)).status).toBe(400);
  const original = change("書", "🔖");
  const next = change("書", "x", 2);
  const gone = change("gone", "deleted", 3, true);
  expect((await reader.push([original, original])).status).toBe(400);
  const race = await Promise.all([reader.push([original]), reader.push([original])]);
  const results = await Promise.all(
    race.map(async (r) => (await r.json<SyncPushResponse>()).results[0].accepted),
  );
  expect(results).toEqual(expect.arrayContaining([false, true]));
  expect((await reader.push([next, gone])).status).toBe(200);
  expect((await reader.push([original, gone])).status).toBe(200);
  expect((await spaced.push([original])).status).toBe(200);
  expect((await b.usage("?user_id=" + reader.id)).namespaces).toEqual([]);
  const usage = await a.usage("?days=1");
  expect(usage.storage).toEqual({
    liveRows: 2,
    recordBytes: 11,
    tombstones: 1,
    liveFiles: 0,
    fileBytes: 0,
    retainedBytes: 0,
  });
  expect(usage.namespaces).toMatchObject([
    {
      namespace: "reader",
      storage: { liveRows: 1, recordBytes: 4, tombstones: 1 },
      daily: [{ rowsWritten: 3, bytesWritten: 22 }],
    },
    {
      namespace: "spaced",
      storage: { liveRows: 1, recordBytes: 7, tombstones: 0 },
      daily: [{ rowsWritten: 1, bytesWritten: 7 }],
    },
  ]);
  expect(JSON.stringify(usage)).not.toContain("🔖");
  // Move the first bucket behind the window. The opening balance still counts.
  await db
    .prepare("UPDATE sync_usage_daily SET day=date('now','-2 days') WHERE user_id=?")
    .bind(reader.id)
    .run();
  expect((await reader.push([change("gone", "", 4)])).status).toBe(200);
  const current = await a.usage("?days=1");
  expect(current.storage).toMatchObject({ liveRows: 3, recordBytes: 15, tombstones: 0 });
  expect(current.namespaces[0].daily).toMatchObject([{ rowsWritten: 1, bytesWritten: 4 }]);
  expect(current.namespaces[1].daily).toEqual([]);
  expect((await a.usage()).namespaces[0].daily).toHaveLength(2);
});

it("keeps repeated uploads, zero byte files, deletes and restores distinct", async () => {
  const a = await account();
  const reader = await a.scope("reader");
  const hash = await xxhash();
  const id = (body: string) => "xxh64:" + hash.h64(body).toString(16).padStart(16, "0");
  const key = id("文");
  expect((await reader.file(key, "PUT", "wrong")).status).toBe(400);
  expect((await reader.file(key, "DELETE")).status).toBe(404);
  expect((await a.usage()).namespaces).toEqual([]);
  const uploads = await Promise.all([reader.file(key, "PUT", "文"), reader.file(key, "PUT", "文")]);
  const saved = await Promise.all(
    uploads.map((r) => r.json<{ alreadyExists: boolean; createdAt: number }>()),
  );
  expect(saved.map((row) => row.alreadyExists)).toEqual(expect.arrayContaining([false, true]));
  expect(saved[0].createdAt).toBe(saved[1].createdAt);
  expect((await reader.file(id(""), "PUT", "")).status).toBe(200);
  expect((await a.usage()).storage).toMatchObject({ liveFiles: 2, fileBytes: 3, retainedBytes: 0 });
  expect((await reader.file(key, "DELETE")).status).toBe(204);
  expect((await reader.file(key, "DELETE")).status).toBe(404);
  expect((await a.usage()).storage).toMatchObject({ liveFiles: 1, fileBytes: 0, retainedBytes: 3 });
  expect((await reader.file(key, "PUT", "文")).status).toBe(200);
  const usage = await a.usage();
  expect(usage.storage).toMatchObject({ liveFiles: 2, fileBytes: 3, retainedBytes: 0 });
  expect(usage.namespaces[0].daily).toMatchObject([
    { uploads: 4, uploadedBytes: 9, fileDeletes: 1 },
  ]);
});

it("reconciles a seeded schedule of conflicts, tombstones and lost replies against full scans", async () => {
  const a = await account();
  const reader = await a.scope("reader");
  let seed = 0xc0ffee;
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  }
  let rowsWritten = 0,
    bytesWritten = 0;
  for (let round = 0; round < 36; round++) {
    const device = ["A", "B", "a"][random(3)]!;
    const keys = new Set(
      Array.from({ length: round === 0 ? 500 : 24 }, (_, i) => (round === 0 ? i : random(64))),
    );
    const batch = [...keys].map((id) => ({
      ...change("文/" + id, "📚".repeat(random(60)), 0, random(4) === 0),
      hlc: { wallTimeMs: 1 + random(5), counter: random(3) },
    }));
    const response = await reader.push(batch, device);
    expect(response.status).toBe(200);
    for (const { accepted, winner } of (await response.json<SyncPushResponse>()).results) {
      if (accepted) {
        rowsWritten++;
        bytesWritten += bytes(winner.key) + bytes(winner.value);
      }
    }
    if (round % 4 === 0) expect((await reader.push(batch, device)).status).toBe(200);
    const { results } = await db
      .prepare("SELECT key,value,is_deleted FROM sync_records WHERE user_id=?")
      .bind(reader.id)
      .all<{ key: string; value: string; is_deleted: number }>();
    const live = results.filter((row) => !row.is_deleted);
    const measured = await a.usage();
    expect(measured.storage).toMatchObject({
      liveRows: live.length,
      tombstones: results.length - live.length,
      recordBytes: live.reduce((sum, row) => sum + bytes(row.key) + bytes(row.value), 0),
    });
    expect(measured.namespaces[0].daily).toMatchObject([{ rowsWritten, bytesWritten }]);
  }
  expect(
    await db
      .prepare("SELECT live_rows,record_bytes,tombstones FROM sync_usage_baseline WHERE user_id=?")
      .bind(reader.id)
      .first(),
  ).toEqual({ live_rows: 0, record_bytes: 0, tombstones: 0 });
});

it("rolls the meter back when a later statement fails", async () => {
  const a = await account();
  const reader = await a.scope("reader");
  await db
    .prepare(
      "CREATE TRIGGER refuse_write BEFORE INSERT ON sync_records BEGIN SELECT RAISE(ABORT,'fixture failure'); END",
    )
    .run();
  try {
    expect((await reader.push([change("blocked", "x")])).status).toBe(500);
    expect((await a.usage()).namespaces).toEqual([]);
  } finally {
    await db.prepare("DROP TRIGGER refuse_write").run();
  }
});

it("uses one D1 batch and changes at most one aggregate for 500 winners or a replay", async () => {
  const a = await account();
  const path = "/api/apps/reader/sync/v3";
  const state = await (await a.get(path + "/state")).text();
  const changes = Array.from({ length: 500 }, (_, i) => change("key/" + i, "x".repeat(1024)));
  const trace: { changes: number[]; resultBytes: number[]; reads: number[]; writes: number[] }[] =
    [];
  // Inspect real D1 results before the adapter turns them into a wire response.
  const database = new Proxy(db, {
    get(target, key) {
      if (key === "batch")
        return async (statements: D1PreparedStatement[]) => {
          const batch = await target.batch(statements);
          trace.push({
            changes: batch.map((r) => r.meta.changes),
            resultBytes: batch.map((r) => bytes(JSON.stringify(r.results))),
            reads: batch.map((r) => r.meta.rows_read),
            writes: batch.map((r) => r.meta.rows_written),
          });
          return batch;
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const bindings = { ...(env as Bindings), DATABASE: database };
  for (let pass = 0; pass < 2; pass++) {
    const response = await worker.fetch(
      new Request("http://localhost:8792" + path + "/push", {
        method: "POST",
        body: JSON.stringify({ changes }),
        headers: {
          Cookie: a.cookie,
          "Content-Type": "application/json",
          "X-Device-ID": "test",
          "X-Sync-Scope": state,
        },
      }),
      bindings,
    );
    expect(response.status).toBe(200);
    await response.body?.cancel();
  }
  console.log("D1 usage fixture", JSON.stringify(trace));
  expect(trace.map((batch) => batch.changes)).toEqual([
    [1, 500, 0],
    [0, 0, 0],
  ]);
  expect(trace.map((batch) => batch.writes[0])).toEqual([1, 0]);
  for (const batch of trace) expect(batch.reads[0]).toBeLessThanOrEqual(2 * changes.length + 1);
  expect(trace[0].resultBytes[1]).toBeLessThan(10_000);
  expect(trace[0].resultBytes[2]).toBeGreaterThan(500 * 1024);
});
