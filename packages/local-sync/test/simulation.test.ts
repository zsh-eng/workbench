import "fake-indexeddb/auto";
import { IndexedRecords } from "@zsh-eng/local-sync/indexed";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import {
  createNamespacedHttpClient,
  createSyncClientState,
  encodeSyncKey,
  nextSyncHlcBatch,
  SyncClient,
  type SyncClientState,
} from "@zsh-eng/local-sync";
import { createIndexedScopeGuard, RecordSyncStorage } from "@zsh-eng/local-sync/indexed";
import { host, ORIGIN } from "./sync-host";

type Row = { id: string; title: string; isDeleted: boolean };
class Replica extends IndexedRecords {
  get notes() {
    return this.table<Row>("notes");
  }
  constructor(name: string) {
    super(name, 1, {
      notes: "id",
      _sync_outbox: "key",
      metadata: "key",
    });
  }
}

const tables = { notes: { schemaVersion: 1 } };

function replica(server: ReturnType<typeof host>, deviceId: string) {
  let state = createSyncClientState(deviceId);
  const store = {
    read: () => state,
    write: (next: SyncClientState) => {
      state = next;
    },
  };
  const db = new Replica("simulation-" + deviceId);
  const raw = new Replica(db.name);
  onTestFinished(async () => {
    db.close();
    await raw.delete();
  });
  let now = 1000;
  db.captureWrites(tables, (count) => nextSyncHlcBatch(count, store, now));
  const storage = new RecordSyncStorage({ db: raw, tables });
  const connect = (
    send: typeof fetch = server.fetch,
    expectedUserId = "user",
    signal?: AbortSignal,
  ) =>
    new SyncClient({
      remote: createNamespacedHttpClient({
        origin: ORIGIN,
        namespace: "library",
        stateStore: store,
        fetch: send,
        expectedUserId,
        guardScope: createIndexedScopeGuard(raw, "metadata"),
        signal,
      }).remote,
      storage,
      signal,
      stateStore: store,
    });
  return {
    db,
    store,
    connect,
    deviceId,
    setTime: (ms: number) => {
      now = ms;
    },
  };
}

it("uses one request on a warm idle pass and two when writing, even after reconnect", async () => {
  const server = host();
  const a = replica(server, "a");
  const trace = async () => {
    await a.connect().sync();
    return server.requests.splice(0);
  };
  const cold = await trace();
  const idle = await trace();
  await a.db.notes.put({ id: "one", title: "new", isDeleted: false });
  const write = await trace();
  expect({ cold, idle, write }).toEqual({
    cold: ["/sync/v3/state", "/sync/v3/pull-stream"],
    idle: ["/sync/v3/pull-stream"],
    write: ["/sync/v3/pull-stream", "/sync/v3/push"],
  });
});

it("leaves an unacknowledged edit pending if the device changes during a push", async () => {
  const server = host();
  const a = replica(server, "a");
  await a.db.notes.put({ id: "one", title: "draft", isDeleted: false });
  const sync = a.connect(async (input, init) => {
    const response = await server.fetch(input, init);
    if (String(input).endsWith("/push")) a.store.write(createSyncClientState("other"));
    return response;
  });
  await expect(sync.sync()).rejects.toMatchObject({ name: "SyncScopeError" });
  expect(await a.db._sync_outbox.count()).toBe(1);
  expect(a.store.read()).toEqual(createSyncClientState("other"));
});

it("prevents writes from committing on a changed epoch, including between pull and push", async () => {
  for (const during of [false, true]) {
    const server = host();
    const a = replica(server, during ? "midpass" : "before");
    await a.connect().sync();
    await a.db.notes.put({ id: "one", title: "draft", isDeleted: false });
    const before = a.store.read();
    const pending = await a.db._sync_outbox.toArray();
    if (!during) server.resetEpoch();
    const client = a.connect(async (input, init) => {
      const response = await server.fetch(input, init);
      if (String(input).includes("/pull-stream")) server.resetEpoch();
      return response;
    });
    await expect(client.sync()).rejects.toMatchObject({ status: 409 });
    expect(a.store.read()).toEqual(before);
    expect(await a.db._sync_outbox.toArray()).toEqual(pending);
    const other = replica(server, "other-" + during);
    expect((await other.connect().sync()).pulled).toBe(0);
  }
});

it("refuses a bound scope for another origin or namespace before sending", async () => {
  const server = host();
  const a = replica(server, "a");
  await a.connect().sync();
  const initial = a.store.read();
  server.requests.length = 0;
  for (const mismatch of [{ origin: "https://other.test" }, { namespace: "other" }]) {
    a.store.write({ ...initial, scope: { ...initial.scope!, ...mismatch } });
    await expect(a.connect().sync()).rejects.toMatchObject({
      name: "SyncScopeError",
    });
  }
  expect(server.requests).toEqual([]);
});

