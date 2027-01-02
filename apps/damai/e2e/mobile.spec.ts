import { expect, type CDPSession, type Page } from "@playwright/test";
import { button, editor, field, focus, key, test } from "./steps";

const ios =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
const android =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/137.0 Mobile Safari/537.36";

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 393, height: 852 },
  userAgent: async ({ browserName }, use) => use(browserName === "webkit" ? ios : android),
});

test("dark mobile canvas stays black through rotation and follows the system theme", async ({
  app,
}) => {
  const surface = app.locator("[data-platform]");
  const chrome = app.locator('meta[name="theme-color"]');
  await app.emulateMedia({ colorScheme: "dark" });
  for (const [width, height] of [
    [393, 852],
    [852, 393],
  ] as const) {
    await app.setViewportSize({ width, height });
    await expect(surface).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(app.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(chrome).toHaveAttribute("content", "#000000");
  }
  await app.emulateMedia({ colorScheme: "light" });
  await expect(surface).not.toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(chrome).not.toHaveAttribute("content", "#000000");
});

async function fit(page: Page) {
  const overflow = await page
    .locator('dialog,aside,[role=group],[role=tree],nav,[role="menu"]')
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1)
        .map((n) => [n.getAttribute("aria-label") ?? n.tagName, n.scrollWidth, n.clientWidth]),
    );
  expect(overflow).toEqual([]);
}

test("the phone fade reaches the home indicator when its controls sit above it", async ({
  app,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "CDP exposes safe-area simulation");
  const client = await app.context().newCDPSession(app);
  const fade = app.locator("[data-bottom-fade]");
  await expect(fade).toBeVisible();
  // Simulate the native toolbar disappearing, the keyboard coming up, and
  // returning to the note with a different bottom inset after a transition.
  for (const [bottom, toolbar] of [
    [34, 0],
    [0, 54],
    [34, 54],
    [21, 0],
  ] as const) {
    await client.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom } });
    await app.locator("[data-platform]").evaluate((el, size) => {
      (el as HTMLElement).style.setProperty("--chrome-bottom", size + "px");
    }, toolbar);
    await expect
      .poll(() =>
        fade.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return [
            rect.bottom - window.innerHeight,
            rect.height,
            getComputedStyle(el).backgroundImage !== "none",
          ];
        }),
      )
      .toEqual([0, bottom + toolbar + 22, true]);
  }
});

