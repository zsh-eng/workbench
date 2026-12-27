import type { FrameLocator, Locator, Page } from "@playwright/test";
import { DATABASE_MODULE } from "./helpers/global-setup";
import { expect, test } from "./helpers/fixtures";

// The Design page's Screens: a public bento of the app itself, each frame
// on its own sample books. Each test is a fresh context, so it is signed
// out and has no Debug mode. The frames run the real app; nothing here
// mocks it.

const TILES = [
  "Screens",
  "The stage",
  "Library",
  "The Reader",
  "Home, for a new reader",
  "Account",
  "Highlights",
  "Journal",
  "Settings",
  "A book arrives",
  "Library states",
];

test.use({
  viewport: { width: 1440, height: 900 },
  isMobile: false,
  hasTouch: false,
});

const tile = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** A tile's frame, or the one whose title has `titled` in it. */
function frameIn(
  page: Page,
  tileName: string,
  titled?: string,
): { element: Locator; frame: FrameLocator } {
  const element = tile(page, tileName)
    .locator(titled ? `iframe[title*="${titled}"]` : "iframe")
    .first();
  return { element, frame: element.contentFrame() };
}

/** Marks a frame's window, so a reload, which would lose the mark, shows. */
async function mark(element: Locator) {
  await element.evaluate((frame: HTMLIFrameElement) => {
    (frame.contentWindow as Window & { kept?: boolean }).kept = true;
  });
}

async function kept(element: Locator) {
  return element.evaluate(
    (frame: HTMLIFrameElement) =>
      (frame.contentWindow as Window & { kept?: boolean }).kept === true,
  );
}

/** A database's name and the ids of its books, as the page's module has it. */
async function booksIn(path: string) {
  const { syncV2Db } = await import(/* @vite-ignore */ path);
  const books: { id: string }[] = await syncV2Db.table("books").toArray();
  return {
    database: syncV2Db.name as string,
    ids: books.map((book) => book.id).sort(),
  };
}

/** The books in a frame's own database. */
async function frameBooks(element: Locator) {
  const frame = await (await element.elementHandle())!.contentFrame();
  return frame!.evaluate(booksIn, DATABASE_MODULE);
}

test("Screens opens signed out, with no Debug, and runs the app in each tile", async ({ page }) => {
  await page.goto("/design/screens");
  await expect(page).toHaveTitle("Screens · Reader design");
  await expect(page.getByRole("heading", { name: "Screens", level: 1 })).toBeVisible();
  for (const name of TILES) await expect(tile(page, name), name).toBeAttached();
  await expect(page.getByText(/debug/i)).toHaveCount(0);

  // The Library is the app's own, on the sample books, signed in as the
  // sample reader; it shows no Debug tools.
  const library = frameIn(page, "Library").frame;
  await expect(library.getByText("Walden").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(library.getByText("The Time Machine").first()).toBeVisible();
  await expect(library.getByRole("button", { name: /^Account/ }).first()).toBeVisible();
  await expect(library.getByText(/debug/i)).toHaveCount(0);
});

test("a frame takes no focus from the page, does not scroll it, and sends nothing out", async ({
  page,
}) => {
  // Each request a frame makes, to another origin or to the app's API.
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!/^https?:/.test(request.url())) return;
    const from = request.frame().url();
    if (!from.includes("/design/frame/")) return;
    const url = new URL(request.url());
    if (url.origin !== new URL(from).origin || url.pathname.startsWith("/api/"))
      outside.push(request.url());
  });
  await page.goto("/design/screens");
  // The account menu opens in its frame, below the view, and the app moves
  // focus into it as it opens.
  await expect(frameIn(page, "Account").frame.getByText("ada@example.com")).toBeVisible({
    timeout: 45_000,
  });
  await expect(frameIn(page, "Library").frame.getByText("Walden").first()).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");
  expect(outside).toEqual([]);
});

