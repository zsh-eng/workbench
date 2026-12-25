import { test, expect, type BrowserContext, type Page } from "@playwright/test";

// SHARED_APPS=reader SHARED_API_PORT=… SHARED_APP_PORT=… move the stack.
const api = `http://localhost:${process.env.SHARED_API_PORT ?? "8792"}`;
const app = `http://localhost:${process.env.SHARED_APP_PORT ?? "5175"}`;
const reader = `${api}/api/apps/reader`;
const HIGHLIGHTS = 600;
const BOOKS = ["Alder", "Birch", "Cedar"];

/**
 * A migrated account, straight to the server: highlights, then books, so a
 * plain restore commits the books last (pages of 500).
 */
async function seed(context: BrowserContext) {
  const signUp = await context.request.post(`${api}/api/auth/sign-up/email`, {
    headers: { Origin: app },
    data: {
      email: `${crypto.randomUUID()}@example.test`,
      password: "priority-restore-password",
      name: "Priority restore",
    },
  });
  expect(signUp.status()).toBe(200);
  const scope = JSON.stringify(
    await (
      await context.request.get(`${reader}/sync/v3/state`, {
        headers: { Origin: app },
      })
    ).json(),
  );
  let clock = Date.now() - 86_400_000;
  const record = (table: string, row: { id: string }, isDeleted = false) => ({
    key: JSON.stringify([table, row.id]),
    value: JSON.stringify({ ...row, isDeleted }),
    isDeleted,
    schemaVersion: 1,
    hlc: { wallTimeMs: (clock += 1_000), counter: 0 },
  });
  const book = (title: string, index: number) => ({
    id: `priority-book-${index}`,
    sourceFileId: `xxh64:${(0xb00c0000 + index).toString(16).padStart(16, "0")}`,
    title,
    author: "Priority Lab",
    fileSize: 400_000,
    dateAdded: clock,
    metadata: { language: "en" },
    manifest: [],
    spine: [],
    toc: [],
    cover: null,
  });
  const push = async (changes: object[]) => {
    const response = await context.request.post(`${reader}/sync/v3/push`, {
      headers: { Origin: app, "X-Sync-Scope": scope, "X-Device-ID": "phone" },
      data: { changes },
    });
    expect(response.status()).toBe(200);
  };
  const highlights = Array.from({ length: HIGHLIGHTS }, (_, index) =>
    record("highlights", {
      id: `priority-highlight-${index}`,
      bookId: "priority-book-0",
      spineItemId: "chapter-1",
      startOffset: index * 10,
      endOffset: index * 10 + 5,
      selectedText: "text",
      textBefore: "",
      textAfter: "",
      color: "yellow",
      createdAt: clock,
    } as { id: string }),
  );
  await push(highlights.slice(0, 500));
  await push(highlights.slice(500));
  await push(BOOKS.map((title, index) => record("books", book(title, index))));
  return {
    deleteBook: (index: number) =>
      push([record("books", book(BOOKS[index]!, index), true)]),
  };
}

const syncState = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("epub-reader-sync-v2-state"),
    );
    return key ? JSON.parse(localStorage.getItem(key)!) : null;
  });
const bookLink = (page: Page, title: string) =>
  page.getByRole("link", { name: new RegExp(`^Open ${title}`) });

test("a new device shows the books from the priority pull, and a delete in the full pull wins", async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const account = await seed(context);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const pulls: string[] = [];
  await context.route(`${reader}/sync/v3/pull-stream?**`, async (route) => {
    const priority = route.request().url().includes("prefix=");
    pulls.push(priority ? "priority" : "full");
    if (!priority) await held;
    await route.continue();
  });

  const page = await context.newPage();
  await page.goto(app);
  for (const title of BOOKS) await expect(bookLink(page, title)).toBeVisible();
  // The books are on screen while the full pull has not started to commit,
  // and the restore island says the restore goes on.
  expect(await syncState(page)).toMatchObject({
    pullCursor: 0,
    bootstrapped: false,
  });
  const island = page.locator(".ba-island-slot");
  await expect(island.getByRole("status")).toHaveText(
    "Restoring your library…",
  );
  await expect(page.locator(".ba-island")).toHaveText(
    /^Restoring library\s*3 books$/,
  );

  // Another device deletes a book before the full pull reaches the server.
  await account.deleteBook(2);
  release();
  await expect
    .poll(async () => (await syncState(page))?.bootstrapped, {
      timeout: 30_000,
    })
    .toBe(true);
  await expect(bookLink(page, "Cedar")).toHaveCount(0);
  await expect(bookLink(page, "Alder")).toBeVisible();
  await expect(island).toHaveAttribute("data-island", "rest");
  const counts = await page.evaluate(async () => {
    const path = "/src/lib/sync-v2/db.ts";
    const { syncV2SyncDb: db } = await import(path);
    return {
      highlights: await db.table("highlights").count(),
      liveBooks: (await db.table("books").toArray()).filter(
        (row: { isDeleted: boolean }) => !row.isDeleted,
      ).length,
    };
  });
  expect(counts).toEqual({ highlights: HIGHLIGHTS, liveBooks: 2 });
  // One priority pull, before any full pull (a later sync pulls only changes).
  expect(pulls[0]).toBe("priority");
  expect(pulls.filter((pull) => pull === "priority")).toHaveLength(1);
  await context.close();
});

