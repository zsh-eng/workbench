import { test, expect, type Page } from "@playwright/test";
import { READER_CODE_READY_MARK } from "../../src/features/reader/load-reader";
import {
  importSampleBook,
  openAccountMenu,
  openReaderTool,
  SAMPLE_BOOK_TITLE,
  waitForReaderReady,
  waitForSheet,
  nextSpread,
  turnPastCover,
} from "./helpers/fixtures";

/** Opens the app once online, so the service worker installs and controls it. */
async function install(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

/**
 * Goes to Highlights, which has the account menu, from the root document:
 * the static server serves only that, and with no books the Library's
 * address is the home page, which has no menu.
 */
async function openHighlights(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    history.pushState(null, "", "/highlights");
    dispatchEvent(new PopStateEvent("popstate"));
  });
}

test("cached production PWA opens in a fresh page offline and reconnects", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    localStorage.setItem("reader-debug-enabled-v1", "true");
    localStorage.setItem("reader-performance-tracing-enabled-v1", "true");
  });
  await page.goto("/");
  await importSampleBook(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).click();
  await waitForReaderReady(page);
  await page.locator('[data-reader-chrome-rail="bottom"]').hover();
  await expect(page.locator("canvas.cursor-ew-resize")).toBeAttached();
  await nextSpread(page);
  const url = page.url();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect
    .poll(() =>
      page.evaluate(async () => {
        // Production names the database after its shared sync service.
        const name = (await indexedDB.databases())
          .map((database) => database.name)
          .find((name) => name?.startsWith("epub-reader-db-v2"));
        if (!name) return false;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise<boolean>((resolve, reject) => {
            const request = db
              .transaction("readingCheckpoints")
              .objectStore("readingCheckpoints")
              .getAll();
            request.onsuccess = () =>
              resolve(
                request.result.some((row) => row.currentSpineIndex > 0 || row.scrollProgress > 0),
              );
            request.onerror = () => reject(request.error);
          });
        } finally {
          db.close();
        }
      }),
    )
    .toBe(true);
  await page.close();
  await context.setOffline(true);
  const fresh = await context.newPage();
  await fresh.goto(url);
  await waitForReaderReady(fresh);
  expect(await fresh.evaluate(() => navigator.onLine)).toBe(false);
  expect(await fresh.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await fresh.locator('[data-reader-chrome-rail="bottom"]').hover();
  await expect(fresh.locator("canvas.cursor-ew-resize")).toBeVisible();
  await nextSpread(fresh);
  await context.setOffline(false);
  await nextSpread(fresh);
});

test("production debug mode defaults off and keeps an explicit override", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
  await openHighlights(page);
  let menu = await openAccountMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Debug tools", exact: true })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Settings", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Debug mode" });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  // The static PWA test server serves the root document; enter Settings through navigation.
  await openHighlights(page);
  menu = await openAccountMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Debug tools", exact: true })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(toggle).toBeChecked();
});

test("a fresh install opens the Library and a book offline, and keeps Debug pages after their first visit", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    localStorage.setItem("reader-debug-enabled-v1", "true");
  });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await importSampleBook(page);
  // A Debug page downloads on its first visit, online.
  await page.goto("/debug/sheet-lab");
  await expect(page.getByRole("heading", { name: "Sheet Lab" })).toBeVisible();
  await page.close();

  // The book was never opened online: the precache alone opens it.
  // setOffline does not reach the service worker's own requests, so the
  // network fails them too.
  await context.setOffline(true);
  await context.route("**/*", (route) => route.abort("internetdisconnected"));
  const fresh = await context.newPage();
  await fresh.goto("/");
  await fresh.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).click();
  await waitForReaderReady(fresh);
  await nextSpread(fresh);
  // The default reading font, Lora, comes from the precache too.
  expect(
    await fresh.evaluate(() =>
      [...document.fonts].some(
        (face) => face.family.replaceAll('"', "") === "Lora" && face.status === "loaded",
      ),
    ),
  ).toBe(true);

  await fresh.goto("/debug/sheet-lab");
  await expect(fresh.getByRole("heading", { name: "Sheet Lab" })).toBeVisible();
  // A Debug page never visited cannot download offline, and says so.
  await fresh.goto("/debug/jump-history");
  await expect(fresh.getByRole("heading", { name: "This page couldn’t open" })).toBeVisible();
  await context.unroute("**/*");
  await context.setOffline(false);
  await fresh.getByRole("button", { name: "Reload" }).click();
  await expect(fresh.getByRole("heading", { name: "Jump history playground" })).toBeVisible();
});

test("the tab icon switches inks with system appearance", async ({ page }) => {
  await page.goto("/");
  const icon = page.locator('link[rel="icon"][type="image/svg+xml"]');
  await page.goto(await icon.evaluate((link: HTMLLinkElement) => link.href));
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("rect")).toHaveCSS(
      "fill",
      colorScheme === "light" ? "rgb(247, 243, 234)" : "rgb(27, 26, 25)",
    );
    await expect(page.locator("path:visible")).toHaveCount(1);
  }
});