test("a tile's switch changes its frame in place", async ({ page }) => {
  await page.goto("/design/screens");
  const { element, frame } = frameIn(page, "Library");
  await expect(frame.getByText("Pride and Prejudice").first()).toBeVisible({
    timeout: 30_000,
  });
  await mark(element);

  await tile(page, "Library").getByRole("button", { name: "One book", exact: true }).click();
  await expect(frame.getByText("Pride and Prejudice")).toHaveCount(0);
  await expect(frame.getByText("Walden").first()).toBeVisible();

  await tile(page, "Library").getByRole("button", { name: "Search", exact: true }).click();
  await expect(frame.locator('input[type="search"]')).toHaveValue("time");
  await expect(frame.getByText("The Time Machine").first()).toBeVisible();
  const controls = tile(page, "Library");
  await controls.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(frame.getByRole("menuitem", { name: /Preview cover/ })).toBeVisible();
  await controls.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(frame.locator('[data-jacket="hinge"]')).toBeVisible();
  await controls.getByRole("button", { name: "Shelf", exact: true }).click();
  await expect(frame.locator("[data-cover-preview]")).toHaveCount(0);
  expect(await kept(element), "the frame did not reload").toBe(true);
});

test("the stage changes the frames' paper, device and text size without a reload", async ({
  page,
}) => {
  await page.goto("/design/screens");
  const library = frameIn(page, "Library");
  const window = frameIn(page, "The Reader", "in a window");
  const phone = frameIn(page, "The Reader", "on a phone");
  const text = window.frame.locator("[data-content-anchor-start]").first();
  await expect(text).toBeVisible({ timeout: 30_000 });
  await expect(library.frame.getByText("Walden").first()).toBeVisible();
  for (const frame of [library, window, phone]) await mark(frame.element);

  const stage = tile(page, "The stage");
  const icon = (kind: string) => stage.locator(`[data-device-model="${kind}"] img`);
  await expect(icon("iphone")).toHaveJSProperty("naturalWidth", 320 * 36);
  await expect(icon("ipad")).toHaveJSProperty("naturalWidth", 256);
  await expect(icon("macbook")).toHaveJSProperty("naturalWidth", 256);
  await stage.getByRole("button", { name: "Night", exact: true }).click();
  await expect(library.frame.locator("html")).toHaveClass(/\bnight\b/);
  await expect(window.frame.locator("html")).toHaveClass(/\bnight\b/);
  // The phone takes the paper's partner.
  await expect(phone.frame.locator("html")).toHaveClass(/\blight\b/);
  // The page keeps its own paper.
  await expect(page.locator("html")).not.toHaveClass(/\bnight\b/);

  await stage.getByRole("button", { name: "Tablet" }).click();
  await expect(icon("iphone")).toHaveJSProperty("naturalWidth", 256);
  await expect(icon("ipad")).toHaveJSProperty("naturalWidth", 320 * 36);
  await expect(library.element).toHaveCSS("width", "820px");
  await expect(library.frame.getByText("Walden").first()).toBeVisible();

  // The text takes the size in proportion: 16 px to 17.
  const sizeOf = async () =>
    parseFloat(await text.evaluate((node) => getComputedStyle(node).fontSize));
  const size = await sizeOf();
  await stage.getByRole("button", { name: "Increase font size" }).click();
  await expect(stage).toContainText("17");
  await expect.poll(sizeOf, { timeout: 15_000 }).toBeCloseTo((size * 17) / 16, 0);

  for (const frame of [library, window, phone])
    expect(await kept(frame.element), "the frame did not reload").toBe(true);
});