test("a server without the prefix filter restores with a plain pull", async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await seed(context);
  let refused = 0;
  // A server older than the filter refuses the unknown query parameter.
  await context.route(`${reader}/sync/v3/pull-stream?**`, async (route) => {
    if (!route.request().url().includes("prefix=")) return route.continue();
    refused += 1;
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      headers: {
        "Access-Control-Allow-Origin": app,
        "Access-Control-Allow-Credentials": "true",
      },
      body: '{"success":false}',
    });
  });
  const page = await context.newPage();
  await page.goto(app);
  for (const title of BOOKS) await expect(bookLink(page, title)).toBeVisible();
  await expect
    .poll(async () => (await syncState(page))?.bootstrapped, {
      timeout: 30_000,
    })
    .toBe(true);
  expect(refused).toBe(1);
  await context.close();
});

test("Reader restores into OPFS, reopens an offline edit and returns to the IndexedDB client", async ({
  context,
  page,
}) => {
  await seed(context);
  // Keep the real loopback document origin. Start only the new adapter
  // until we are ready to verify the legacy app on a fresh page.
  await page.route("**/src/main.tsx*", (route) => route.abort());
  await page.goto(app);
  const scope = await (
    await context.request.get(reader + "/sync/v3/state", {
      headers: { Origin: app },
    })
  ).json();
  const modulePath = "/src/lib/sync-v2/replica.ts";
  const restored = await page.evaluate(
    async ({ scope, modulePath }) => {
      const { openReaderReplica } = await import(modulePath);
      const library = await openReaderReplica({ scope, activate: 0 });
      const phases: string[] = [];
      try {
        await library.sync({
          pullOnly: true,
          observer: {
            pulled({ priority }: { priority: boolean }) {
              phases.push(priority ? "priority" : "full");
            },
            pushed() {
              throw Error("unexpected push");
            },
          },
        });
        await library.compact();
        return { stats: await library.stats(), phases };
      } finally {
        library.close();
      }
    },
    { scope, modulePath },
  );
  expect(restored.stats).toMatchObject({
    rows: 603,
    pending: 0,
    bootstrapped: true,
  });
  expect(restored.phases[0]).toBe("priority");
  expect(restored.phases).toContain("full");
  const handle = await page.evaluateHandle(
    async ({ scope, modulePath }) => {
      const { openReaderReplica } = await import(modulePath);
      return openReaderReplica({ scope });
    },
    { scope, modulePath },
  );
  await context.setOffline(true);
  try {
    const pending = await handle.evaluate(async (library) => {
      const books = library.table("books");
      const { row, version } = await books.get("priority-book-0");
      await library.commit([
        books.edit({ ...row, title: "Offline Alder" }, version),
      ]);
      return (await library.stats()).pending;
    });
    expect(pending).toBe(1);
  } finally {
    await handle.evaluate((library) => library.close());
    await handle.dispose();
    await context.setOffline(false);
  }
  await page.reload();
  const replay = await page.evaluate(
    async ({ scope, modulePath }) => {
      const { openReaderReplica } = await import(modulePath);
      const library = await openReaderReplica({ scope });
      try {
        const before = await library.stats();
        const pass = await library.sync();
        return { before, pass, after: await library.stats() };
      } finally {
        library.close();
      }
    },
    { scope, modulePath },
  );
  expect(replay.before.pending).toBe(1);
  expect(replay.pass.pushed).toBe(1);
  expect(replay.after.pending).toBe(0);
  // The normal app restores only from the local test server. No OPFS
  // module or shared in-memory state is involved in this projection.
  await page.unroute("**/src/main.tsx*");
  await page.goto(app);
  await expect(bookLink(page, "Offline Alder")).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(async () => (await syncState(page))?.bootstrapped)
    .toBe(true);
  const audit = await page.evaluate(
    async ({ modulePath, scope }) => {
      const auditModule = "/src/lib/sync-v2/replica-audit.ts";
      const { auditReaderReplica } = await import(auditModule);
      const { openReaderReplica } = await import(modulePath);
      const library = await openReaderReplica({ scope });
      try {
        await library.sync({ pullOnly: true });
        const result = await auditReaderReplica(library);
        const books = library.table("books");
        const { row, version } = await books.get("priority-book-0");
        await library.commit([
          books.edit({ ...row, title: "Unsent" }, version),
        ]);
        const blocked = await auditReaderReplica(library).then(
          () => false,
          (error: Error) => error.message.includes("Pending"),
        );
        return { ...result, blocked };
      } finally {
        library.close();
      }
    },
    { modulePath, scope },
  );
  expect(audit).toEqual({ checked: 603, blocked: true });
});

