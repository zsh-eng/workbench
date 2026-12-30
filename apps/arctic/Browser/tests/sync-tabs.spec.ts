import { expect, test, type Page } from "@playwright/test";

// Separate JS heaps with the same origin and account. Pause the first
// push between snapshot and acknowledgement, then read from disk again.
test("a stale reply cannot erase a different tab's newer edit", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  const profile = crypto.randomUUID();
  await open(page, profile);
  await open(other, profile);
  const put = (tab: typeof page, title: string) =>
    tab.evaluate(
      (title) =>
        window.store.write([{ key: "k", value: JSON.stringify({ title }) }]),
      title,
    );
  await put(page, "first");
  const sent = await page.evaluate(() => window.store.getPendingChanges());
  // A stale clock checkpoint and a backwards wall clock must not reuse a version.
  await other.evaluate((key) => {
    localStorage.removeItem(key);
    Date.now = () => 1;
  }, profile);
  await put(other, "second");
  await page.evaluate(async (sent) => {
    const winner = { ...sent[0]!, deviceId: "same", serverSeq: 1 };
    await window.store.reconcilePushResults(sent, [winner]);
    await window.store.applyRemoteRecords([winner]);
  }, sent);
  await other.close();
  await open(page, profile);
  expect(
    await page.evaluate(() => [
      window.store.view("k")?.value,
      window.store.pendingCount,
    ]),
  ).toEqual(['{"title":"second"}', 1]);
  const retry = await page.evaluate(() => window.store.getPendingChanges());
  expect(retry[0]!.hlc).toEqual({
    wallTimeMs: sent[0]!.hlc.wallTimeMs,
    counter: sent[0]!.hlc.counter + 1,
  });
  await page.evaluate(
    (batch) =>
      window.store.reconcilePushResults(batch, [
        { ...batch[0]!, deviceId: "same", serverSeq: 2 },
      ]),
    retry,
  );
  await open(page, profile);
  expect(
    await page.evaluate(() => [
      window.store.view("k")?.value,
      window.store.pendingCount,
    ]),
  ).toEqual(['{"title":"second"}', 0]);
});

async function open(tab: Page, profile: string) {
  await tab.goto("/library");
  await tab.evaluate(async (user) => {
    const base = "/src/sync/";
    const { openDatabase } = await import(base + "idb.ts");
    const { RecordStorage } = await import(base + "storage.ts");
    const db = await openDatabase(user);
    const clock = {
      read: () =>
        JSON.parse(
          localStorage.getItem(user) ??
            '{"deviceId":"same","hlc":{"wallTimeMs":0,"counter":0},"pullCursor":0,"bootstrapped":false}',
        ),
      write: (s: unknown) => localStorage.setItem(user, JSON.stringify(s)),
    };
    const store = new RecordStorage(db, "arctic", clock);
    await store.load();
    Object.assign(window, { store, db });
  }, profile);
}
test("tabs compose field edits, see peer commits and ignore a delayed older winner", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  const profile = crypto.randomUUID();
  await open(page, profile);
  await open(other, profile);
  const seed = {
    deviceId: "seed",
    serverSeq: 1,
    key: "k",
    schemaVersion: 1,
    hlc: { wallTimeMs: 100, counter: 0 },
    value: '{"title":"start"}',
    isDeleted: false,
  };
  await page.evaluate((row) => window.store.applyRemoteRecords([row]), seed);
  await Promise.all([
    page.evaluate(() => window.store.edit("k", { title: "now" })),
    other.evaluate(() => window.store.edit("k", { starred: true })),
  ]);
  const view = (tab: Page) =>
    tab.evaluate(() => JSON.parse(window.store.view("k")?.value ?? "null"));
  for (const tab of [page, other])
    await expect.poll(() => view(tab)).toEqual({ title: "now", starred: true });
  const sent = await other.evaluate(() => window.store.getPendingChanges());
  expect(sent).toHaveLength(1);
  await page.evaluate(async (sent) => {
    await window.store.reconcilePushResults(sent, [
      { ...sent[0]!, deviceId: "same", serverSeq: 2 },
    ]);
  }, sent);
  await other.evaluate((row) => window.store.applyRemoteRecords([row]), seed);
  await open(page, profile);
  expect(await view(page)).toEqual({ title: "now", starred: true });
  expect(await page.evaluate(() => window.store.pendingCount)).toBe(0);
});

test("restore probes only pending overlaps and keeps a newer edit", async ({
  page,
}) => {
  const profile = crypto.randomUUID();
  await open(page, profile);
  const counts = await page.evaluate(async () => {
    const store = window.store;
    const rows = Array.from({ length: 500 }, (_, i) => ({
      deviceId: "seed",
      serverSeq: i + 1,
      key: String(i),
      schemaVersion: 1,
      hlc: { wallTimeMs: 1, counter: 0 },
      value: '{"title":"remote"}',
      isDeleted: false,
    }));
    let reads = 0;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === "outbox") reads++;
      return get.call(this, key);
    };
    try {
      await store.applyRemoteRecords(rows);
      const empty = reads;
      await store.write([
        { key: "499", value: '{"title":"mine"}' },
        { key: "unrelated", value: "{}" },
      ]);
      reads = 0;
      await store.applyRemoteRecords(rows);
      return [empty, reads];
    } finally {
      IDBObjectStore.prototype.get = get;
    }
  });
  expect(counts).toEqual([0, 1]);
  await open(page, profile);
  expect(
    await page.evaluate(() => [
      window.store.view("499")?.value,
      window.store.pendingCount,
    ]),
  ).toEqual(['{"title":"mine"}', 2]);
});

declare global {
  interface Window {
    store: import("../src/sync/storage").RecordStorage;
  }
}

test("late acceptance of a Chrome save preserves a subsequent Undo or favourite", async ({
  page,
}) => {
  const profile = crypto.randomUUID();
  await open(page, profile);
  await page.evaluate(async () => {
    const { store } = window;
    const value = JSON.stringify({ saved: true, savedAt: 12 });
    await store.write([
      { key: "library/remove", value, initialOnly: true },
      { key: "library/keep", value, initialOnly: true },
    ]);
    const batch = await store.getPendingChanges();
    await store.write([{
      key: "library/remove", value, isDeleted: true, undoInitialBy: "same",
    }]);
    await store.edit("library/keep", { favourite: true });
    await store.reconcilePushResults(
      batch,
      batch.map((item, i) => ({ ...item, deviceId: "same", serverSeq: i + 1 })),
    );
  });
  await open(page, profile);
  const pending = await page.evaluate(() => window.store.getPendingChanges());
  expect(pending).toHaveLength(2);
  expect(pending.find((r) => r.key === "library/remove")?.isDeleted).toBe(true);
  const keep = pending.find((r) => r.key === "library/keep")!;
  expect(JSON.parse(keep.value)).toEqual({
    saved: true, savedAt: 12, favourite: true,
  });
});
