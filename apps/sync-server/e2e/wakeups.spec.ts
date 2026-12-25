import { expect, test, type Page } from "@playwright/test";
import { libraryRecord, waitForLibrary } from "./library";

const api = `http://localhost:${process.env.SHARED_API_PORT ?? "8792"}`;
for (const app of ["reader", "spaced"] as const) {
  const origin = `http://localhost:${process.env.SHARED_APP_PORT ?? (app === "reader" ? 5175 : 5180)}`;

  test(`${app} shares a socket across tabs and catches remote edits after handover`, async ({
    page,
    context,
    browser,
  }) => {
    const signup = await context.request.post(api + "/api/auth/sign-up/email", {
      headers: { Origin: origin },
      data: {
        email: crypto.randomUUID() + "@example.test",
        name: "Socket test",
        password: "socket-test-fixture",
      },
    });
    expect(signup.status()).toBe(200);
    const owner = (await signup.json()).user.id;
    const second = await context.newPage();
    const connections: Page[] = [];
    const frames: Page[] = [];
    for (const tab of [page, second]) {
      tab.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname !== `/api/apps/${app}/events`)
          return;
        connections.push(tab);
        socket.on("framereceived", ({ payload }) => {
          if (payload === "sync") frames.push(tab);
        });
      });
      await tab.goto(origin, { waitUntil: "commit" });
      await waitForLibrary(tab, app, owner);
      await expect.poll(() => connections.length).toBe(1);
    }
    expect(connections[0]).toBe(page);
    // Same session on a second device with a fresh IndexedDB and device ID.
    const remote = await browser.newContext({
      storageState: { cookies: await context.cookies(), origins: [] },
    });
    try {
      const sender = await remote.newPage();
      await sender.goto(origin, { waitUntil: "commit" });
      await waitForLibrary(sender, app, owner);
      for (const [i, tab] of [page, second].entries()) {
        if (i === 1) await page.close();
        await expect.poll(() => connections.length).toBe(i + 1);
        expect(connections[i]).toBe(tab);
        const id = "remote-" + i;
        const record = libraryRecord(app, id);
        await record(sender, id);
        await sender.evaluate(async (app) => {
          const path =
            app === "reader"
              ? "/src/lib/sync-service.ts"
              : "/src/lib/sync/engine.ts";
          const module = await import(path);
          const controller =
            app === "reader"
              ? module.syncService.controller
              : module.spacedSync;
          await controller.syncNow();
        }, app);
        await expect.poll(() => frames.length).toBe(i + 1);
        expect(frames[i]).toBe(tab);
        await expect.poll(async () => (await record(tab)).title).toBe(id);
      }
      expect(connections).toHaveLength(2);
    } finally {
      await remote.close();
    }
  });
}
