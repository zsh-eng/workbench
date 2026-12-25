import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  SyncHttpError,
  SyncNetworkError,
  SyncScopeError,
  classifySyncFailure,
  createSyncController,
  describeSyncStatus,
  type SyncControllerOptions,
  type SyncNetworkEvent,
} from "@zsh-eng/local-sync";

/** The device's network as the browser reports it. */
function fakeNetwork(online = true) {
  const listeners = new Set<(event: SyncNetworkEvent) => void>();
  const network = {
    online,
    shown: true,
    isVisible: () => network.shown,
    hide() {
      network.shown = false;
      for (const listener of listeners) listener("hidden");
    },
    isOnline: () => network.online,
    subscribe(listener: (event: SyncNetworkEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: boolean) {
      network.online = next;
      for (const listener of listeners) listener(next ? "online" : "offline");
    },
    visible() {
      network.shown = true;
      for (const listener of listeners) listener("visible");
    },
  };
  return network;
}

/** A server whose answers the test chooses, one attempt at a time. */
function fakeServer() {
  const attempts: {
    resolve: () => void;
    reject: (error: unknown) => void;
    signal: AbortSignal;
  }[] = [];
  let answer: (() => Promise<void>) | undefined;
  const run: SyncControllerOptions["run"] = ({ signal }) => {
    if (answer) return answer();
    return new Promise<void>((resolve, reject) => attempts.push({ resolve, reject, signal }));
  };
  return {
    run,
    attempts,
    /** Answer every later attempt at once, instead of holding it. */
    answerWith(next: () => Promise<void>) {
      answer = next;
    },
    last() {
      return attempts.at(-1)!;
    },
  };
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const offlineFetch = () => new TypeError("Failed to fetch");
const unauthorized = () => new SyncHttpError(401);
const ada = { userId: "ada", name: "Ada", email: "ada@example.test" };
const summary = (controller: ReturnType<typeof createSyncController>) =>
  describeSyncStatus(controller.getSnapshot(), Date.now());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sync status", () => {
  it("subscribes only for a visible confirmed session and coalesces wakeups", async () => {
    const network = fakeNetwork();
    const run = vi.fn(async () => {});
    const stop = vi.fn();
    const wakeups = vi.fn((_owner: string, _wake: () => void) => stop);
    const controller = createSyncController({ network, run, wakeups });
    controller.start();
    await controller.drain();
    expect(wakeups).not.toHaveBeenCalled();
    controller.confirmSignedIn(ada);
    await controller.drain();
    expect(wakeups).toHaveBeenCalledTimes(1);
    const [owner, wake] = wakeups.mock.calls[0]!;
    expect(owner).toBe(ada.userId);
    run.mockClear();
    wake();
    wake();
    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(1);
    network.hide();
    expect(stop).toHaveBeenCalledTimes(1);
    network.visible();
    expect(wakeups).toHaveBeenCalledTimes(2);
    network.set(false);
    expect(stop).toHaveBeenCalledTimes(2);
    network.set(true);
    await controller.drain();
    expect(wakeups).toHaveBeenCalledTimes(3);
    controller.signOut();
    expect(stop).toHaveBeenCalledTimes(3);
    controller.dispose();
  });

  it("a signed-in device that starts offline says Offline, never Sign in, and syncs when the network returns", async () => {
    const storage = memoryStorage();
    const network = fakeNetwork();
    const server = fakeServer();
    server.answerWith(async () => {});
    const persist = { storage, key: "app/sync-status" };
    const first = createSyncController({ run: server.run, network, persist });
    first.confirmSignedIn(ada, "session-1");
    first.start();
    await first.drain();
    first.dispose();

    // Restart without a network: the identity and last sync come from this device.
    network.online = false;
    const restarted = createSyncController({
      run: server.run,
      network,
      persist,
    });
    restarted.start();
    restarted.setPending(2);
    expect(restarted.getSnapshot().auth).toEqual({
      status: "signed-in",
      user: ada,
      confirmed: false,
    });
    expect(summary(restarted)).toMatchObject({
      kind: "offline",
      label: "Offline",
      detail: "2 changes are saved on this device. They sync when you are back online.",
    });

    network.set(true);
    expect(restarted.getSnapshot().running).toBe(true);
    await restarted.drain();
    restarted.setPending(0);
    expect(restarted.getSnapshot()).toMatchObject({
      connection: "online",
      auth: { status: "signed-in", confirmed: true },
    });
    expect(summary(restarted).label).toBe("Synced just now");
  });

  it("a pass that ends after the device went offline leaves it Offline", async () => {
    const network = fakeNetwork();
    const server = fakeServer();
    const controller = createSyncController({ run: server.run, network });
    controller.confirmSignedIn(ada, "session-1");
    controller.start();
    expect(controller.getSnapshot().running).toBe(true);
    // Its last request has returned; the network drops before the pass ends.
    network.set(false);
    server.last().resolve();
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      connection: "offline",
      failure: null,
    });
    expect(summary(controller).label).toBe("Offline");
  });

  it("a device with no remembered identity cannot tell, so it stays unknown offline", () => {
    const controller = createSyncController({
      run: fakeServer().run,
      network: fakeNetwork(false),
    });
    controller.start();
    expect(controller.getSnapshot().auth.status).toBe("unknown");
    expect(summary(controller).kind).toBe("offline");
  });

  it("an unreachable server never signs the user out: it backs off, says so after the retry fails, and recovers", async () => {
    const server = fakeServer();
    const network = fakeNetwork();
    const controller = createSyncController({
      run: server.run,
      network,
      user: ada,
      random: () => 1,
    });
    controller.start();
    server.last().reject(offlineFetch());
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      connection: "unreachable",
      auth: { status: "signed-in" },
      failures: 1,
      retryAt: Date.now() + 2_000,
    });
    // One failure can be a blip: named, but not raised.
    expect(summary(controller)).toMatchObject({
      label: "Couldn't reach the server",
      detail: "Retrying in 2 s.",
      attention: false,
    });

    await vi.advanceTimersByTimeAsync(1_999);
    expect(server.attempts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.attempts).toHaveLength(2);
    server.last().reject(new DOMException("Timed out", "TimeoutError"));
    await controller.drain();
    expect(controller.getSnapshot().retryAt).toBe(Date.now() + 4_000);
    expect(summary(controller).attention).toBe(true);

    // Returning to the tab does not bypass the backoff.
    network.visible();
    expect(server.attempts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(4_000);
    server.last().resolve();
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      connection: "online",
      failures: 0,
      failure: null,
      retryAt: null,
    });
  });

  it("a 401 ends the session and pauses automatic sync until a new session is confirmed", async () => {
    const network = fakeNetwork();
    const server = fakeServer();
    const controller = createSyncController({ run: server.run, network });
    controller.confirmSignedIn(ada, "old");
    controller.start();
    controller.setPending(1);
    server.last().reject(unauthorized());
    await controller.drain();
    expect(controller.getSnapshot().auth).toEqual({
      status: "expired",
      user: ada,
    });
    expect(summary(controller)).toMatchObject({
      label: "Sign in again to sync",
      detail: "Your session ended. 1 change is saved on this device.",
      action: "sign-in",
    });

    // Reconnecting, waiting and repeating the refused session do not retry.
    network.set(false);
    network.set(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    controller.confirmSignedIn(ada, "old");
    expect(server.attempts).toHaveLength(1);
    expect(controller.getSnapshot().auth.status).toBe("expired");

    controller.confirmSignedIn(ada, "new");
    expect(server.attempts).toHaveLength(2);
    server.last().resolve();
    await controller.drain();
    expect(controller.getSnapshot().auth.status).toBe("signed-in");
  });

  it("a 401 for credentials replaced during the attempt keeps the new session and retries with it", async () => {
    const server = fakeServer();
    const controller = createSyncController({
      run: server.run,
      network: fakeNetwork(),
    });
    controller.confirmSignedIn(ada, "old");
    controller.start();
    controller.confirmSignedIn(ada, "new");
    server.attempts[0]!.reject(unauthorized());
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().auth.status).toBe("signed-in");
    expect(server.attempts).toHaveLength(2);
    server.last().resolve();
    await controller.drain();
    expect(controller.getSnapshot().failure).toBeNull();
  });

  // SyncStates.tla's bug before the fix: an attempt leaves without a valid
  // cookie, you sign in in another tab, the session check confirms it, and
  // the attempt's 401 arrives last. The session check is the newer answer.
  it.each([
    ["no remembered account", undefined, "session-2"],
    ["a remembered account and no session id", ada, undefined],
  ])(
    "a 401 that arrives after the session check confirmed a session keeps it, with %s",
    async (_, user, session) => {
      const server = fakeServer();
      const controller = createSyncController({
        run: server.run,
        network: fakeNetwork(),
        user,
      });
      controller.start();
      controller.confirmSignedIn(ada, session);
      server.attempts[0]!.reject(unauthorized());
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.getSnapshot().auth.status).toBe("signed-in");
      expect(server.attempts).toHaveLength(2);

      // The rerun carries the new cookie; a 401 to it does end the session.
      server.last().reject(unauthorized());
      await controller.drain();
      expect(controller.getSnapshot().auth.status).toBe("expired");
      expect(server.attempts).toHaveLength(2);
    },
  );

  it("a session ended elsewhere recovers with a manual sync after signing in in another tab", async () => {
    const server = fakeServer();
    const controller = createSyncController({
      run: server.run,
      network: fakeNetwork(),
      user: ada,
    });
    controller.start();
    server.last().reject(unauthorized());
    await controller.drain();
    const manual = controller.syncNow();
    server.last().resolve();
    expect(await manual).toEqual({ outcome: "synced" });
    expect(controller.getSnapshot().auth).toEqual({
      status: "signed-in",
      user: ada,
      confirmed: true,
    });
  });

  describe("back from the sign-in redirect", () => {
    /** A device whose session ended, where the user then left to sign in again. */
    async function leftToSignIn() {
      const persist = { storage: memoryStorage(), key: "app/sync-status" };
      const server = fakeServer();
      const open = () =>
        createSyncController({
          run: server.run,
          network: fakeNetwork(),
          persist,
        });
      const page = open();
      page.confirmSignedIn(ada, "old");
      page.start();
      server.last().reject(unauthorized());
      await page.drain();
      expect(summary(page).label).toBe("Sign in again to sync");
      page.beginSignIn();
      page.dispose();
      return { server, open };
    }

    it("reads neither signed in nor Sign in again until the session check answers, across reloads", async () => {
      const { server, open } = await leftToSignIn();
      vi.advanceTimersByTime(30_000);
      let page = open();
      expect(page.getSnapshot().auth).toEqual({ status: "unknown" });
      expect(summary(page)).toMatchObject({ action: null, attention: false });
      page.dispose();

      // A reload before the answer is still the same return.
      page = open();
      expect(page.getSnapshot().auth.status).toBe("unknown");
      page.confirmSignedIn(ada, "new");
      expect(page.getSnapshot().auth).toEqual({
        status: "signed-in",
        user: ada,
        confirmed: true,
      });
      page.start();
      server.last().resolve();
      await page.drain();
      page.dispose();

      // The return is over: the next ended session says so on the next load.
      page = open();
      page.start();
      server.last().reject(unauthorized());
      await page.drain();
      page.dispose();
      expect(open().getSnapshot().auth).toEqual({
        status: "expired",
        user: ada,
      });
    });

    it("says a first sign-in is under way, across reloads, until the session check answers or ten minutes pass", () => {
      const persist = { storage: memoryStorage(), key: "app/sync-status" };
      const open = () =>
        createSyncController({
          run: fakeServer().run,
          network: fakeNetwork(),
          persist,
        });
      let page = open();
      expect(page.signingIn()).toBe(false);
      page.beginSignIn();
      page.dispose();

      page = open();
      expect(page.getSnapshot().auth).toEqual({ status: "unknown" });
      expect(page.signingIn()).toBe(true);
      page.confirmSignedOut();
      expect(page.signingIn()).toBe(false);
      page.dispose();
      expect(open().signingIn()).toBe(false);

      page = open();
      page.beginSignIn();
      page.dispose();
      vi.advanceTimersByTime(10 * 60_000);
      expect(open().signingIn()).toBe(false);
    });

    it("ends a sign-in that did not leave the page when the server answers that there is no session", () => {
      const persist = { storage: memoryStorage(), key: "app/sync-status" };
      const open = () =>
        createSyncController({
          run: fakeServer().run,
          network: fakeNetwork(),
          persist,
        });
      const page = open();
      page.confirmSignedOut();
      expect(page.getSnapshot().auth).toEqual({ status: "signed-out" });
      page.beginSignIn();
      expect(page.signingIn()).toBe(true);
      page.confirmSignedOut();
      expect(page.signingIn()).toBe(false);
      page.dispose();
      expect(open().signingIn()).toBe(false);
    });

    it("keeps the remembered user when the server answers that there is no session", async () => {
      const { open } = await leftToSignIn();
      const page = open();
      page.confirmSignedOut();
      expect(page.getSnapshot().auth).toEqual({ status: "expired", user: ada });
      expect(summary(page).label).toBe("Sign in again to sync");
    });

    it("signs in the remembered user when an attempt succeeds first, and ends it on a 401", async () => {
      const { server, open } = await leftToSignIn();
      const page = open();
      page.start();
      server.last().resolve();
      await page.drain();
      expect(page.getSnapshot().auth).toEqual({
        status: "signed-in",
        user: ada,
        confirmed: true,
      });
      page.dispose();

      const again = open();
      again.start();
      server.last().reject(unauthorized());
      await again.drain();
      expect(again.getSnapshot().auth).toEqual({
        status: "expired",
        user: ada,
      });
    });

    it("is not a return when the page loads long after the sign-in began", async () => {
      const { open } = await leftToSignIn();
      vi.advanceTimersByTime(11 * 60_000);
      expect(open().getSnapshot().auth).toEqual({
        status: "expired",
        user: ada,
      });
    });
  });

  it("maintenance waits for Retry-After, and an upgrade or account change stops automatic sync", async () => {
    const server = fakeServer();
    const controller = createSyncController({
      run: server.run,
      network: fakeNetwork(),
      user: ada,
    });
    controller.start();
    server.last().reject(
      new SyncHttpError(
        503,
        new Response(null, {
          status: 503,
          headers: { "Retry-After": "120" },
        }),
      ),
    );
    await controller.drain();
    expect(controller.getSnapshot().retryAt).toBe(Date.now() + 120_000);
    expect(summary(controller)).toMatchObject({
      label: "Sync paused for maintenance",
      detail: "Retrying in 2 min.",
    });

    await vi.advanceTimersByTimeAsync(120_000);
    server.last().reject(new SyncHttpError(410));
    await controller.drain();
    expect(summary(controller)).toMatchObject({
      kind: "upgrade-required",
      action: "reload",
    });
    expect(controller.getSnapshot().retryAt).toBeNull();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(server.attempts).toHaveLength(2);

    void controller.syncNow();
    server.last().reject(new SyncScopeError("Sync account changed"));
    await controller.drain();
    expect(summary(controller).kind).toBe("account-changed");
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(server.attempts).toHaveLength(3);
  });

  it("keeps pending edits on a storage rejection and waits for a manual retry", async () => {
    const server = fakeServer();
    const controller = createSyncController({ run: server.run, network: fakeNetwork(), user: ada });
    controller.start();
    controller.setPending(3);
    server.last().reject(new SyncHttpError(402));
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      pending: 3,
      retryAt: null,
      failure: { kind: "rejected", status: 402 },
    });
    expect(summary(controller).detail).toContain("storage limit");
    controller.requestSync();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(server.attempts).toHaveLength(1);
    const manual = controller.syncNow();
    server.last().resolve();
    await manual;
    expect(controller.getSnapshot().failure).toBeNull();
    controller.dispose();
  });

  it("local changes sync soon while healthy, wait for the backoff while failing, and a stop cancels without failing", async () => {
    const server = fakeServer();
    const controller = createSyncController({
      run: server.run,
      network: fakeNetwork(),
      user: ada,
      intervalMs: 0,
    });
    controller.start();
    server.last().resolve();
    await controller.drain();

    controller.requestSync(1_000);
    await vi.advanceTimersByTimeAsync(999);
    expect(server.attempts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.attempts).toHaveLength(2);
    // A change during the attempt runs one more after it.
    controller.requestSync(0);
    server.last().reject(new SyncNetworkError("Truncated sync stream"));
    await controller.drain();
    controller.requestSync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.attempts).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.attempts).toHaveLength(3);
    controller.stop();
    expect(server.last().signal.aborted).toBe(true);
    server.last().reject(new DOMException("Aborted", "AbortError"));
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      running: false,
      failures: 1,
      retryAt: null,
    });
  });

  it("signing out forgets the identity and the last sync on this device", async () => {
    const storage = memoryStorage();
    const persist = { storage, key: "app/sync-status" };
    const server = fakeServer();
    server.answerWith(async () => {});
    const controller = createSyncController({
      run: server.run,
      network: fakeNetwork(),
      persist,
    });
    controller.confirmSignedIn(ada);
    await controller.syncNow();
    controller.signOut();
    const restarted = createSyncController({
      run: server.run,
      network: fakeNetwork(),
      persist,
    });
    expect(restarted.getSnapshot()).toMatchObject({
      auth: { status: "unknown" },
      lastSyncedAt: null,
    });
  });
});