test("an install keeps its web manifest and icons offline, and lists them for the update progress", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // The update progress counts sw-precache.json, so it lists every file the
  // worker precaches.
  expect(
    await page.evaluate(async () => {
      const scope = (await navigator.serviceWorker.getRegistration())!.scope;
      const entries = (await (await fetch("/sw-precache.json", { cache: "no-store" })).json()) as {
        url: string;
      }[];
      const listed = new Set(entries.map(({ url }) => new URL(url, scope).href));
      const cache = await caches.open(`workbox-precache-v2-${scope}`);
      return (await cache.keys())
        .map((request) => {
          const url = new URL(request.url);
          url.searchParams.delete("__WB_REVISION__");
          return url.href;
        })
        .filter((url) => !listed.has(url));
    }),
  ).toEqual([]);

  // setOffline does not reach the service worker's own requests, so the
  // network fails them too.
  await context.setOffline(true);
  await context.route("**/*", (route) => route.abort("internetdisconnected"));
  expect(
    await page.evaluate(async () => {
      const link = (rel: string) =>
        document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)!.href;
      const manifestUrl = link("manifest");
      const manifest = (await (await fetch(manifestUrl)).json()) as {
        icons: { src: string }[];
      };
      const urls = [
        ...manifest.icons.map((icon) => new URL(icon.src, manifestUrl).href),
        link("apple-touch-icon"),
        ...Array.from(
          document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'),
          (icon) => icon.href,
        ),
      ];
      const missing: string[] = [];
      for (const url of urls) {
        const response = await fetch(url).catch(() => null);
        if (!response?.ok) missing.push(url);
      }
      return missing;
    }),
  ).toEqual([]);
  await context.unroute("**/*");
  await context.setOffline(false);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("Account → Activity opens offline on a fresh install, without Debug", async ({
    page,
    context,
  }) => {
    await install(page);
    await page.close();
    // setOffline does not reach the service worker's own requests, so the
    // network fails them too.
    await context.setOffline(true);
    await context.route("**/*", (route) => route.abort("internetdisconnected"));
    const fresh = await context.newPage();
    await openHighlights(fresh);
    const menu = await openAccountMenu(fresh);
    await expect(menu.getByRole("menuitem", { name: "Debug tools", exact: true })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Activity", exact: true }).click();
    const activity = await waitForSheet(fresh, "Activity");
    await expect(activity.locator("[data-activity-status]")).toHaveText("Offline");
    await expect(activity).toContainText(
      "Highlights, notes and your place in each book show here.",
    );
    await context.unroute("**/*");
    await context.setOffline(false);
  });

  test("once the Library has been idle, opening a book loads no code", async ({ page }) => {
    await install(page);
    await importSampleBook(page);
    // The Library loads the Reader's code once it has painted and is idle.
    await page.waitForFunction(
      (mark) => performance.getEntriesByName(mark).length > 0,
      READER_CODE_READY_MARK,
    );
    const scripts = await page.evaluate(async () => {
      performance.clearResourceTimings();
      document.querySelector<HTMLAnchorElement>('a[href^="/reader/"]')!.click();
      // Until the first page is on screen.
      await new Promise<void>((resolve) => {
        const check = () => {
          if (
            !document.querySelector(
              '[data-reader-spread-layer="current"] [data-reader-page-content]',
            )
          )
            return;
          observer.disconnect();
          resolve();
        };
        const observer = new MutationObserver(check);
        observer.observe(document, { childList: true, subtree: true });
      });
      return performance
        .getEntriesByType("resource")
        .map((entry) => new URL(entry.name).pathname)
        .filter((path) => path.endsWith(".js"));
    });
    expect(scripts).toEqual([]);
    await waitForReaderReady(page);
  });

  test("offline after install, a book never opened before opens, and so does Appearance", async ({
    page,
    context,
  }) => {
    await install(page);
    await importSampleBook(page);
    await page.close();

    // setOffline does not reach the service worker's own requests, so the
    // network fails them too.
    await context.setOffline(true);
    await context.route("**/*", (route) => route.abort("internetdisconnected"));
    const fresh = await context.newPage();
    await fresh.goto("/");
    await fresh.getByRole("heading", { name: SAMPLE_BOOK_TITLE }).click();
    await waitForReaderReady(fresh);
    await turnPastCover(fresh);
    await fresh.touchscreen.tap(195, 422);
    const appearance = await openReaderTool(fresh, "Appearance", "Appearance");
    await appearance.getByRole("button", { name: "Garamond", exact: true }).click();
    await expect(appearance.getByRole("button", { name: "Garamond", pressed: true })).toBeVisible();
    await context.unroute("**/*");
    await context.setOffline(false);
  });
});

test("Journal reopens an imported review offline and removes it from the local profile", async ({
  page,
  context,
}) => {
  await install(page);
  await openHighlights(page);
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await page.getByLabel("Sources", { exact: true }).selectOption("manage");
  const work = {
    id: "fixture",
    title: "The Harbour",
    author: "An Author",
    cover: null,
    libby: [],
    goodreads: { shelf: "read", dateRead: "2021-04-01", rating: 4, review: "Beautiful ending." },
  };
  await page.getByLabel("Import history").setInputFiles({
    name: "history.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, books: [work] })),
  });
  await expect(page.getByRole("button", { name: "View The Harbour" })).toBeVisible();
  const url = page.url();
  await page.close();
  await context.setOffline(true);
  const fresh = await context.newPage();
  await fresh.goto(url);
  await fresh.getByRole("button", { name: "View The Harbour" }).click();
  await expect(fresh.getByLabel("Book details").getByText("Beautiful ending.")).toBeVisible();
  await fresh.getByLabel("Sources", { exact: true }).selectOption("manage");
  await fresh.getByRole("button", { name: "Remove imported history" }).click();
  await fresh.getByRole("button", { name: "Remove history", exact: true }).click();
  await expect(fresh.getByText("Your reading timeline")).toBeVisible();
  await fresh.reload();
  await expect(fresh.getByText("Your reading timeline")).toBeVisible();
});