test("Reader controlled handoff fences tabs, resumes an interrupted return and preserves offline ratings", async ({
  context,
  page,
}) => {
  await seed(context);
  await page.goto(app);
  await expect(bookLink(page, "Alder")).toBeVisible({ timeout: 30000 });
  await expect
    .poll(async () => (await syncState(page))?.bootstrapped)
    .toBe(true);

  // A separate maintenance document gets the real app origin and services,
  // without mounting another copy of the original client.
  const admin = await context.newPage();
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto(app + "/debug/replica");
  await expect(
    admin.getByRole("heading", { name: "Reader migration console" }),
  ).toBeVisible();
  const path = "/src/lib/sync-v2/pilot.ts";
  expect(await admin.evaluate(() => "readerPilot" in window)).toBe(true);
  const id = "priority-book-0";
  const start = () =>
    admin.evaluate(async (path) => (await import(path)).beginPilot(), path);
  const status = () =>
    admin.evaluate(async (path) => (await import(path)).pilotStatus(), path);
  await expect(start()).rejects.toThrow("Close other Reader tabs");
  await page.close();

  const draft = async (add: boolean) =>
    admin.evaluate(async (add) => {
      const module = "/src/lib/sync-v2/db.ts";
      const db = (await import(module)).syncV2SyncDb;
      if (add)
        await db.noteDrafts.put({
          id: "pilot-draft",
          bookId: "priority-book-0",
          text: "unsaved",
        });
      else await db.noteDrafts.delete("pilot-draft");
    }, add);
  await draft(true);
  await expect(start()).rejects.toThrow("Pending edits");
  expect(await status()).toBeNull();
  await draft(false);
  const { lease, checked } = await start();
  expect(checked).toBe(603);
  const open = (lease: string) =>
    admin.evaluateHandle(
      async ({ path, lease }) => (await import(path)).openPilot(lease),
      { path, lease },
    );
  let session = await open(lease);
  const read = () => session.evaluate((s, id) => s.book(id), id);
  const rate = (version: string) =>
    session.evaluate((s, { id, version }) => s.rate(id, version, 5), {
      id,
      version,
    });
  const finish = () => session.evaluate((s) => s.returnToIndexedDB());
  const restart = async () => {
    await admin.reload();
    const saved = await status();
    expect(saved).toEqual({ lease, phase: "returning" });
    session = await open(saved.lease);
  };
  const peer = await context.newPage();
  await peer.goto(app);
  await expect(peer.getByText(/Reader migration in progress/)).toBeVisible();
  // An account change must not reveal a stale library or grant a write.
  const savedState = await admin.evaluate(() => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("epub-reader-sync-v2-state"),
    )!;
    const value = localStorage.getItem(key)!;
    const changed = JSON.parse(value);
    changed.scope.userId = "different-local-user";
    localStorage.setItem(key, JSON.stringify(changed));
    return { key, value };
  });
  await expect(read()).rejects.toThrow("Original Reader identity changed");
  await admin.evaluate(
    ({ key, value }) => localStorage.setItem(key, value),
    savedState,
  );
  const book = await read();
  await context.setOffline(true);
  try {
    await rate(book.version);
    await expect(rate(book.version)).rejects.toThrow("Version conflict");
    expect(await read()).toMatchObject({ rating: 5, pending: 1 });
    await expect(finish()).rejects.toThrow();
    expect(await status()).toEqual({ lease, phase: "returning" });
    await expect(rate(book.version)).rejects.toThrow("already started");
  } finally {
    await context.setOffline(false);
  }
  await restart();
  expect(await read()).toMatchObject({ rating: 5, pending: 1 });
  // Lose the client after the server accepted the edit, before the old
  // client pulled. Neither restart may enable the old writer early.
  let accepted = 0;
  const interrupt = async (route: import("@playwright/test").Route) => {
    const response = await route.fetch();
    if (response.ok()) accepted++;
    await route.abort();
  };
  await admin.route("**/sync/v3/push", interrupt);
  await expect(finish()).rejects.toThrow();
  await admin.unroute("**/sync/v3/push", interrupt);
  expect(accepted).toBe(1);
  await restart();
  await peer.reload();
  await expect(peer.getByText(/Reader migration in progress/)).toBeVisible();
  expect(await finish()).toEqual({ checked: 603 });
  expect(await status()).toBeNull();
  const next = await start();
  expect(next.lease).not.toBe(lease);
  await expect(read()).rejects.toThrow("Stale migration session");
  session = await open(next.lease);
  const restored = await read();
  expect(restored).toMatchObject({ rating: 5, pending: 0 });
  await session.evaluate((s, { id, version }) => s.rate(id, version, 4), {
    id,
    version: restored.version,
  });
  expect(await finish()).toEqual({ checked: 603 });
  await peer.reload();
  await expect(bookLink(peer, "Alder")).toBeVisible();
  expect(
    await peer.evaluate(async (id) => {
      const module = "/src/data/books.ts";
      return (await import(module)).getBookRating(id);
    }, id),
  ).toBe(4);
});
