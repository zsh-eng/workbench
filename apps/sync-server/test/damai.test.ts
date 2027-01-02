/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import { SELF, env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import type { Bindings } from "../src/env";
import { expect, it } from "vite-plus/test";
import worker from "../src/index";
import { credential, signedIn } from "./accounts";

const runtime = env as Bindings;
const reader = "http://localhost:5175";
const origin = "http://localhost:5277";
const base = "http://localhost:8792";
const call = (path: string, init: RequestInit) => SELF.fetch(base + path, init);
type Envelope = { id: string; data: string };
type Page = { items: Envelope[]; cursor: number; more: boolean };
type Hub = { id: string; userId: string; head: number; key?: string };

function client(cookie: string, name = "a") {
  const path = "/api/damai/" + name + "/";
  function request(route: string, epoch = "", body?: object | ArrayBuffer) {
    return new Request(base + path + route, {
      method: !body ? "GET" : route === "changes" ? "POST" : "PUT",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "X-Damai-Hub": epoch,
        "Content-Type":
          body instanceof ArrayBuffer ? "application/octet-stream" : "application/json",
      },
      body: body instanceof ArrayBuffer ? body : body && JSON.stringify(body),
    });
  }
  const send = (...args: Parameters<typeof request>) => SELF.fetch(request(...args));
  return {
    request,
    send,
    async hub() {
      const response = await send("hub");
      expect(response.status).toBe(200);
      return response.json<Hub>();
    },
    async pair(epoch: string, data = btoa("key check")) {
      const response = await send("key", epoch, { data });
      expect(response.status).toBe(200);
      return (await response.json<{ data: string }>()).data;
    },
    async pull(epoch: string, after = 0) {
      const response = await send("changes?after=" + after, epoch);
      expect(response.status).toBe(200);
      return response.json<Page>();
    },
  };
}

it("isolates the Google callback and Damai requests from other browser and CLI routes", async () => {
  const google = {
    ...runtime,
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
  };
  const login = await worker.fetch(new Request(base + "/login?returnTo=" + origin), google);
  expect(await login.text()).toContain("Continue with Google");
  const auth = await worker.fetch(
    new Request(base + "/api/auth/sign-in/social", {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", callbackURL: origin }),
    }),
    google,
  );
  expect(auth.status).toBe(200);
  const destination = new URL(((await auth.json()) as { url: string }).url);
  expect(destination.origin).toBe("https://accounts.google.com");
  expect(destination.searchParams.get("redirect_uri")).toBe(base + "/api/auth/callback/google");

  const path = "/api/damai/a/hub";
  expect((await call(path, { headers: { Origin: origin } })).status).toBe(401);
  const cookie = await signedIn(call, reader);
  const headers = { Origin: origin, Cookie: cookie };
  const preflight = await call(path, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "x-damai-hub",
    },
  });
  expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain("X-Damai-Hub");
  expect(preflight.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  const me = await call("/api/me", { headers });
  const { userId } = await me.json<{ userId: string }>();
  const response = await call(path, { headers });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect((await response.json<Hub>()).userId).toBe(userId);
  expect((await call("/api/apps/reader/me", { headers })).status).toBe(403);
  for (const from of [reader, "", "https://untrusted.example"])
    expect((await call(path, { headers: { ...headers, Origin: from } })).status).toBe(403);
  expect((await call(path, { headers: { Cookie: cookie } })).status).toBe(403);
  const token = await credential(call, cookie, base);
  expect(
    (await call(path, { headers: { Origin: origin, Authorization: "Bearer " + token } })).status,
  ).toBe(403);
  const pilot = (users?: string) =>
    worker.fetch(new Request(base + path, { headers }), {
      ...runtime,
      LOCAL_DEVELOPMENT: "false",
      DAMAI_USERS: users,
    });
  expect((await pilot()).status).toBe(403);
  expect((await pilot(userId + "x")).status).toBe(403);
  expect((await pilot(userId)).status).toBe(200);
});