it("never binds an empty local profile to another signed-in user", async () => {
  const server = host();
  const a = replica(server, "a");
  const http = createNamespacedHttpClient({
    origin: ORIGIN,
    namespace: "library",
    expectedUserId: "someone-else",
    stateStore: a.store,
    fetch: server.fetch,
  });
  await expect(http.remote.getScope!()).rejects.toMatchObject({
    name: "SyncScopeError",
  });
  expect(a.store.read().scope).toBeUndefined();
  await a.connect().sync();
  server.requests.length = 0;
  await expect(
    http.request("/files/new", { method: "PUT", body: "private" }, false),
  ).rejects.toMatchObject({ name: "SyncScopeError" });
  expect(server.requests).toEqual([]);
});

it.each([false, true])("checks the outbox epoch after cursor loss (reset=%s)", async (reset) => {
  const server = host();
  const a = replica(server, "before");
  await a.connect().sync();
  await a.db.notes.put({ id: "draft", title: "pending", isDeleted: false });
  const pending = await a.db._sync_outbox.toArray();
  // Simulate a restart after losing only localStorage, with a fresh HTTP
  // client and a new device. The records and their local metadata survive.
  a.store.write(createSyncClientState("after"));
  server.requests.length = 0;
  if (reset) {
    server.resetEpoch();
    await expect(a.connect().sync()).rejects.toMatchObject({
      name: "SyncScopeError",
    });
    const files = createNamespacedHttpClient({
      origin: ORIGIN,
      namespace: "library",
      stateStore: a.store,
      expectedUserId: "user",
      guardScope: createIndexedScopeGuard(a.db, "metadata"),
      fetch: server.fetch,
    });
    await expect(
      files.request("/files/new", { method: "PUT", body: "private" }),
    ).rejects.toMatchObject({ name: "SyncScopeError" });
    expect(server.requests).toEqual(["/sync/v3/state", "/sync/v3/state"]);
    expect(a.store.read()).toEqual(createSyncClientState("after"));
    expect(await a.db._sync_outbox.toArray()).toEqual(pending);
  } else {
    expect((await a.connect().sync()).pushed).toBe(1);
    expect(await a.db._sync_outbox.count()).toBe(0);
  }
});

it("two tabs cannot claim one outbox for different accounts", async () => {
  const a = replica(host(), "tab");
  const second = new Replica(a.db.name);
  try {
    const pin = (db: Replica, userId: string) =>
      createIndexedScopeGuard(
        db,
        "metadata",
      )({
        origin: ORIGIN,
        userId,
        namespace: "library",
        epoch: "one",
      });
    const claims = await Promise.allSettled([pin(a.db, "alice"), pin(second, "bob")]);
    expect(claims.filter((c) => c.status === "fulfilled")).toHaveLength(1);
    expect(claims.find((c) => c.status === "rejected")).toMatchObject({
      reason: { name: "SyncScopeError" },
    });
  } finally {
    second.close();
  }
});

type Device = ReturnType<typeof replica>;

/** Model only local intent. The server and each replica must independently
 * reach the maximum (wall time, logical counter, device id) for every key. */
function model() {
  const winners = new Map<string, { version: [number, number, string]; row: Row }>();
  return {
    async edit(device: Device, row: Row) {
      await device.db.notes.put(row);
      const change = await device.db._sync_outbox.get(encodeSyncKey("notes", row.id));
      expect(JSON.parse(change!.value)).toEqual(row);
      const { wallTimeMs, counter } = change!.hlc;
      const old = winners.get(row.id)?.version;
      if (
        !old ||
        wallTimeMs > old[0] ||
        (wallTimeMs === old[0] &&
          (counter > old[1] || (counter === old[1] && device.deviceId > old[2])))
      ) {
        winners.set(row.id, {
          version: [wallTimeMs, counter, device.deviceId],
          row,
        });
      }
    },
    rows: () =>
      Array.from(winners.keys())
        .sort()
        .map((key) => winners.get(key)!.row),
  };
}

function numberOption(name: string, fallback: number, min: number) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(n) || n < min || n > 0xffffffff)
    throw new Error(`Invalid ${name}=${n}`);
  return n;
}

const first = numberOption("SYNC_SEED", 1, 0);
const runs = numberOption("SYNC_RUNS", 6, 1);
const steps = numberOption("SYNC_STEPS", 36, 1);

