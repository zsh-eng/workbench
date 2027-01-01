import { expect, test, type Page } from "@playwright/test";
import { article, addText, paragraphs, phone, signUp } from "./phone";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
const story = article("https://example.com/mountains", {
  title: "Into the mountains",
  image: "https://photos.example/ridge.jpg",
});
test.beforeEach(async ({ context }) => {
  await signUp(context);
  await context.route("https://photos.example/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="540"><path fill="#e8b577" d="M0 0h900v540H0z"/><path fill="#334445" d="M0 430L500 50L900 540H0z"/></svg>',
    }),
  );
  await phone(context.request).push(story.records);
  await addText(
    context.request,
    story,
    '<article><figure><img alt="Ridge" src="https://photos.example/ridge.jpg"></figure>' +
      '<article><figure><a href="https://example.com/original" target="_blank"><picture><img src="https://photos.example/lake.jpg" alt="Lake"></picture></a></figure></article>' +
      '<p><a href="https://example.com/map"><img src="https://photos.example/ridge.jpg" alt="Map">View map</a></p>' +
      paragraphs(24) +
      "</article>",
  );
});

test("home opens the shelf and long presses on Inbox and Up next never activate the row", async ({
  page,
  context,
}, info) => {
  test.skip(
    info.project.name === "webkit",
    "Touch injection requires Chromium",
  );
  await page.goto("/");
  const picker = page.getByRole("button", { name: "View, Inbox" });
  await picker.tap();
  const options = page.locator(".shelf-view-menu button");
  await expect(options).toHaveText([
    "Inbox1",
    "Favourites0",
    "Highlights0",
    "Finished0",
    "Didn’t finish0",
    "Archive0",
    "All articles1",
  ]);
  await expect(page.locator(".shelf-view-menu [data-divider]")).toHaveText([
    "Finished0",
    "All articles1",
  ]);
  await page.screenshot({
    path: info.outputPath("views.png"),
    animations: "disabled",
  });
  await page
    .locator(".shelf-view-menu")
    .getByRole("button", { name: "Inbox", exact: true })
    .tap();
  const touch = await context.newCDPSession(page);
  const menu = page.getByRole("menu", { name: "Into the mountains" });
  const hold = async (selector: string) => {
    const row = page.locator(selector);
    await expect(row).toBeVisible();
    const box = (await row.boundingBox())!;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + 42, y: box.y + box.height / 2 }],
    });
    await expect(menu).toBeVisible();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };
  await hold(".shelf-row .shelf-link");
  await expect(menu.getByRole("menuitem", { name: "Archive" })).toBeVisible();
  const plate = page.locator(".lift-menu-plate");
  await expect
    .poll(
      async () =>
        (await menu.boundingBox())!.y -
        (await plate.boundingBox())!.y -
        (await plate.boundingBox())!.height,
    )
    .toBeGreaterThan(2);
  await page.screenshot({
    path: info.outputPath("long-press.png"),
    animations: "disabled",
  });
  await menu.getByText("Add to queue").tap();
  await expect(menu).toBeHidden();
  await page.getByRole("button", { name: "Queue 1", exact: true }).tap();
  await hold(".shelf-queue .shelf-link");
  await menu.getByText("Didn’t finish").tap();
  await expect(page.locator(".shelf-feedback")).toContainText("Didn’t finish");
  await page.getByText("Undo", { exact: true }).tap();
  await expect(page.locator(".shelf-queue .shelf-link")).toBeVisible();
  await expect(page).toHaveURL("/");
});
test("context menus and existing bookmarks open on the shelf", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 840 });
  await page.goto("/");
  const row = page.locator(".shelf-row .shelf-link");
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Favourite", exact: true }).click();
  await expect(row.locator('[aria-label="Favourite"]')).toBeVisible();
  await row.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByText("Undo", { exact: true }).click();
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("link", { name: "Classic library" })).toHaveCount(
    0,
  );
  await page.goto("/library?q=mountains");
  await expect(page).toHaveURL("/?q=mountains");
  await expect(page.getByRole("searchbox")).toHaveValue("mountains");
  await expect(page.locator(".shelf-row strong")).toHaveText(
    "Into the mountains",
  );
});
test("linked images open at the tapped index and swipe without following the publisher link", async ({
  page,
  context,
  browserName,
}, info) => {
  await page.goto("/");
  await expect(page.locator(".shelf-row small")).toContainText("min");
  await page.locator(".shelf-row .shelf-link").tap();
  const lake = page.getByRole("button", { name: "Enlarge Lake" });
  await expect(lake).toBeVisible();
  await lake.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await lake.tap();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Image 2 of 3");
  await expect(dialog).toBeFocused();
  await expect(dialog).toHaveCSS("outline-style", "none");
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "solid");
  const current = dialog.locator("[data-current] img");
  await expect(current).toHaveAttribute("alt", "Lake");
  await page.screenshot({
    path: info.outputPath("gallery.png"),
    animations: "disabled",
  });
  if (browserName === "chromium") {
    const touch = await context.newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 328, y: 420 }],
    });
    for (let x = 308; x > 30; x -= 26)
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: 420 }],
      });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else await page.keyboard.press("ArrowRight");
  await expect(current).toHaveAttribute("alt", "Map");
  await page.keyboard.press("ArrowLeft");
  await expect(current).toHaveAttribute("alt", "Lake");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(lake).toBeFocused();
  await expect(lake).toHaveCSS("outline-style", "none");
  expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(3);
  await page.getByRole("button", { name: "Enlarge Map" }).tap();
  await expect(dialog).toHaveAccessibleName("Image 3 of 3");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("View map", { exact: true })).toHaveAttribute(
    "href",
    "https://example.com/map",
  );
  expect(context.pages()).toHaveLength(1);
  await page.goto("/?article=" + story.id);
  await lake.press("Enter");
  await expect(dialog).toHaveAccessibleName("Image 2 of 3");
  await expect(current).toHaveAttribute("alt", "Lake");
  expect(context.pages()).toHaveLength(1);
});

test("opening a row before its first text sync stays in the new reader", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/arctic-content/sync/v3/pull**", async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/");
    await page.locator(".shelf-link").tap();
    await expect(page.getByText("Opening article…")).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator(".study-sheet .prose")).toContainText(
    "Paragraph 24.",
  );
  await expect(page).toHaveURL("/?article=" + story.id);
  await swipeHome(page);
});

test("a right swipe from an old bookmark opens the shelf shown behind the article", async ({
  page,
}) => {
  await page.goto("/library");
  await page.locator(".shelf-main [data-copy] strong").first().tap();
  await expect(page).toHaveURL("/?article=" + story.id);
  await swipeHome(page);
  await expect(page).toHaveURL("/");
});

async function swipeHome(page: Page) {
  // WebKit has no native touch-drag API in Playwright.
  await page
    .locator(".prose p")
    .first()
    .evaluate((target) => {
      for (const [type, clientX] of [
        ["touchstart", 90],
        ["touchmove", 265],
        ["touchend", 265],
      ] as const) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", {
          value: type === "touchend" ? [] : [{ clientX, clientY: 310 }],
        });
        target.dispatchEvent(event);
      }
    });
  await expect(page.locator(".shelf-tabs")).toHaveAttribute(
    "data-page",
    "inbox",
  );
}