it("pins a per-user vault epoch, elects one key and scopes R2 ciphertext to that epoch", async () => {
  const cookie = await signedIn(call, reader);
  const a = client(cookie),
    b = client(cookie, "b"),
    other = client(await signedIn(call, reader));
  const { id } = await a.hub();
  expect((await a.send("changes", id, { items: [{ id: "a", data: "QUJD" }] })).status).toBe(409);
  const keys = await Promise.all([a.pair(id, btoa("first")), a.pair(id, btoa("second"))]);
  expect(keys[0]).toBe(keys[1]);
  expect((await a.hub()).key).toBe(keys[0]);
  const bytes = new TextEncoder().encode("opaque").buffer;
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
  const blob = "blob/" + hash;
  expect((await a.send(blob, id, bytes)).status).toBe(200);
  expect((await a.send(blob, id, bytes)).status).toBe(200);
  expect((await a.send(blob, id, new Uint8Array([1, 2, 3]).buffer)).status).toBe(400);
  expect(await (await a.send(blob, id)).arrayBuffer()).toEqual(bytes);
  for (const peer of [b, other]) {
    const theirs = await peer.hub();
    expect(theirs.id).not.toBe(id);
    expect(theirs.key).toBeUndefined();
    expect((await peer.send("key", id, { data: "QUJD" })).status).toBe(409);
    expect((await peer.send("changes?after=0", id)).status).toBe(409);
    expect((await peer.send(blob, id)).status).toBe(409);
    expect((await peer.send(blob, theirs.id)).status).toBe(404);
    expect((await peer.send(blob, id, bytes)).status).toBe(409);
  }
});

it("rolls back colliding batches and rejects malformed input before publishing", async () => {
  const a = client(await signedIn(call, reader));
  const { id } = await a.hub();
  await a.pair(id);
  const row = { id: "A", data: "QUJD" };
  const push = async (items: unknown) => (await a.send("changes", id, { items })).status;
  for (const invalid of [
    [],
    null,
    {},
    [null],
    [row, row],
    [{ id: "x!", data: "QUJD" }],
    [{ ...row, data: "!???" }],
    [{ ...row, data: "A".repeat(262148) }],
    Array.from({ length: 101 }, (_, i) => ({ ...row, id: String(i) })),
  ])
    expect(await push(invalid)).toBe(400);
  expect(await push([{ ...row, data: "A".repeat(2 * 1024 * 1024) }])).toBe(413);
  expect(await push([row])).toBe(200);
  expect(await push([row])).toBe(200);
  expect(
    await push([
      { ...row, id: "B" },
      { ...row, data: "RERE" },
    ]),
  ).toBe(409);
  expect(await a.pull(id)).toEqual({ items: [row], cursor: 1, more: false });
  expect((await a.send("changes?after=2", id)).status).toBe(409);
  expect((await a.send("changes?after=-1", id)).status).toBe(400);
  expect((await a.send("changes?after=0")).status).toBe(409);
});

it("replays deterministic offline devices, duplicate sends, crashes and stale cursors", async () => {
  const cookie = await signedIn(call, reader);
  for (const seed of [17, 1052, 198094, 8712934]) {
    let state = seed;
    function choose(n: number) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    }
    const a = client(cookie, "seed-" + seed);
    const { id } = await a.hub();
    await a.pair(id);
    const log = new Map<string, Envelope>();
    const devices = Array.from({ length: 3 }, () => ({
      pending: [] as Envelope[],
      local: [] as Envelope[],
    }));
    const send = async (device: (typeof devices)[number], lose: boolean) => {
      const items = device.pending.slice(0, 10);
      if (!items.length) return;
      const response = await a.send("changes", id, { items });
      expect(response.status, "seed " + seed).toBe(200);
      for (const item of items) log.set(item.id, item);
      if (!lose) device.pending.splice(0, items.length);
    };
    const receive = async (device: (typeof devices)[number], lose: boolean) => {
      const page = await a.pull(id, device.local.length);
      const expected = [...log.values()].slice(device.local.length, device.local.length + 100);
      expect(page.items, "seed " + seed).toEqual(expected);
      expect(page.cursor).toBe(device.local.length + expected.length);
      expect(page.more).toBe(page.cursor < log.size);
      if (!lose) device.local.push(...page.items);
    };
    for (let step = 0; step < 275; step++) {
      const device = devices[choose(3)];
      const op = choose(10);
      if (op < 6) device.pending.push({ id: "msg-" + step, data: btoa(seed + "-" + step) });
      else if (op < 8) await send(device, !!choose(2));
      else if (op === 8) await receive(device, !!choose(2));
      else device.local.length = choose(device.local.length + 1);
    }
    for (const device of devices) while (device.pending.length) await send(device, false);
    for (const device of devices) {
      while (device.local.length < log.size) await receive(device, false);
      expect(device.local).toEqual([...log.values()]);
    }
  }
}, 30_000);

