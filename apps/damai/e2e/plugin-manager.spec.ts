import { expect } from "@playwright/test";
import { addNote, editor, key, test } from "./steps";

test("search, filter and inspect plugins without activating them", async ({ app }) => {
  await key(app, "Mod+,");
  const panel = app.getByRole("complementary", { name: "Settings" });
  await panel.getByRole("button", { name: "Plugins", exact: true }).click();
  const search = panel.getByRole("textbox", { name: "Search plugins" });
  const rows = panel.getByRole("switch");
  await expect(rows).toHaveCount(7);
  await search.fill("pdf");
  await expect(rows).toHaveCount(1);
  await panel.getByRole("button", { name: "PDF viewer details" }).click();
  await expect(panel.getByText("Opening a PDF")).toBeVisible();
  await panel.getByRole("button", { name: "All plugins" }).click();
  await expect(search).toHaveValue("pdf");
  await panel.getByRole("button", { name: "Clear search" }).click();
  await panel.getByRole("switch", { name: "Formatter" }).click();
  await panel.getByRole("button", { name: "Disabled" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAccessibleName("Formatter");
  await key(app, "Escape");
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await editor(app).focus();
  await key(app, "Alt+Shift+f");
  await expect(panel.getByRole("switch", { name: "Formatter" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  expect(
    await app.evaluate(() =>
      performance
        .getEntriesByType("measure")
        .filter((e) => /^damai\.plugin\.(pdf|formatter|hosted|zip|journal|guides)$/.test(e.name)),
    ),
  ).toHaveLength(0);
});

test("toggling properties preserves the live Markdown and reconnects the editor", async ({
  app,
}) => {
  await addNote(app, "Property test", "---\nauthor: Maren # keep\n---\n\nText");
  const inline = editor(app).locator("[data-properties=inline]");
  await expect(inline).toContainText("Maren");
  for (const enable of [false, true]) {
    await key(app, "Mod+,");
    const panel = app.getByRole("complementary", { name: "Settings" });
    await panel.getByRole("button", { name: "Plugins", exact: true }).click();
    await panel.getByRole("switch", { name: "Properties" }).click();
    await key(app, "Escape");
    if (enable) await expect(inline).toContainText("Maren");
    else {
      await expect(inline).toHaveCount(0);
      await expect(editor(app)).toContainText("author: Maren # keep");
    }
  }
});

test("plugin controls fit a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/#plugins");
  const manager = page.getByRole("complementary", { name: "Settings" });
  await expect(manager.getByRole("switch")).toHaveCount(6);
  for (const toggle of await manager.getByRole("switch").all()) {
    const rect = await toggle.boundingBox();
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(360);
  }
  await manager.getByRole("switch", { name: "Workbench sync" }).click();
  await manager.getByRole("button", { name: "Back to Settings", exact: true }).click();
  await manager.getByRole("button", { name: "Sync and agents", exact: true }).click();
  await expect(manager.getByRole("button", { name: "Local hub", exact: true })).toBeVisible();
  await expect(manager.getByRole("button", { name: "Workbench", exact: true })).toHaveCount(0);
});

test("missing optional settings chunks leave notes and editor settings usable", async ({
  browser,
}) => {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await page.route(/\/assets\/PluginManager-[\w-]+\.js$/, (route) => route.abort());
    await page.goto("/#plugins");
    const panel = page.getByRole("complementary", { name: "Settings" });
    await expect(panel.getByRole("alert")).toContainText("Couldn’t open the plugin manager");
    await panel.getByRole("button", { name: "Editor", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Light", exact: true })).toBeVisible();
    await key(page, "Escape");
    await expect(editor(page)).toBeVisible();
  } finally {
    await page.close();
  }
});

test("two windows keep independent changes to plugin choices", async ({ context, page }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto("/#plugins");
    await expect(tab.getByRole("switch", { name: "Formatter" })).toBeVisible();
  }
  await page.getByRole("switch", { name: "Formatter" }).click();
  await other.getByRole("switch", { name: "ZIP export" }).click();
  await page.reload();
  for (const name of ["Formatter", "ZIP export"]) {
    await expect(page.getByRole("switch", { name })).toHaveAttribute("aria-checked", "false");
  }
});
