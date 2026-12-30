import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { expect, it } from "vite-plus/test";
import { digest } from "../src/cli-auth";
import worker from "../src/index";
import { signedIn } from "./accounts";

const origin = "http://localhost:8792";

async function call(path: string, init?: RequestInit) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(origin + path, init),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function cliTokenFor(cookie: string): Promise<string> {
  const grant = (await (
    await call("/api/cli/device", { method: "POST" })
  ).json()) as { device_code: string; user_code: string };
  expect(
    (
      await call("/api/cli/approve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: origin,
        },
        body: JSON.stringify({ user_code: grant.user_code }),
      })
    ).status,
  ).toBe(200);
  await env.DATABASE.prepare(
    "UPDATE cli_device_grants SET last_poll=0 WHERE device_hash=?",
  )
    .bind(await digest(grant.device_code))
    .run();
  const exchanged = (await (
    await call("/api/cli/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_code: grant.device_code }),
    })
  ).json()) as { access_token: string };
  return exchanged.access_token;
}

function nextMessage(ws: WebSocket, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for WebSocket message")),
      timeoutMs,
    );
    const onMessage = (event: MessageEvent) => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      resolve(String(event.data));
    };
    ws.addEventListener("message", onMessage);
  });
}

it("rejects unauthenticated and non-WebSocket /api/events requests", async () => {
  expect((await call("/api/events")).status).toBe(401);
  const cookie = await signedIn(call, origin);
  const token = await cliTokenFor(cookie);
  expect(
    (
      await call("/api/events", {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status,
  ).toBe(426);
});

it("pushes wake-up notifications over hibernatable WebSocket scoped per user", async () => {
  const cookieA = await signedIn(call, origin);
  const tokenA = await cliTokenFor(cookieA);
  const cookieB = await signedIn(call, origin);

  // Connect User A via CLI credential.
  const upgrade = await call("/api/events", {
    headers: {
      Authorization: `Bearer ${tokenA}`,
      Upgrade: "websocket",
    },
  });
  expect(upgrade.status).toBe(101);
  const ws = upgrade.webSocket!;
  ws.accept();

  try {
    // Keepalive ping/pong via hibernation auto-response.
    const pong = nextMessage(ws);
    ws.send("ping");
    expect(await pong).toBe("pong");

    // Scope User A & User B for arctic namespace.
    const scopeA = await (
      await call("/api/apps/arctic/sync/v3/state", {
        headers: { Cookie: cookieA },
      })
    ).text();
    const scopeB = await (
      await call("/api/apps/arctic/sync/v3/state", {
        headers: { Cookie: cookieB },
      })
    ).text();

    const received: string[] = [];
    ws.addEventListener("message", (event) => {
      received.push(String(event.data));
    });

    // Push from User B must NOT notify User A.
    const pushB = await call("/api/apps/arctic/sync/v3/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieB,
        "X-Device-ID": "iphone-b",
        "X-Sync-Scope": scopeB,
      },
      body: JSON.stringify({
        changes: [
          {
            key: "article/B1",
            value: JSON.stringify({ url: "https://example.com/b" }),
            isDeleted: false,
            schemaVersion: 1,
            hlc: { wallTimeMs: Date.now(), counter: 0 },
          },
        ],
      }),
    });
    expect(pushB.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(received).toHaveLength(0);

    // Push from User A notifies User A with namespace, cursor, and deviceId.
    const waitA = nextMessage(ws);
    const now = Date.now();
    const pushA = await call("/api/apps/arctic/sync/v3/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieA,
        "X-Device-ID": "iphone-a",
        "X-Sync-Scope": scopeA,
      },
      body: JSON.stringify({
        changes: [
          {
            key: "article/A1",
            value: JSON.stringify({ url: "https://example.com/a" }),
            isDeleted: false,
            schemaVersion: 1,
            hlc: { wallTimeMs: now, counter: 0 },
          },
        ],
      }),
    });
    expect(pushA.status).toBe(200);
    const notification = JSON.parse(await waitA) as {
      type: string;
      namespace: string;
      cursor: number;
      deviceId: string;
    };
    expect(notification).toEqual({
      type: "sync",
      namespace: "arctic",
      cursor: expect.any(Number),
      deviceId: "iphone-a",
    });
    expect(notification.cursor).toBeGreaterThan(0);

    // Re-pushing an older/unaccepted change does not emit a second notification.
    const countBefore = received.length;
    const stalePush = await call("/api/apps/arctic/sync/v3/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieA,
        "X-Device-ID": "iphone-a",
        "X-Sync-Scope": scopeA,
      },
      body: JSON.stringify({
        changes: [
          {
            key: "article/A1",
            value: JSON.stringify({ url: "https://example.com/stale" }),
            isDeleted: false,
            schemaVersion: 1,
            hlc: { wallTimeMs: now - 10_000, counter: 0 },
          },
        ],
      }),
    });
    expect(stalePush.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(received.length).toBe(countBefore);
  } finally {
    ws.close(1000, "done");
  }
});