describe("failure classification", () => {
  it("names what the client does next, and never calls a bug a network failure", () => {
    const kinds = [
      new TypeError("Failed to fetch"),
      new TypeError("Load failed"),
      new TypeError("Cannot read properties of undefined (reading 'id')"),
      new SyncHttpError(401),
      { status: 401 },
      new SyncHttpError(409),
      new SyncHttpError(413),
      new SyncHttpError(429),
      new SyncHttpError(503),
      new SyncHttpError(502),
      new Error("QuotaExceededError"),
    ].map((error) => classifySyncFailure(error)?.kind);
    expect(kinds).toEqual([
      "network",
      "network",
      "failed",
      "unauthorized",
      "unauthorized",
      "account-changed",
      "rejected",
      "server",
      "server",
      "server",
      "failed",
    ]);
    expect(classifySyncFailure(new DOMException("Stopped", "AbortError"))).toBeNull();
  });
});

describe("connection and account transitions", () => {
  it.each(["success", "failure"])("ignores late %s after switching account", async (reply) => {
    const server = fakeServer();
    const persist = { storage: memoryStorage(), key: "status" };
    const controller = createSyncController({
      network: fakeNetwork(),
      run: server.run,
      persist,
      user: ada,
    });
    const first = controller.syncNow();
    server.last().resolve();
    await first;
    controller.setPending(5);
    const late = controller.syncNow();
    controller.confirmSignedIn({ userId: "bob" });
    expect(server.last().signal.aborted).toBe(true);
    if (reply === "success") server.last().resolve();
    else server.last().reject(new SyncHttpError(503));
    expect(await late).toEqual({ outcome: "cancelled" });
    for (const page of [controller, createSyncController({ run: server.run, persist })])
      expect(page.getSnapshot()).toMatchObject({
        auth: { user: { userId: "bob" } },
        pending: 0,
        lastSyncedAt: null,
        failure: null,
      });
  });

  it("cancels a pass on confirmed session loss and preserves the owner's pending count", async () => {
    const server = fakeServer();
    const controller = createSyncController({
      network: fakeNetwork(),
      run: server.run,
      user: ada,
    });
    controller.setPending(2);
    controller.start();
    controller.confirmSignedOut();
    expect(server.last().signal.aborted).toBe(true);
    server.last().resolve();
    await controller.drain();
    expect(controller.getSnapshot()).toMatchObject({
      pending: 2,
      lastSyncedAt: null,
      auth: { status: "expired" },
    });
    controller.signOut();
    expect(controller.getSnapshot().pending).toBe(0);
  });

  it("coalesces flapping while a disconnected pass drains", async () => {
    const network = fakeNetwork();
    const server = fakeServer();
    const controller = createSyncController({ network, run: server.run });
    controller.start();
    for (let i = 0; i < 10; i++) {
      network.set(false);
      network.set(true);
    }
    expect(server.attempts).toHaveLength(1);
    expect(server.last().signal.aborted).toBe(true);
    server.last().reject(offlineFetch());
    await vi.advanceTimersByTimeAsync(0);
    network.set(true);
    network.visible();
    server.last().resolve();
    await controller.drain();
    await vi.advanceTimersByTimeAsync(100);
    expect(server.attempts).toHaveLength(2);
    expect(controller.getSnapshot().failure).toBeNull();
  });

  it("suspends idle polls in the background, flushes writes and catches up once", async () => {
    const network = fakeNetwork();
    const run = vi.fn(async () => {});
    const controller = createSyncController({ network, run });
    controller.start();
    await controller.drain();
    network.hide();
    await vi.advanceTimersByTimeAsync(600000);
    expect(run).toHaveBeenCalledTimes(1);
    controller.requestSync();
    await vi.advanceTimersByTimeAsync(600000);
    expect(run).toHaveBeenCalledTimes(2);
    network.visible();
    network.visible();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30000);
    expect(run).toHaveBeenCalledTimes(4);
  });
});

it("rejects a late recovery after another confirmed sign-out and does not restart a disposed controller", async () => {
  const server = fakeServer();
  const controller = createSyncController({
    run: server.run,
    network: fakeNetwork(),
    user: ada,
  });
  controller.confirmSignedOut();
  const manual = controller.syncNow();
  controller.confirmSignedOut();
  const queued = controller.syncNow();
  controller.dispose();
  server.last().resolve();
  expect(await manual).toEqual({ outcome: "cancelled" });
  expect(await queued).toEqual({ outcome: "cancelled" });
  expect(controller.getSnapshot().auth.status).toBe("expired");
  expect(server.attempts).toHaveLength(1);
});

it("continues periodic flushes while a hidden tab has pending records", async () => {
  const network = fakeNetwork();
  const run = vi.fn(async () => {});
  const controller = createSyncController({ network, run });
  controller.start();
  await controller.drain();
  network.hide();
  controller.setPending(1);
  await vi.advanceTimersByTimeAsync(30000);
  expect(run).toHaveBeenCalledTimes(2);
  controller.setPending(0);
  await vi.advanceTimersByTimeAsync(90000);
  expect(run).toHaveBeenCalledTimes(2);
});