for (let i = 0; i < runs; i++) {
  const seed = (first + i) >>> 0;
  it(`converges after partitions, restarts and lost replies (seed ${seed})`, async () => {
    // No sleeps. A seed chooses the client, operation, key and fault boundary.
    let state = seed;
    const pick = (n: number) => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const server = host();
    const stranger = host("other");
    const devices = ["a", "b", "c"].map((id) => replica(server, id));
    const oracle = model();
    const trace: string[] = [];
    try {
      for (let step = 0; step < steps; step++) {
        const device = devices[pick(devices.length)]!;
        const id = String(pick(4));
        const op = pick(11);
        const before = device.store.read();
        device.setTime(1000 + pick(4));
        const edit = (isDeleted: boolean) =>
          oracle.edit(device, { id, title: `edit-${step}`, isDeleted });
        trace.push(
          `${step} ${device.deviceId} ${["put", "put", "delete", "sync", "offline", "lost-ack", "race", "restart", "pull", "cookie-swap", "cancel-ack"][op]} ${id}`,
        );
        if (op < 3) await edit(op === 2);
        else if (op === 7) {
          device.db.close();
          await device.db.open();
        } else if (op === 8) await device.connect().pull();
        else if (op === 9) {
          const pending = await device.db._sync_outbox.toArray();
          await expect(device.connect(stranger.fetch).sync()).rejects.toMatchObject(
            before.scope ? { status: 409 } : { name: "SyncScopeError" },
          );
          expect(device.store.read()).toEqual(before);
          expect(await device.db._sync_outbox.toArray()).toEqual(pending);
        } else {
          const cancellation = new AbortController();
          if (op === 5 || op === 6 || op === 10) await edit(false);
          const client = device.connect(
            async (input, init) => {
              if (op === 4) throw new TypeError("partition");
              const reply = await server.fetch(input, init);
              if (String(input).endsWith("/push") && reply.ok) {
                if (op === 5) throw new TypeError("reply lost after commit");
                if (op === 6) await edit(true);
                if (op === 10) cancellation.abort();
              }
              return reply;
            },
            "user",
            cancellation.signal,
          );
          const pass = client.sync();
          expect(client.sync()).toBe(pass);
          if (op === 10) {
            await expect(pass).rejects.toMatchObject({ name: "AbortError" });
            expect(await device.db._sync_outbox.get(encodeSyncKey("notes", id))).toBeDefined();
          } else if (op === 4 || op === 5)
            await expect(pass).rejects.toMatchObject({
              name: "SyncNetworkError",
            });
          else await pass;
        }
        const after = device.store.read();
        expect(after.pullCursor).toBeGreaterThanOrEqual(before.pullCursor);
        if (before.bootstrapped) expect(after.bootstrapped).toBe(true);
      }
      const isolated = replica(stranger, "isolated");
      await isolated.connect(stranger.fetch, "other").sync();
      expect(await isolated.db.notes.count()).toBe(0);
      // With no new edits, one round drains every outbox. A second round
      // learns the writes committed after each replica's last pull.
      for (const d of devices) await d.connect().sync();
      for (const d of [...devices, replica(server, "fresh")]) {
        const client = d.connect();
        await client.sync();
        expect(await d.db._sync_outbox.count()).toBe(0);
        expect(await d.db.notes.toArray()).toEqual(oracle.rows());
        expect(await client.sync()).toEqual({
          pulled: 0,
          skipped: 0,
          pushed: 0,
        });
      }
    } catch (cause) {
      throw new Error(`SYNC_SEED=${seed} SYNC_RUNS=1 SYNC_STEPS=${steps}\n${trace.join("\n")}`, {
        cause,
      });
    }
  }, 30000);
}

it("allows a longer file transfer without changing scope or later request deadlines", async () => {
  const a = replica(host(), "transfer");
  const account = new AbortController();
  const signals: AbortSignal[] = [];
  const scope = { origin: ORIGIN, userId: "user", namespace: "library", epoch: "one" };
  const http = createNamespacedHttpClient({
    origin: ORIGIN,
    namespace: "library",
    stateStore: a.store,
    signal: account.signal,
    fetch: async (_, init) => {
      signals.push(init!.signal!);
      return Response.json(scope, { headers: { "X-Sync-Scope": JSON.stringify(scope) } });
    },
  });
  const deadline = vi.spyOn(AbortSignal, "timeout");
  try {
    const caller = new AbortController();
    await http.request("/files/large", { timeoutMs: 120_000, signal: caller.signal });
    await http.request("/files/small", {}, false);
    expect(deadline.mock.calls).toEqual([[30_000], [120_000], [30_000]]);
    caller.abort();
    expect(signals[1]!.aborted).toBe(true);
    expect(signals[2]!.aborted).toBe(false);
    account.abort();
    expect(signals[2]!.aborted).toBe(true);
  } finally {
    deadline.mockRestore();
  }
});