test("Sample leaves this device's library as it was, and Yours shows it", async ({
  page,
  localBook,
}) => {
  /** This device's library: its database, its books and their files. */
  const visitor = () =>
    page.evaluate(async (path) => {
      const { syncV2Db } = await import(/* @vite-ignore */ path);
      const books: { id: string }[] = await syncV2Db.table("books").toArray();
      return {
        database: syncV2Db.name as string,
        ids: books.map((book) => book.id).sort(),
        highlights: (await syncV2Db.table("highlights").count()) as number,
        files: (await syncV2Db.table("files").count()) as number,
      };
    }, DATABASE_MODULE);
  const before = await visitor();
  expect(before.ids).toEqual([localBook.id]);

  await page.goto("/design/screens");
  const library = frameIn(page, "Library");
  await expect(library.frame.getByText("Walden").first()).toBeVisible({
    timeout: 30_000,
  });
  // The sample books are in the frame's own database, not this device's.
  const sample = await frameBooks(library.element);
  expect(sample.database).toMatch(/^design-frame-/);
  expect(sample.ids).toContain("elements-walden");
  expect(sample.ids).not.toContain(localBook.id);
  // The frames keep their settings in memory, not in this device's storage.
  const storage = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  const stored = await storage();
  // A state that adds a book adds it to the frame's database alone.
  await tile(page, "Library states").scrollIntoViewIfNeeded();
  await expect(
    tile(page, "Library states")
      .getByTitle(/^Arrived/)
      .contentFrame()
      .getByRole("status")
      .filter({ hasText: "In your library" }),
  ).toBeVisible({ timeout: 45_000 });
  expect(await visitor()).toEqual(before);

  // Yours: this device's books, copied into the frame alone.
  await tile(page, "The stage").getByRole("button", { name: "Yours", exact: true }).click();
  await expect(tile(page, "The stage")).toContainText("Nothing is sent");
  await expect.poll(async () => (await frameBooks(library.element)).ids).toEqual([localBook.id]);
  expect(await visitor()).toEqual(before);
  expect(await storage()).toEqual(stored);

  // Only this device's database and the frames' own are here.
  const names = await page.evaluate(async () =>
    (await indexedDB.databases()).map((database) => database.name ?? ""),
  );
  for (const name of names)
    expect(name === before.database || name.startsWith("design-frame-"), name).toBe(true);
});

/**
 * Each frame's errors, kept where they outlast the frame and the page: a
 * frame logs as it goes, and its console goes with it.
 */
const FRAME_ERRORS = "e2e-frame-errors";
async function recordFrameErrors(page: Page) {
  await page.addInitScript((key) => {
    if (window.top === window) return;
    const report = (text: string) => {
      const list = JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
      localStorage.setItem(key, JSON.stringify([...list, text]));
    };
    const error = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      report(args.map(String).join(" "));
      error(...args);
    };
    window.addEventListener("error", (event) => report(event.message));
    window.addEventListener("unhandledrejection", (event) => report(String(event.reason)));
  }, FRAME_ERRORS);
  return () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[], FRAME_ERRORS);
}

/** The Design frames' databases on this site. */
const frameDatabases = (page: Page) =>
  page.evaluate(async () =>
    (await indexedDB.databases())
      .map((entry) => entry.name ?? "")
      .filter((name) => name.startsWith("design-frame-")),
  );

for (const leave of ["the bar's Parts", "another address"] as const)
  test(`the frames leave for ${leave} with no error, and take their databases`, async ({
    page,
  }) => {
    const frameErrors = await recordFrameErrors(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));

    await page.goto("/design/screens");
    // The Reader's frames have a place and a session to save as they go.
    const window = frameIn(page, "The Reader", "in a window");
    await expect(window.frame.locator("[data-content-anchor-start]").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      frameIn(page, "The Reader", "on a phone")
        .frame.locator("[data-content-anchor-start]")
        .first(),
    ).toBeVisible();
    await expect(frameIn(page, "Library").frame.getByText("Walden").first()).toBeVisible();
    expect((await frameDatabases(page)).length).toBeGreaterThan(2);
    expect(await frameErrors()).toEqual([]);

    if (leave === "the bar's Parts")
      await page
        .getByRole("navigation", { name: "Design pages" })
        .getByRole("link", { name: "Parts" })
        .click();
    else await page.goto("/design");
    await expect(page.getByRole("heading", { name: "Elements", level: 1 })).toBeVisible();
    await expect.poll(() => frameDatabases(page)).toEqual([]);
    expect(await frameErrors()).toEqual([]);
    expect(errors).toEqual([]);
  });

test("Screens deletes a frame's database that a closed tab left", async ({ page }) => {
  const names = () =>
    page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name));
  await page.goto("/");
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("design-frame-left-behind");
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      }),
  );
  expect(await names()).toContain("design-frame-left-behind");
  // No frame starts, so the page itself must delete it.
  await page.route("**/design/frame/**", (route) => route.abort());
  await page.goto("/design/screens");
  await expect.poll(names).not.toContain("design-frame-left-behind");
});

test("a handoff specimen sizes the device without the book reader", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/design/frame/chrome?state=handoff&data=sample");
  const device = page.locator("[data-device-model=ipad]");
  await expect(device.locator("img")).toBeVisible();
  await expect(device).toHaveCSS("width", "35px");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(device).toHaveCSS("width", "41px");
  await expect(device.locator("img")).toHaveCSS("height", "41px");
});

