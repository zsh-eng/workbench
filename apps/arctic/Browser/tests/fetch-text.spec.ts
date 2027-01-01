import { expect, test, type Page } from "@playwright/test";
import {
  addText,
  article,
  eventually,
  identity,
  paragraphs,
  phone,
  signUp,
  TITLE,
} from "./phone";
import { publisher } from "./publisher";
import { xxh64 } from "../src/sync/xxh64";

/**
 * Saved articles without text get it in the background (src/fetch-text.ts):
 * the shared API fetches the page from a publisher on this machine, the app
 * extracts it and saves it to the account, as `wb arctic` does. Every saved
 * article's text then stays in this browser (src/offline.ts).
 */
let site: Awaited<ReturnType<typeof publisher>>;
test.beforeAll(async () => {
  site = await publisher();
});
test.afterAll(async () => {
  await site.close();
});
test.beforeEach(async ({ context }) => {
  await signUp(context);
});

/** The text record the phone receives for an article, decoded. */
async function textRecord(page: Page, url: string) {
  const record = (await phone(page.request, "arctic-content").records()).get(
    `content/${identity(url)}`,
  );
  return record && (JSON.parse(record.value) as Record<string, unknown>);
}

/** This browser's notes of pages that gave no text, by article id. */
const failures = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("arctic:text-fetch") ?? "{}") as Record<
        string,
        { failed: string; at: number }
      >,
  );

/** When this browser's last sync ended. */
const lastSynced = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) =>
      name.endsWith(":sync-status"),
    );
    return (
      (
        JSON.parse(localStorage.getItem(key ?? "") ?? "{}") as {
          lastSyncedAt?: number;
        }
      ).lastSyncedAt ?? 0
    );
  });

/** The copies that this browser keeps, by id. */
const keptCopies = (page: Page) =>
  page.evaluate(async () => {
    const ids: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith("arctic:")) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const request = db
          .transaction("files")
          .objectStore("files")
          .getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      ids.push(...(keys as string[]));
    }
    return ids.sort();
  });

const pageRequests = (page: Page) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/arctic/page"))
      asked.push(JSON.parse(request.postData() ?? "{}").url);
  });
  return asked;
};