test("phone search, file tree, note outline and editing stay usable after rotation", async ({
  app,
  browserName,
}) => {
  const platform = browserName === "webkit" ? "ios" : "android";
  await expect(app.locator("[data-platform]")).toHaveAttribute("data-platform", platform);
  const hit = async (label: string) => button(app, label).tap();
  const drawer = app.locator('div[role="dialog"]');
  const h1 = editor(app).getByText("The shape of silence", { exact: false }).first();
  await expect(h1).toBeVisible();
  await hit("Note details");
  await expect(drawer.getByText("Listening at low tide")).toBeVisible();
  await expect(drawer.getByText("Outline", { exact: true })).toHaveCount(1);
  await hit("Links");
  await expect(drawer.getByText("Backlinks")).toBeVisible();
  await hit("Properties");
  await expect(drawer.getByText("Coast/The shape of silence.md")).toBeVisible();
  await hit("Outline");
  await drawer.getByText("On the next visit").tap();
  await expect(drawer).toHaveCount(0);
  await expect(editor(app).getByText("On the next visit")).toBeInViewport();
  await hit("Show files");
  await hit("Quick open");
  await expect(field(app)).toBeFocused();
  await field(app).fill("Field recordings");
  await hit("Search");
  await expect(field(app)).toHaveValue("Field recordings");
  await hit("Quick open");
  await app.getByRole("option").filter({ hasText: "Field recordings" }).first().tap();
  await expect(focus(app)).toHaveAttribute("aria-label", /Field recordings.md$/);
  await expect(editor(app).locator("table")).toContainText("Tidal pool");
  await app.evaluate(() => window.dispatchEvent(new Event("damai:back", { cancelable: true })));
  await expect(field(app)).toHaveValue("Field recordings");
  await expect(app.getByRole("option", { selected: true })).toContainText("Field recordings");
  await hit("Dismiss");
  await hit("Show files");
  await expect(drawer.getByRole("treeitem", { selected: true })).toContainText("Field recordings");
  await expect(drawer.locator("kbd")).toHaveCount(0);
  await app.setViewportSize({ width: 320, height: 568 });
  await fit(app);
  await hit("Vault menu");
  await app.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  await expect(app.getByRole("complementary", { name: "Settings" })).toBeVisible();
  await fit(app);
  await hit("Editor");
  await expect(app.getByRole("slider", { name: "Text size" })).toBeVisible();
  await hit("Back to Settings");
  await expect(button(app, "Editor")).toBeFocused();
  await key(app, "Escape");
  await app.setViewportSize({ width: 852, height: 393 });
  await expect(app.locator("[data-platform]")).toHaveAttribute("data-platform", platform);
  await hit("Show files");
  await hit("Quick open");
  await expect(field(app)).toBeFocused();
  await fit(app);
  await key(app, "Escape");
  await app.setViewportSize({ width: 393, height: 852 });
  await hit("New note");
  await app.getByRole("textbox", { name: "New note" }).fill("After the rain");
  await key(app, "Enter");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("A drop fell on the roof.");
  await expect(app.getByRole("navigation", { name: "Editing" })).toBeVisible();
  await hit("Finish editing");
  await expect(editor(app)).not.toBeFocused();
  await expect(app.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
  await app.reload();
  await expect(editor(app)).toHaveText(/A drop fell on the roof/);
});

test("reduced motion removes panel animations and keeps the action menu reachable", async ({
  app,
}) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await button(app, "Show files").tap();
  const drawer = app.locator('div[role="dialog"]');
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate((n) => n.getAnimations().length)).toBe(0);
  await button(app, "Hide sidebar").tap();
  await expect(drawer).toHaveCount(0);
  await button(app, "Pane actions").tap();
  const menu = app.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.locator("kbd")).toHaveCount(0);
  await expect(menu.getByRole("menuitem").filter({ has: app.locator("svg") })).toHaveText([
    "Move to Trash",
  ]);
  await menu.getByRole("menuitem", { name: "Commands", exact: true }).tap();
  await expect(field(app)).toBeFocused();
  await expect(button(app, "Commands")).toHaveAttribute("aria-pressed", "true");
  await expect(app.getByRole("option").first()).toBeVisible();
  await expect(app.getByRole("option").locator("svg")).toHaveCount(0);
  await fit(app);
});

async function swipe(
  client: CDPSession,
  app: Page,
  x: number,
  y: number,
  dx: number,
  dy: number,
  hold = false,
) {
  const send = async (type: "touchStart" | "touchMove" | "touchEnd", t: number) => {
    await client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: x + dx * t, y: y + dy * t, id: 0 }],
    });
  };
  await send("touchStart", 0);
  for (let i = 1; i <= 10; i++) await send("touchMove", i / 10);
  // Hold long enough for release velocity to decay for a short pull.
  if (hold) await app.evaluate(() => new Promise((resolve) => setTimeout(resolve, 130)));
  await send("touchEnd", 1);
}
test("touching rows preserves taps, short drags, scrolling and both dismiss directions", async ({
  app,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Playwright only exposes touch-drag input via CDP");
  const client = await app.context().newCDPSession(app);
  const drawer = app.locator('div[role="dialog"]');
  const settle = async () => {
    await expect(drawer).toBeVisible();
    await drawer.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
    });
  };
  // The quiet tree fits the entire sample on a tall screen. Exercise a
  // genuinely scrollable viewport, then verify the drawer remembers it.
  await app.setViewportSize({ width: 393, height: 580 });
  await button(app, "Show files").tap();
  await settle();
  await swipe(client, app, 224, 474, -43, 3, true);
  await settle();
  expect(Math.abs((await drawer.boundingBox())!.x)).toBeLessThan(1);
  await swipe(client, app, 218, 505, -5, -120, true);
  await expect.poll(() => app.getByRole("tree").evaluate((n) => n.scrollTop)).toBeGreaterThan(10);
  await swipe(client, app, 262, 437, -183, 4);
  await expect(drawer).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await button(app, "Show files").tap();
  await settle();
  await expect.poll(() => app.getByRole("tree").evaluate((n) => n.scrollTop)).toBeGreaterThan(10);
  await button(app, "Hide sidebar").tap();
  await expect(drawer).toHaveCount(0);
  await app.setViewportSize({ width: 393, height: 852 });
  await button(app, "Note details").tap();
  await settle();
  await swipe(client, app, 173, 325, 157, 1);
  await expect(drawer).toHaveCount(0);
  await button(app, "Pane actions").tap();
  const menu = app.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(app.locator("dialog")).toHaveCount(0);
  await app.touchscreen.tap(18, 120);
  await expect(menu).toHaveCount(0);
});