it("binds browser signals to a trusted origin, cookie, stream and other devices", async () => {
  const cookie = await signedIn(call, origin);
  const state = async (namespace: string) =>
    (
      await call("/api/apps/" + namespace + "/sync/v3/state", {
        headers: { Cookie: cookie },
      })
    ).text();
  const reader = await state("reader");
  const spaced = await state("spaced");
  const headers = { Cookie: cookie, Upgrade: "websocket", Origin: origin };
  const path =
    "/api/apps/reader/events?device=phone&epoch=" + JSON.parse(reader).epoch;
  expect((await call("/api/events", { headers })).status).toBe(403);
  expect(
    (
      await call(path, {
        headers: { ...headers, Origin: "https://untrusted.invalid" },
      })
    ).status,
  ).toBe(403);
  expect(
    (await call(path, { headers: { Cookie: cookie, Upgrade: "websocket" } }))
      .status,
  ).toBe(403);
  expect(
    (
      await call(path, {
        headers: { ...headers, Cookie: await signedIn(call, origin) },
      })
    ).status,
  ).toBe(409);
  const upgrade = await call(path, { headers });
  expect(upgrade.status).toBe(101);
  const ws = upgrade.webSocket!;
  ws.accept();
  const messages: string[] = [];
  ws.addEventListener("message", (event) => {
    messages.push(String(event.data));
  });
  const push = async (scope: string, device: string) => {
    const response = await call(
      "/api/apps/" + JSON.parse(scope).namespace + "/sync/v3/push",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "X-Device-ID": device,
          "X-Sync-Scope": scope,
        },
        body: JSON.stringify({
          changes: [
            {
              key: device,
              value: "{}",
              isDeleted: false,
              schemaVersion: 1,
              hlc: { wallTimeMs: Date.now(), counter: 0 },
            },
          ],
        }),
      },
    );
    expect(response.status).toBe(200);
  };
  const papers = await state("papers");
  const cli = (await call("/api/events", {
    headers: {
      Authorization: "Bearer " + await cliTokenFor(cookie),
      Upgrade: "websocket",
    },
  })).webSocket!;
  const paperSocket = (await call(
    "/api/apps/papers/events?device=phone&epoch=" + JSON.parse(papers).epoch,
    { headers },
  )).webSocket!;
  cli.accept();
  paperSocket.accept();
  try {
    // The browser sees its own Papers stream, but a CLI subscriber cannot
    // learn even the device and cursor of a namespace it cannot read.
    const cliHint = nextMessage(cli);
    const paperHint = nextMessage(paperSocket);
    await push(papers, "mac");
    expect(await paperHint).toBe("sync");
    await push(spaced, "mac");
    expect(JSON.parse(await cliHint).namespace).toBe("spaced");
    await push(reader, "phone");
    const remote = nextMessage(ws);
    await push(reader, "mac");
    expect(await remote).toBe("sync");
    const fence = nextMessage(ws);
    ws.send("ping");
    expect(await fence).toBe("pong");
    expect(messages).toEqual(["sync", "pong"]);
  } finally {
    cli.close();
    paperSocket.close();
    ws.close();
  }
});