it("bounds the pull page by ciphertext bytes even below the row cap", async () => {
  const a = client(await signedIn(call, reader));
  const { id } = await a.hub();
  await a.pair(id);
  const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i), data: "A".repeat(262144) }));
  for (const batch of [items.slice(0, 6), items.slice(6)])
    expect((await a.send("changes", id, { items: batch })).status).toBe(200);
  const page = await a.pull(id);
  expect(page.cursor).toBe(7);
  expect(page.more).toBe(true);
  expect((await a.pull(id, page.cursor)).items).toEqual(items.slice(7));
});

it("only wakes the subscribed account and vault after commits, including changes before connect", async () => {
  const cookie = await signedIn(call, reader);
  const a = client(cookie),
    sibling = client(cookie, "b"),
    other = client(await signedIn(call, reader));
  const { id, userId } = await a.hub();
  const vaults = runtime.DAMAI_VAULTS!;
  const stub = vaults.get(vaults.idFromName(JSON.stringify(["damai", userId, "a"])));
  const b = (await sibling.hub()).id,
    c = (await other.hub()).id;
  // Drain every response before eviction. workerd waits for all HTTP
  // requests, including refused upgrades, to finish before hibernating.
  const push = (target: ReturnType<typeof client>, epoch: string, item: string, data = "QUJD") =>
    target.send("changes", epoch, { items: [{ id: item, data }] }).then(async (response) => {
      await response.arrayBuffer();
      return response;
    });
  await Promise.all([a.pair(id), sibling.pair(b), other.pair(c)]);
  await push(a, id, "first");
  const connect = (token: string, from = origin, epoch = id) =>
    call("/api/damai/a/events?epoch=" + epoch, {
      headers: { Origin: from, Cookie: token, Upgrade: "websocket" },
    }).then(async (response) => {
      if (response.status !== 101) await response.arrayBuffer();
      return response;
    });
  expect((await connect("")).status).toBe(401);
  expect((await connect(cookie, reader)).status).toBe(403);
  expect((await connect(cookie, origin, c)).status).toBe(409);
  expect((await connect(cookie, origin, b)).status).toBe(409);
  expect((await a.send("events?epoch=" + id)).status).toBe(426);
  const response = await connect(cookie);
  expect(response.status).toBe(101);
  const ws = response.webSocket!;
  const events: string[] = [];
  ws.addEventListener("message", (event) => {
    events.push(String(event.data));
  });
  ws.accept();
  try {
    await expect.poll(() => events.length).toBe(1);
    await evictDurableObject(stub);
    expect((await a.hub()).id).toBe(id);
    await push(sibling, b, "second");
    await push(other, c, "second");
    await push(a, id, "first");
    expect((await push(a, id, "first", "REVG")).status).toBe(409);
    await push(a, id, "second");
    await expect.poll(() => events.length).toBe(2);
    expect(events).toEqual(['{"head":1}', '{"head":2}']);
    // Expire the hibernated subscription without advancing the real clock.
    let closed = 0;
    ws.addEventListener("close", (event) => {
      closed = event.code;
    });
    await runInDurableObject(stub, (_, state) => {
      state.getWebSockets()[0].serializeAttachment(1);
    });
    await push(a, id, "third");
    await expect.poll(() => closed).toBe(4001);
    expect(events).toHaveLength(2);
  } finally {
    ws.close(1000, "done");
  }
});
