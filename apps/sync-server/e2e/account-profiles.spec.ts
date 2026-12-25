import { test, expect } from "@playwright/test";
import { libraryRecord, waitForLibrary } from "./library";

const api = `http://localhost:${process.env.SHARED_API_PORT ?? "8792"}`;

for (const app of ["reader", "spaced"] as const) {
  const origin =
    "http://localhost:" +
    (process.env.SHARED_APP_PORT ?? (app === "reader" ? 5175 : 5180));
  test(`${app} keeps a guest and two accounts separate across tabs and interrupted uploads`, async ({
    context,
    page,
  }) => {
    const account = async (
      email = crypto.randomUUID() + "@example.test",
      returning = false,
    ) => {
      await context.clearCookies();
      const response = await context.request.post(
        api + "/api/auth/" + (returning ? "sign-in" : "sign-up") + "/email",
        {
          headers: { Origin: origin },
          data: {
            email,
            name: "Profile test",
            password: "account-profile-fixture",
          },
        },
      );
      expect(response.status()).toBe(200);
      return { id: (await response.json()).user.id as string, email };
    };
    // Same record key in all three libraries. Use the applications' real
    // IndexedDB adapters to capture pending edits, with uploads paused.
    const record = libraryRecord(app, "same");
    await page.goto(origin);
    expect(await record(page, "guest")).toMatchObject({
      title: "guest",
      pending: 1,
    });
    const alice = await account();
    await page.reload({ waitUntil: "commit" });
    await waitForLibrary(page, app, alice.id);
    expect((await record(page)).title).toBeUndefined();
    const second = await context.newPage();
    await second.goto(origin);
    await waitForLibrary(second, app, alice.id);
    const push = api + "/api/apps/" + app + "/sync/v3/push";
    await context.route(push, (route) => route.abort("failed"));
    expect(await record(page, "private")).toMatchObject({
      title: "private",
      pending: 1,
    });
    // A reachable server confirms session loss. Both tabs reopen the
    // original local guest library. Neither tab should inherit Alice's row.
    await context.clearCookies();
    await page.reload({ waitUntil: "commit" });
    for (const tab of [page, second])
      await expect(async () => {
        expect(await record(tab)).toMatchObject({ title: "guest", pending: 1 });
      }).toPass({ timeout: 15000 });
    const bob = await account();
    await page.reload({ waitUntil: "commit" });
    await waitForLibrary(page, app, bob.id);
    await waitForLibrary(second, app, bob.id);
    for (const tab of [page, second]) {
      const copy = await record(tab);
      expect(copy.title).toBeUndefined();
      expect(copy.pending).toBe(0);
    }
    expect((await record(second, "other")).title).toBe("other");
    await account(alice.email, true);
    await page.reload({ waitUntil: "commit" });
    await waitForLibrary(page, app, alice.id);
    await waitForLibrary(second, app, alice.id);
    expect(await record(second)).toMatchObject({
      title: "private",
      pending: 1,
    });
    await context.unroute(push);
    await second.close();
    await page.reload({ waitUntil: "commit" });
    await expect(async () => {
      expect(await record(page)).toMatchObject({
        title: "private",
        pending: 0,
      });
    }).toPass({ timeout: 15000 });

    // Losing IndexedDB alone must not let an old cursor skip the restore.
    await page.goto("about:blank");
    const cdp = await context.newCDPSession(page);
    await cdp.send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "indexeddb",
    });
    await cdp.detach();
    await page.goto(origin);
    await expect(async () => {
      expect((await record(page)).title).toBe("private");
    }).toPass({ timeout: 15000 });
  });
}
