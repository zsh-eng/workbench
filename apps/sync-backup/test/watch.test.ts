import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { articleId, newLinkRecords, toSwift } from "@workbench/arctic-links";
import { createSyncPullStream, type SyncRecord } from "@zsh-eng/local-sync";
import { writerLock } from "../src/lock";
import { arcticTextReaction, commandReaction, type Reaction } from "../src/reactions";
import { Store } from "../src/store";
import { watch } from "../src/watch";

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));
  return port;
}

async function waitFor<T>(
  fn: () => Promise<T | false | null | undefined> | T | false | null | undefined,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await Bun.sleep(100);
  }
  throw Error(`Timed out after ${timeoutMs} ms`);
}

test(
  "wb watch receives real DO WebSocket pokes, fetches Arctic text, and runs custom shell reactions",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-watch-e2e-"));
    const dataDir = join(dir, "mirror");
    const workerDir = join(dir, "worker");
    const hookOut = join(dir, "hook.jsonl");
    const service = resolve(import.meta.dirname, "../../sync-server");
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const config = join(dir, "wrangler.json");
    writeFileSync(
      config,
      JSON.stringify({
        name: "workbench-watch-test",
        main: join(service, "src/index.ts"),
        compatibility_date: "2026-04-01",
        compatibility_flags: ["nodejs_compat"],
        workers_dev: false,
        d1_databases: [
          {
            binding: "DATABASE",
            database_name: "workbench-watch-test",
            database_id: "00000000-0000-0000-0000-000000000095",
            migrations_dir: join(service, "migrations"),
          },
        ],
        r2_buckets: [{ binding: "FILES", bucket_name: "workbench-watch-test" }],
        durable_objects: {
          bindings: [{ name: "SYNC_NOTIFIER", class_name: "SyncNotifier" }],
        },
        migrations: [{ tag: "v1", new_sqlite_classes: ["SyncNotifier"] }],
        vars: {
          BASE_URL: origin,
          APP_ORIGINS: origin,
          BETTER_AUTH_SECRET: "disposable-watch-local-test-secret-2026",
          LOCAL_DEVELOPMENT: "true",
        },
      }),
      { mode: 0o600 },
    );

    const wrangler = join(service, "node_modules/.bin/wrangler");
    let server: ReturnType<typeof spawn> | undefined;
    let logs = "";
    const controller = new AbortController();
    let watchPromise: Promise<unknown> | undefined;

    try {
      const migrate = Bun.spawn(
        [
          wrangler,
          "d1",
          "migrations",
          "apply",
          "workbench-watch-test",
          "--config",
          config,
          "--local",
          "--persist-to",
          workerDir,
        ],
        { cwd: service, stdout: "pipe", stderr: "pipe" },
      );
      if (await migrate.exited) {
        throw Error(
          (await new Response(migrate.stdout).text()) +
            (await new Response(migrate.stderr).text()),
        );
      }

      server = spawn(
        wrangler,
        [
          "dev",
          "--config",
          config,
          "--local",
          "--persist-to",
          workerDir,
          "--port",
          String(port),
        ],
        { cwd: service, detached: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      server.stdout?.on("data", (d) => {
        logs = (logs + d).slice(-8000);
      });
      server.stderr?.on("data", (d) => {
        logs = (logs + d).slice(-8000);
      });

      await waitFor(async () => {
        if (server!.exitCode !== null) throw Error("Worker exited: " + logs);
        try {
          return (
            await fetch(`${origin}/health`, {
              signal: AbortSignal.timeout(1000),
            })
          ).ok;
        } catch {
          return false;
        }
      }, 60_000);

      // Sign up a synthetic user and mint a CLI token via device flow.
      const signUp = await fetch(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({
          email: "watch-test@example.com",
          password: "disposable-password-123",
          name: "Watch Test",
        }),
      });
      expect(signUp.status).toBe(200);
      const cookie = signUp.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");

      const grant = (await (
        await fetch(`${origin}/api/cli/device`, { method: "POST" })
      ).json()) as { device_code: string; user_code: string };
      expect(
        (
          await fetch(`${origin}/api/cli/approve`, {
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
      // Wait out the 5 s token poll floor once (or exchange right after).
      await Bun.sleep(5100);
      const tokenRes = (await (
        await fetch(`${origin}/api/cli/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_code: grant.device_code }),
        })
      ).json()) as { access_token: string };
      const token = tokenRes.access_token;
      expect(token.startsWith("wb_")).toBe(true);

      const events: Record<string, unknown>[] = [];
      const longBody = `<p>${"Sea ice forms across the strait in winter and drifts south. ".repeat(25)}</p>`;
      const readCalls: string[] = [];

      watchPromise = watch({
        origin,
        token,
        directory: dataDir,
        signal: controller.signal,
        debounceMs: 50,
        pollIntervalMs: 60_000,
        connectedPollIntervalMs: 60_000,
        reactions: [
          arcticTextReaction({
            read: {
              async read(url) {
                readCalls.push(url);
                if (url.includes("paywalled")) {
                  return {
                    title: "Locked",
                    words: 40,
                    problem: "paywall preview",
                  };
                }
                return {
                  title: "Realtime Floe",
                  html: longBody,
                  words: 275,
                  byline: "Jane Doe",
                };
              },
              async close() {},
            },
          }),
          commandReaction({
            name: "audit-hook",
            command: `cat >> ${JSON.stringify(hookOut)}`,
            namespaces: ["arctic", "arctic-annotations"],
          }),
        ],
        onEvent: (event) => events.push(event),
      });

      // Wait for real WebSocket connection to SyncNotifier DO.
      await waitFor(() =>
        events.some((e) => e.event === "connected" && e.transport === "websocket"),
      );

      // Once watch settles idle after opening, writerLock must be free
      // (coexists with wb sync / hourly).
      await waitFor(() => {
        try {
          const unlock = writerLock(dataDir);
          unlock();
          return true;
        } catch {
          return false;
        }
      }, 5_000);

      // A second concurrent watcher must fail cleanly.
      await expect(
        watch({
          origin,
          token,
          directory: dataDir,
          reactions: [],
          once: true,
        }),
      ).rejects.toThrow("Another wb watch is running");

      // Push a new saved Arctic link from a simulated iPhone.
      const arcticScope = await (
        await fetch(`${origin}/api/apps/arctic/sync/v3/state`, {
          headers: { Cookie: cookie },
        })
      ).text();
      const articleUrl = "https://example.com/realtime-floe";
      const id = await articleId(articleUrl);
      const now = Date.now();
      const records = newLinkRecords(articleUrl, id, {
        title: "Realtime Floe",
        savedAt: toSwift(now),
      });
      const pushLink = await fetch(`${origin}/api/apps/arctic/sync/v3/push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "X-Device-ID": "iphone-sim",
          "X-Sync-Scope": arcticScope,
        },
        body: JSON.stringify({
          changes: records.map((rec, i) => ({
            ...rec,
            isDeleted: false,
            schemaVersion: 1,
            hlc: { wallTimeMs: now, counter: i },
          })),
        }),
      });
      expect(pushLink.status).toBe(200);

      // Verify sub-second wake-up poke, automatic extraction, and upload to arctic-content!
      await waitFor(() =>
        events.some(
          (e) =>
            e.event === "reaction" &&
            e.reaction === "arctic-text" &&
            e.text === "uploaded",
        ),
      );
      expect(events.some((e) => e.event === "poke" && e.namespace === "arctic")).toBe(
        true,
      );
      expect(readCalls).toEqual([articleUrl]);

      // Confirm arctic-content on the real Worker now holds the uploaded copy.
      const contentScope = await (
        await fetch(`${origin}/api/apps/arctic-content/sync/v3/state`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).text();
      const pulled = (await (
        await fetch(
          `${origin}/api/apps/arctic-content/sync/v3/pull?cursor=0&limit=50&excludeOwnDevice=false`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "X-Device-ID": "verify-client",
              "X-Sync-Scope": contentScope,
            },
          },
        )
      ).json()) as { records: { key: string; value: string }[] };
      const copyRec = pulled.records.find((r) => r.key === `content/${id}`);
      expect(copyRec).toBeDefined();
      expect(JSON.parse(copyRec!.value).words).toBe(275);

      // Push an annotation to arctic-annotations -> custom --on-change hook receives it!
      const annScope = await (
        await fetch(`${origin}/api/apps/arctic-annotations/sync/v3/state`, {
          headers: { Cookie: cookie },
        })
      ).text();
      const pushAnn = await fetch(
        `${origin}/api/apps/arctic-annotations/sync/v3/push`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "X-Device-ID": "iphone-sim",
            "X-Sync-Scope": annScope,
          },
          body: JSON.stringify({
            changes: [
              {
                key: "annotation/ANN-1",
                value: JSON.stringify({ note: "Great insight" }),
                isDeleted: false,
                schemaVersion: 1,
                hlc: { wallTimeMs: Date.now(), counter: 0 },
              },
            ],
          }),
        },
      );
      expect(pushAnn.status).toBe(200);

      await waitFor(() => {
        try {
          const lines = readFileSync(hookOut, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as { namespace: string });
          return lines.some((item) => item.namespace === "arctic-annotations");
        } catch {
          return false;
        }
      });

      // Push a paywalled link -> backoff is recorded cleanly in mirror.sqlite.
      const lockedUrl = "https://example.com/paywalled-story";
      const lockedId = await articleId(lockedUrl);
      const lockedRecords = newLinkRecords(lockedUrl, lockedId, {
        title: "Locked",
        savedAt: toSwift(Date.now()),
      });
      await fetch(`${origin}/api/apps/arctic/sync/v3/push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "X-Device-ID": "iphone-sim",
          "X-Sync-Scope": arcticScope,
        },
        body: JSON.stringify({
          changes: lockedRecords.map((rec, i) => ({
            ...rec,
            isDeleted: false,
            schemaVersion: 1,
            hlc: { wallTimeMs: Date.now() + 10, counter: i },
          })),
        }),
      });
      await waitFor(() =>
        events.some(
          (e) =>
            e.event === "reaction" &&
            e.reaction === "arctic-text" &&
            e.reason === "paywall preview",
        ),
      );

      controller.abort();
      await watchPromise;

      // Verify persisted reaction cursors and backoff in mirror.sqlite.
      const store = new Store(dataDir);
      try {
        expect(store.getReactionCursor("arctic-text", "arctic")).toBeGreaterThan(0);
        expect(
          store.getReactionCursor("audit-hook", "arctic-annotations"),
        ).toBeGreaterThan(0);
        const backoff = store.getBackoff("arctic-text", lockedId);
        expect(backoff?.tries).toBe(1);
        expect(backoff?.reason).toBe("paywall preview");
      } finally {
        store.close();
      }
    } finally {
      controller.abort();
      if (watchPromise) await watchPromise.catch(() => {});
      if (server?.pid && server.exitCode === null) {
        const exited = new Promise<void>((r) => server!.once("exit", () => r()));
        process.kill(-server.pid, "SIGTERM");
        await exited;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  },
  90_000,
);

test("wb watch falls back to cursor polling when WS fails and awaits in-flight reactions on abort", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-watch-fallback-"));
  const dataDir = join(dir, "mirror");
  let wsAttempts = 0;
  const records: SyncRecord[] = [];

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/me") {
        return Response.json({
          userId: "u-1",
          user: { email: "u@example.com" },
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      if (url.pathname === "/api/namespaces") {
        return Response.json({ namespaces: ["spaced"] });
      }
      if (url.pathname === "/api/events") {
        wsAttempts++;
        return Response.json(
          { error: "Sync notifications unavailable" },
          { status: 503 },
        );
      }
      const scope = {
        origin: url.origin,
        userId: "u-1",
        namespace: "spaced",
        epoch: "epoch-1",
      };
      const headers = { "X-Sync-Scope": JSON.stringify(scope) };
      if (url.pathname === "/api/apps/spaced/sync/v3/state") {
        return Response.json(scope, { headers });
      }
      if (url.pathname === "/api/apps/spaced/sync/v3/pull-stream") {
        const cursor = Number(url.searchParams.get("cursor") ?? "0");
        const head = Number(
          url.searchParams.get("head") ?? records.at(-1)?.serverSeq ?? 0,
        );
        const rows = records.filter(
          (r) => r.serverSeq > cursor && r.serverSeq <= head,
        );
        async function* pages() {
          yield {
            records: rows,
            cursor: head,
            head,
            hasMore: false,
          };
        }
        return new Response(createSyncPullStream(pages()), {
          headers: { ...headers, "Content-Type": "application/x-ndjson" },
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });

  const controller = new AbortController();
  const seenKeys: string[] = [];
  let coalesceCalls = 0;
  let inFlightStarted = false;
  let inFlightCleanedUp = false;
  let releaseInFlight: (() => void) | undefined;

  const customReaction: Reaction = {
    name: "probe",
    namespaces: ["spaced"],
    startAtHead: true,
    async handle(_ns, changes) {
      for (const change of changes) seenKeys.push(change.key);
      if (changes.some((c) => c.key === JSON.stringify(["cards", "slow"]))) {
        inFlightStarted = true;
        await new Promise<void>((resolve) => {
          releaseInFlight = resolve;
          setTimeout(resolve, 200);
        });
        inFlightCleanedUp = true;
      }
    },
  };

  const coalescedReaction: Reaction = {
    name: "coalesced-probe",
    namespaces: ["spaced"],
    startAtHead: true,
    coalesce: true,
    async handle() {
      coalesceCalls++;
    },
  };

  let watchPromise: Promise<unknown> | undefined;
  try {
    watchPromise = watch({
      origin: server.url.origin,
      token: "wb_test",
      directory: dataDir,
      namespaces: ["spaced"],
      reactions: [customReaction, coalescedReaction],
      debounceMs: 20,
      pollIntervalMs: 220,
      wsReconnectBaseMs: 30,
      wsReconnectMaxMs: 50,
      signal: controller.signal,
    });

    // Wait for several failed WS reconnects (each < pollIntervalMs).
    await waitFor(() => wsAttempts >= 4, 5_000);

    // Push multiple records while WS is failing -> fallback poll must pick them up,
    // and coalesced reaction runs once for the whole batch.
    records.push(
      {
        key: JSON.stringify(["cards", "fallback-1"]),
        value: JSON.stringify({ id: "fallback-1" }),
        isDeleted: false,
        schemaVersion: 1,
        serverSeq: 1,
        hlc: { wallTimeMs: Date.now(), counter: 0 },
        deviceId: "dev-1",
      },
      {
        key: JSON.stringify(["cards", "fallback-2"]),
        value: JSON.stringify({ id: "fallback-2" }),
        isDeleted: false,
        schemaVersion: 1,
        serverSeq: 2,
        hlc: { wallTimeMs: Date.now(), counter: 1 },
        deviceId: "dev-1",
      },
    );
    await waitFor(
      () => seenKeys.includes(JSON.stringify(["cards", "fallback-2"])),
      5_000,
    );
    expect(coalesceCalls).toBe(1);

    // Push a record that keeps a reaction in flight, then abort mid-reaction.
    records.push({
      key: JSON.stringify(["cards", "slow"]),
      value: JSON.stringify({ id: "slow" }),
      isDeleted: false,
      schemaVersion: 1,
      serverSeq: 3,
      hlc: { wallTimeMs: Date.now(), counter: 2 },
      deviceId: "dev-1",
    });
    await waitFor(() => inFlightStarted, 5_000);

    controller.abort();
    await watchPromise;
    expect(inFlightCleanedUp).toBe(true);
    releaseInFlight?.();
  } finally {
    controller.abort();
    releaseInFlight?.();
    if (watchPromise) await watchPromise.catch(() => {});
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});