test("touch headings and body text share the same edge before and during editing", async ({
  app,
}) => {
  const note = editor(app);
  const first = note.getByRole("heading").first();
  await expect(first).toContainText("The shape of silence");
  const edges = () =>
    note.evaluate(async (el) => {
      await document.fonts.ready;
      const left = (row: Element) => {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const n = walker.currentNode;
          const start = n.textContent?.search(/[^#\s]/) ?? -1;
          if (start < 0) continue;
          const r = document.createRange();
          r.setStart(n, start);
          r.setEnd(n, start + 1);
          return r.getBoundingClientRect().left;
        }
        throw Error("No visible text");
      };
      const body = [...el.querySelectorAll(".cm-line")].find((n) =>
        n.textContent?.includes("the refrigerator"),
      )!;
      return [...el.querySelectorAll('[role="heading"]')].map((h) =>
        Math.abs(left(h) - left(body)),
      );
    });
  const aligned = async () => {
    const diffs = await edges();
    expect(diffs.length).toBeGreaterThan(1);
    expect(Math.max(...diffs)).toBeLessThan(1);
  };
  await aligned();
  await first.tap({ position: { x: 106, y: 17 } });
  await expect(note).toBeFocused();
  await aligned();
  await button(app, "Toggle Markdown source").tap();
  await expect(note.locator(".cm-line").first()).toHaveText("# The shape of silence");
});

test("a slow illustration decode never moves the heading below it", async ({ page }) => {
  await page.addInitScript(() => {
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...desc,
      set(value: string) {
        if (value.startsWith("blob:") && this.alt === "Soundings.svg") this.dataset.waiting = value;
        else desc.set!.call(this, value);
      },
    });
    document.addEventListener("release-image", () => {
      for (const image of document.querySelectorAll<HTMLImageElement>("img[data-waiting]"))
        desc.set!.call(image, image.dataset.waiting);
    });
  });
  await page.goto("/");
  const img = page.locator("img[data-waiting]");
  await expect(img).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  const heading = editor(page).getByRole("heading", { name: "Listening at low tide" });
  const before = await heading.boundingBox();
  expect(before).toBeTruthy();
  await page.evaluate(() => document.dispatchEvent(new Event("release-image")));
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await img.evaluate((img) => (img as HTMLImageElement).decode());
  expect(Math.abs((await heading.boundingBox())!.y - before!.y)).toBeLessThan(1);
});

test("mobile folders use regular text and the note title can be edited without a form sheet", async ({
  app,
}) => {
  await button(app, "Show files").tap();
  const folder = app.getByRole("treeitem", { name: "Coast", exact: true });
  await expect(folder).toHaveCSS("font-weight", "400");
  await expect(folder.locator("span").last()).toHaveCSS("font-weight", "400");
  await button(app, "Hide sidebar").tap();
  await key(app, "F2");
  const field = app.getByRole("textbox", { name: "Filename" });
  await expect(field).toHaveValue("The shape of silence");
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS("outline-style", "none");
  await expect(field).toHaveCSS("font-size", "16px");
  await field.fill("Weather log");
  await button(app, "Save name").tap();
  await expect(app.getByRole("alert")).toBeVisible();
  await button(app, "Cancel rename").tap();
  await expect(field).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/The shape of silence.md");
  await key(app, "F2");
  await field.fill("Shoreline");
  await button(app, "Save name").tap();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Shoreline.md");
});
