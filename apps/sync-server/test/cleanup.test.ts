/// <reference lib="es2024.promise" />
/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import {
  createScheduledController,
  env,
  reset,
  applyD1Migrations,
  type D1Migration,
} from "cloudflare:test";
import { beforeEach, expect, it } from "vite-plus/test";
import xxhash from "xxhash-wasm";
import worker from "../src/index";
import { cleanFiles } from "../src/cleanup";
import { objectPath } from "../src/quota";
import type { Bindings } from "../src/env";
import { signedIn } from "./accounts";

beforeEach(async () => {
  await reset();
  await applyD1Migrations(db, (env as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

const runtime = env as Bindings;
const { DATABASE: db, FILES: bucket } = runtime;
const DAY = 86_400_000;
const run = (sql: string) => db.prepare(sql).run();
const enable = () => run("UPDATE sync_cleanup SET mode='delete'");
const drift = () => db.prepare("SELECT count(*) AS n FROM sync_usage_drift").first("n");
async function fixture() {
  const call = async (path: string, init: RequestInit, bindings = runtime) =>
    worker.fetch(new Request("http://localhost:8792" + path, init), bindings);
  const cookie = await signedIn(call, "http://localhost:5175");
  const base = "/api/apps/reader";
  const state = await (await call(base + "/sync/v3/state", { headers: { cookie } })).text();
  const user = JSON.parse(state).userId as string;
  const hash = await xxhash();
  const id = (body: string) => "xxh64:" + hash.h64(body).toString(16).padStart(16, "0");
  const file = (method: string, body: string, bindings = runtime) =>
    call(
      base + "/files/" + id(body),
      {
        method,
        body: method === "PUT" ? body : undefined,
        headers: { cookie, "X-Sync-Scope": state },
      },
      bindings,
    );
  async function put(text: string) {
    const response = await file("PUT", text);
    expect(response.status).toBe(200);
    return (await response.json<{ r2Key: string }>()).r2Key;
  }
  return { user, id, file, put };
}

it("audits by default, reclaims once through cron, and releases both limits without erasing activity", async () => {
  const { file, put } = await fixture();
  await run("UPDATE sync_policy SET enabled=1,max_rows=2,max_r2_bytes=7");
  const key = await put("old");
  const keep = await put("keep");
  expect((await file("DELETE", "old")).status).toBe(204);
  expect((await file("PUT", "new")).status).toBe(402);
  const deleted = await db
    .prepare("SELECT deleted_at FROM file_storage WHERE deleted_at IS NOT NULL")
    .first<number>("deleted_at");
  const due = deleted! + 30 * DAY;
  expect(await cleanFiles(runtime, due - 1)).toMatchObject({
    deleted: { count: 0 },
    scan: { untracked: 0 },
  });
  expect(await cleanFiles(runtime, due)).toMatchObject({
    mode: "audit",
    deleted: { count: 1, bytes: 3 },
  });
  expect(await bucket.head(key)).not.toBeNull();
  await enable();
  await run("UPDATE file_storage SET deleted_at=1 WHERE deleted_at IS NOT NULL");
  expect(await cleanFiles({ ...runtime, MIGRATION_MODE: "closed" }, due)).toBeUndefined();
  await worker.scheduled(
    createScheduledController({ scheduledTime: Date.now(), cron: "17 3 * * *" }),
    runtime,
  );
  expect(await bucket.head(key)).toBeNull();
  expect(await bucket.head(keep)).not.toBeNull();
  expect(await cleanFiles(runtime, due)).toMatchObject({
    deleted: { count: 0 },
    orphans: { count: 0 },
  });
  expect(await db.prepare("SELECT stored_rows,r2_bytes FROM sync_capacity").first()).toEqual({
    stored_rows: 1,
    r2_bytes: 4,
  });
  expect(
    await db
      .prepare("SELECT sum(uploads) AS uploads,sum(file_deletes) AS deletes FROM sync_usage_daily")
      .first(),
  ).toEqual({ uploads: 2, deletes: 1 });
  await put("new");
  expect(await drift()).toBe(0);
});

it("retries a lost catalogue deletion, keeps quota charged and protects a restored generation", async () => {
  const { put, file } = await fixture();
  await enable();
  const key = await put("book");
  await file("DELETE", "book");
  await run(
    "CREATE TRIGGER fail_cleanup BEFORE DELETE ON file_storage BEGIN SELECT RAISE(ABORT,'interrupted'); END",
  );
  const due = Date.now() + 31 * DAY;
  await expect(cleanFiles(runtime, due)).rejects.toThrow("interrupted");
  expect(await bucket.head(key)).toBeNull();
  expect(await db.prepare("SELECT sum(retained_bytes) AS n FROM sync_usage_daily").first("n")).toBe(
    4,
  );
  const blocked = await file("PUT", "book");
  expect(blocked.status).toBe(503);
  expect(blocked.headers.get("Retry-After")).toBe("60");
  await run("DROP TRIGGER fail_cleanup");
  await Promise.all([cleanFiles(runtime, due), cleanFiles(runtime, due)]);
  const fresh = await put("book");
  expect(fresh).not.toBe(key);
  await bucket.delete(key);
  expect(await (await file("GET", "book")).text()).toBe("book");
  expect(await drift()).toBe(0);
});

it("expires legacy and current abandoned reservations with and without bytes, leaving recent claims alone", async () => {
  const { id, user, file, put } = await fixture();
  await enable();
  await run(
    "CREATE TRIGGER fail_catalogue BEFORE INSERT ON file_storage BEGIN SELECT RAISE(ABORT,'interrupted'); END",
  );
  expect((await file("PUT", "lost")).status).toBe(500);
  await run("DROP TRIGGER fail_catalogue");
  const pending = await db
    .prepare("SELECT r2_key,created_at FROM sync_uploads")
    .first<{ r2_key: string; created_at: number }>();
  const old = objectPath(user, "reader", id("old"));
  await bucket.put(old, "old");
  await db
    .prepare(
      "INSERT INTO sync_uploads(user_id,namespace,id,bytes,created_at) VALUES (?,'reader',?,3,1),(?,'reader',?,4,1)",
    )
    .bind(user, id("old"), user, id("none"))
    .run();
  const due = pending!.created_at + 7 * DAY;
  expect(await cleanFiles(runtime, due - 1)).toMatchObject({ uploads: { count: 2, bytes: 7 } });
  expect(await bucket.head(old)).toBeNull();
  expect(await bucket.head(pending!.r2_key)).not.toBeNull();
  expect(await cleanFiles(runtime, due)).toMatchObject({ uploads: { count: 1, bytes: 4 } });
  expect(await bucket.head(pending!.r2_key)).toBeNull();
  expect(await put("lost")).not.toBe(pending!.r2_key);
  expect(await drift()).toBe(0);
});

it("only sweeps old managed objects with neither a catalogue entry nor a reservation", async () => {
  const { user, id, put, file } = await fixture();
  await enable();
  const live = await put("live");
  const retained = await put("retained");
  await file("DELETE", "retained");
  const old = objectPath(user, "spaced", id("orphan"));
  const generated = old + "/" + crypto.randomUUID();
  const foreign = "users/" + user + "/apps/other/" + id("other");
  for (const key of [old, generated, foreign]) await bucket.put(key, "orphan");
  const time = Date.now();
  expect(await cleanFiles(runtime, time)).toMatchObject({ orphans: { count: 0 } });
  expect(await cleanFiles(runtime, time + 8 * DAY)).toMatchObject({
    orphans: { count: 2, bytes: 12 },
  });
  for (const key of [live, retained, foreign]) expect(await bucket.head(key)).not.toBeNull();
  for (const key of [old, generated]) expect(await bucket.head(key)).toBeNull();
  expect(await drift()).toBe(0);
});

// Hold real writes at the R2 boundary to choose the exact order of commits.
it.each(["new", "restore"])(
  "prevents a late %s PUT from publishing a retired object",
  async (kind) => {
    const { file, put } = await fixture();
    await enable();
    if (kind === "restore") {
      await put("sample");
      await file("DELETE", "sample");
    }
    const arrived = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    const delayed = new Proxy(bucket, {
      get(target, key) {
        if (key === "put")
          return async (...args: Parameters<R2Bucket["put"]>) => {
            arrived.resolve(args[0]);
            await resume.promise;
            return target.put(...args);
          };
        return Reflect.get(target, key, target);
      },
    });
    const late = file("PUT", "sample", { ...runtime, FILES: delayed });
    const retired = await arrived.promise;
    const due = Date.now() + 31 * DAY;
    await cleanFiles(runtime, due);
    const current = await put("sample");
    expect(current).not.toBe(retired);
    resume.resolve();
    expect((await late).status).toBe(503);
    expect(await bucket.head(retired)).not.toBeNull();
    expect(await cleanFiles(runtime, due)).toMatchObject({
      scan: { untracked: 1 },
      orphans: { count: 0 },
    });
    expect(await cleanFiles(runtime, due + 7 * DAY)).toMatchObject({ orphans: { count: 1 } });
    expect(await bucket.head(retired)).toBeNull();
    expect(await (await file("GET", "sample")).text()).toBe("sample");
    expect(await drift()).toBe(0);
  },
);

it("keeps a retained file charged on R2 failure and restores a deleted file before collection", async () => {
  const { file, put } = await fixture();
  await enable();
  const restored = await put("restored");
  await file("DELETE", "restored");
  expect(await put("restored")).toBe(restored);
  const deleted = await put("gone");
  await file("DELETE", "gone");
  const due = Date.now() + 31 * DAY;
  const failed = new Proxy(bucket, {
    get(target, key) {
      if (key === "delete")
        return async () => {
          throw new Error("R2 unavailable");
        };
      return Reflect.get(target, key, target);
    },
  });
  await expect(cleanFiles({ ...runtime, FILES: failed }, due)).rejects.toThrow("R2 unavailable");
  expect(await bucket.head(deleted)).not.toBeNull();
  expect(await db.prepare("SELECT sum(retained_bytes) AS n FROM sync_usage_daily").first("n")).toBe(
    4,
  );
  await cleanFiles(runtime, due);
  expect(await bucket.head(restored)).not.toBeNull();
  expect(await bucket.head(deleted)).toBeNull();
  expect(await drift()).toBe(0);
});

it("starts grace at discovery, cancels on relink and restarts for replacement bytes", async () => {
  const { user, id, put } = await fixture();
  const key = await put("relinked");
  const replaced = objectPath(user, "reader", id("replaced"));
  await bucket.put(replaced, "first");
  await run("CREATE TABLE snapshot AS SELECT * FROM file_storage");
  await run("DELETE FROM file_storage");
  const now = Date.now() + 90 * DAY;
  expect(await cleanFiles(runtime, now)).toMatchObject({ mode: "audit", scan: { untracked: 2 } });
  expect(await db.prepare("SELECT count(*) n FROM sync_orphans").first("n")).toBe(0);
  await enable();
  expect(await cleanFiles(runtime, now)).toMatchObject({
    scan: { untracked: 2 },
    orphans: { count: 0 },
  });
  await run("INSERT INTO file_storage SELECT * FROM snapshot");
  await bucket.put(replaced, "second");
  expect(await cleanFiles(runtime, now + 7 * DAY)).toMatchObject({ orphans: { count: 0 } });
  expect(await bucket.head(replaced)).not.toBeNull();
  expect(await cleanFiles(runtime, now + 14 * DAY)).toMatchObject({ orphans: { count: 1 } });
  expect(await bucket.head(key)).not.toBeNull();
  expect(await drift()).toBe(0);
});

it("quarantines mismatched paths without blocking other eligible files", async () => {
  const { put, file, id } = await fixture();
  const key = await put("good");
  const bad = await put("bad");
  for (const body of ["bad", "good"]) await file("DELETE", body);
  await db
    .prepare("UPDATE file_storage SET r2_key='unrelated/path' WHERE id=?")
    .bind(id("bad"))
    .run();
  await enable();
  expect(await cleanFiles(runtime, Date.now() + 31 * DAY)).toMatchObject({
    deleted: { count: 1, quarantined: 1 },
  });
  expect(await bucket.head(key)).toBeNull();
  expect(await cleanFiles(runtime, Date.now() + 39 * DAY)).toMatchObject({
    scan: { untracked: 0 },
    orphans: { count: 0 },
  });
  expect(await bucket.head(bad)).not.toBeNull();
  expect(await db.prepare("SELECT purging FROM file_storage").first("purging")).toBe(-1);
  expect(await drift()).toBe(0);
});

it("resumes a bounded audit at the saved R2 cursor without marking or deleting files", async () => {
  const { user, id } = await fixture();
  for (let i = 0; i < 6; i++)
    await bucket.put(objectPath(user, "reader", id(String(i))), String(i));
  // Let R2 create real cursors with small pages for this fixture.
  const paged = new Proxy(bucket, {
    get(target, key) {
      if (key === "list") return (options: R2ListOptions) => target.list({ ...options, limit: 1 });
      return Reflect.get(target, key, target);
    },
  });
  const cursor = () => db.prepare("SELECT cursor FROM sync_cleanup").first("cursor");
  const audit = () => cleanFiles({ ...runtime, FILES: paged }, Date.now());
  expect(await audit()).toMatchObject({ scan: { scanned: 4, untracked: 4 } });
  expect(await cursor()).toBeTruthy();
  expect(await audit()).toMatchObject({ scan: { scanned: 2, untracked: 2 } });
  expect(await cursor()).toBeNull();
  expect(await db.prepare("SELECT count(*) n FROM sync_orphans").first("n")).toBe(0);
  await run("UPDATE sync_cleanup SET mode='off'");
  expect(await audit()).toBeUndefined();
  expect((await bucket.list()).objects).toHaveLength(6);
});