test("the Reader's states and specimens play in their frames", async ({ page }) => {
  // Loading two sets of real frames can exceed the default 30s test budget.
  test.slow();
  await page.goto("/design/screens");
  const window = frameIn(page, "The Reader", "in a window");
  await expect(window.frame.locator("[data-content-anchor-start]").first()).toBeVisible({
    timeout: 30_000,
  });
  const reader = tile(page, "The Reader");
  await reader.getByRole("button", { name: "Selection", exact: true }).click();
  await expect(window.frame.locator("[data-selection-tools]")).toBeVisible();
  await reader.getByRole("button", { name: "Search", exact: true }).click();
  await expect(window.frame.locator('input[aria-label="Search this book"]')).toHaveValue("books");

  // The strip's Reader set: the Reader's specimens, each in its own frame.
  // The Library set's frames go, and their databases with them.
  const strip = tile(page, "Library states");
  await strip.scrollIntoViewIfNeeded();
  const shelf = strip.getByTitle(/^A shelf/);
  await expect(shelf.contentFrame().getByText("Walden").first()).toBeVisible({
    timeout: 45_000,
  });
  const { database } = await frameBooks(shelf);
  const databases = () =>
    page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name));
  expect(await databases()).toContain(database);
  // The new frames wait until the old ones are gone: a new frame also
  // deletes what gone frames left, and here the old frames must do it.
  // Released, the route lets every frame through.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/design/frame/**", async (route) => {
    await held;
    await route.continue();
  });
  await strip.getByRole("button", { name: "Reader", exact: true }).click();
  await expect.poll(databases).not.toContain(database);
  release();
  const readerStates = tile(page, "Reader states");
  const handoff = readerStates.getByTitle(/^Newer position/).contentFrame();
  const go = handoff.getByRole("button", { name: "Continue", exact: true });
  await expect(go).toBeVisible({ timeout: 45_000 });
  await expect(handoff.locator("[data-device-model=ipad] img")).toBeVisible();
  await expect(handoff.locator("[data-device-model=ipad] img")).toHaveJSProperty(
    "naturalWidth",
    128 * 36,
  );
  await go.click();
  await expect(go).toBeHidden();
  await readerStates.getByRole("button", { name: "Replay" }).click();
  await expect(go).toBeVisible();

  // With Empty, the Library is empty, and the Reader opens the sample's book.
  await tile(page, "The stage").getByRole("button", { name: "Empty", exact: true }).click();
  await expect(frameIn(page, "Library").frame.getByText("Your library is empty")).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(async () => (await frameBooks(window.element)).ids)
    .toContain("elements-walden");
  await expect(window.frame.locator("[data-content-anchor-start]").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(window.frame.getByText(/book not found/i)).toHaveCount(0);
});

test("frames far from the view unload and delete their databases, then reload on return", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/design/screens");
  const library = frameIn(page, "Library");
  await expect(library.frame.getByText("Walden").first()).toBeVisible({
    timeout: 30_000,
  });
  const { database } = await frameBooks(library.element);
  expect(await frameDatabases(page)).toContain(database);

  // Scroll to the bottom of the stacked page so Library moves far past the view.
  await tile(page, "Library states").scrollIntoViewIfNeeded();
  await expect(library.element).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => frameDatabases(page)).not.toContain(database);

  // Scrolling back brings Library back cleanly.
  await tile(page, "Library").scrollIntoViewIfNeeded();
  await expect(library.frame.getByText("Walden").first()).toBeVisible({
    timeout: 30_000,
  });
});

test("Highlights and Journal switch views without reloading their frames", async ({ page }) => {
  await page.goto("/design/screens");
  for (const [section, initial, choices] of [
    ["Journal", "Timeline", ["Books", "Statistics", "Timeline"]],
    ["Highlights", "Books", ["Passages", "Recent", "Books"]],
  ] as const) {
    const panel = tile(page, section);
    await panel.scrollIntoViewIfNeeded();
    const { element, frame } = frameIn(page, section);
    const views = frame.getByRole("group", { name: section + " view" });
    await expect(views.getByRole("button", { name: initial })).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 30_000 },
    );
    await mark(element);
    for (const name of choices) {
      await panel.getByRole("button", { name, exact: true }).click();
      await expect(views.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    }
    expect(await kept(element)).toBe(true);
  }
});