test("a saved article without text gets its page's text after a sync, and the phone receives it", async ({
  page,
  context,
}) => {
  const night = article(site.longRead, { title: "The long polar night" });
  await phone(context.request).push(night.records);
  await page.goto("/library");
  await expect(
    page.locator(TITLE, { hasText: "The long polar night" }),
  ).toBeVisible();

  await eventually(() => textRecord(page, site.longRead)).toMatchObject({
    url: site.longRead,
    byline: "Ada Frost",
    format: "html",
    source: "extractor",
  });
  const record = (await textRecord(page, site.longRead))!;
  expect(record.words).toBeGreaterThan(600);
  // The file the record names is in this browser already, and opens.
  expect(await keptCopies(page)).toContain(record.file);
  await page.locator(TITLE, { hasText: "The long polar night" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 24.");
  expect(await failures(page)).toEqual({});
});

test("a page without text says why, and waits a day before it is asked for again", async ({
  page,
  context,
}) => {
  const short = article(site.story, { title: "Sea ice", savedAt: Date.now() });
  const teaser = article(site.teaser, {
    title: "Behind the paywall",
    savedAt: Date.now() - 60_000,
  });
  const elsewhere = article("https://example.com/elsewhere", {
    title: "Not on this machine",
    savedAt: Date.now() - 120_000,
  });
  await phone(context.request).push([
    ...short.records,
    ...teaser.records,
    ...elsewhere.records,
  ]);
  const asked = pageRequests(page);
  await page.goto("/library");
  // Newest saved first, two at a time. Local development fetches only
  // *.localhost pages.
  await eventually(() => failures(page).then(Object.keys)).toHaveLength(3);
  expect(asked.slice(0, 2).sort()).toEqual([site.story, site.teaser].sort());
  expect(asked[2]).toBe(elsewhere.url);
  const noted = await failures(page);
  expect(noted[short.id]!.failed).toBe("under 120 words");
  expect(noted[teaser.id]!.failed).toBe("paywall preview");
  expect(noted[elsewhere.id]!.failed).toBe("not a public page");
  // Nothing reached the account.
  expect(await textRecord(page, site.teaser)).toBeUndefined();

  // The next sync asks for a new article's page, but not for these.
  const night = article(site.longRead, { title: "The long polar night" });
  await phone(context.request).push(night.records);
  await page.reload();
  await eventually(() => textRecord(page, site.longRead)).toMatchObject({
    source: "extractor",
  });
  expect(asked.slice(3)).toEqual([site.longRead]);

  // A day later, the page is asked for again.
  await page.evaluate(
    ([id, key]) => {
      const saved = JSON.parse(localStorage.getItem(key)!);
      saved[id].at -= 25 * 60 * 60_000;
      localStorage.setItem(key, JSON.stringify(saved));
    },
    [short.id, "arctic:text-fetch"],
  );
  await page.reload();
  await eventually(() => asked.length).toBe(5);
  expect(asked.at(-1)).toBe(site.story);
  await eventually(
    async () => (await failures(page))[short.id]?.at,
  ).toBeGreaterThan(Date.now() - 60_000);
});

test("a link saved here gets its text right away", async ({ page }) => {
  await page.goto("/library");
  // The library's one field saves an address (src/Index.tsx).
  const field = page.getByPlaceholder("Search or paste a link");
  await field.fill(site.longRead);
  await field.press("Enter");
  await expect(page.locator(".toast")).toContainText("Saved");
  await eventually(() => textRecord(page, site.longRead)).toMatchObject({
    url: site.longRead,
    source: "extractor",
  });
  await page.locator(TITLE, { hasText: "polar night" }).click();
  await expect(page.locator(".prose")).toContainText("Paragraph 24.");
});

test("every saved article's text stays in this browser after a sync, without the Offline setting", async ({
  page,
  context,
}) => {
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  const tundra = article("https://example.com/tundra", {
    title: "The tundra in winter",
  });
  await phone(context.request).push([...floe.records, ...tundra.records]);
  const files = await Promise.all(
    [floe, tundra].map((item) =>
      addText(context.request, item, `<h2>${item.url}</h2>${paragraphs(12)}`),
    ),
  );
  await page.goto("/library");
  // Neither article was opened.
  await eventually(() => keptCopies(page)).toEqual(files.sort());
});

test("with Save-Data on, nothing downloads in the background", async ({
  page,
  context,
}) => {
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
    }),
  );
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  const night = article(site.longRead, { title: "The long polar night" });
  await phone(context.request).push([...floe.records, ...night.records]);
  const html = `<h2>Floe</h2>${paragraphs(12)}`;
  await addText(context.request, floe, html);
  const asked = pageRequests(page);
  const batches: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/files/batch")) batches.push(request.url());
  });
  const started = Date.now();
  await page.goto("/library");
  await eventually(() => lastSynced(page)).toBeGreaterThan(started);
  // The decisions follow the sync at once; give any request time to start.
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
  expect(batches).toEqual([]);
  expect(await keptCopies(page)).not.toContain(
    xxh64(new TextEncoder().encode(html)),
  );
});

test("the shelf keeps its URL and reader while a publisher copy arrives", async ({
  page,
  context,
}) => {
  const post = article(site.longRead, { title: "Waiting for the polar night" });
  await phone(context.request).push(post.records);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/arctic/page", async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/");
    await page.locator(".shelf-link").click();
    await expect(page.locator(".study-sheet .missing")).toContainText(
      "Getting the text",
    );
    await expect(page).toHaveURL("/?article=" + post.id);
  } finally {
    release();
  }
  await expect(page.locator(".study-sheet .prose")).toContainText(
    "Paragraph 24.",
  );
  await expect(page.locator(".study-source")).toContainText("Ada Frost");
  await expect(page).toHaveURL("/?article=" + post.id);
});
