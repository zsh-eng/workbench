import { expect } from "@playwright/test";
import { test, key } from "./steps";

test("settings pages share one docked pane and keyboard focus", async ({ app }) => {
  await key(app, "Mod+,");
  const panel = app.getByRole("complementary", { name: "Settings" });
  const nav = panel.getByRole("navigation", { name: "Preferences" });
  await expect(nav).toBeVisible();
  const root = await panel.elementHandle();
  const rail = await nav.elementHandle();
  await expect(app.getByRole("dialog")).toHaveCount(0);
  const pane = app.locator("[data-focused]");
  await expect
    .poll(async () => {
      const box = (await pane.boundingBox())!;
      return box.x + box.width <= (await panel.boundingBox())!.x + 1;
    })
    .toBe(true);
  const frame = await panel.boundingBox();
  for (const name of ["Shortcuts", "Plugins", "Vaults", "Sync and agents", "Editor"]) {
    const button = nav.getByRole("button", { name, exact: true });
    await button.focus();
    await key(app, "Enter");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    expect(await panel.evaluate((el, original) => el === original, root)).toBe(true);
    expect(await nav.evaluate((el, original) => el === original, rail)).toBe(true);
    await expect(button).toBeFocused();
    expect(await panel.boundingBox()).toEqual(frame);
  }
  await key(app, "Escape");
  await expect(panel).toHaveCount(0);
});

test("vault setup keeps drafts and drops pairing secrets when leaving the page", async ({
  app,
}) => {
  await key(app, "Mod+,");
  const settings = app.getByRole("complementary", { name: "Settings" });
  const go = (name: string) => settings.getByRole("button", { name, exact: true }).click();
  await go("Vaults");
  await go("New vault");
  const title = settings.getByRole("textbox", { name: "New vault" });
  await expect(title).toBeFocused();
  await title.press("Enter");
  await expect(settings.getByRole("alert")).toHaveText("Enter a name.");
  await title.fill("Unfinished");
  await key(app, "Escape");
  await go("New vault");
  await expect(title).toHaveValue("Unfinished");
  await go("Cancel");
  await go("Sync and agents");
  const address = settings.getByLabel("Hub address");
  const keyField = settings.getByLabel(/Pairing key/);
  await address.fill("https://example.invalid");
  await keyField.fill("test-only");
  await key(app, "Escape");
  await key(app, "Mod+,");
  await go("Sync and agents");
  await expect(address).toHaveValue("https://example.invalid");
  await expect(keyField).toHaveValue("");
  await address.fill("https://alice:secret@example.invalid/");
  await key(app, "Escape");
  await key(app, "Mod+,");
  await go("Sync and agents");
  await expect(address).toHaveValue("");
});

test("menus toggle in place and support keyboard navigation and focus return", async ({ app }) => {
  const trigger = app.getByRole("button", { name: "Vault menu" });
  const menu = app.getByRole("menu");
  await trigger.click();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await key(app, "End");
  await expect(menu.getByRole("menuitem", { name: "Settings", exact: true })).toBeFocused();
  await menu.getByRole("menuitem", { name: "Import", exact: true }).focus();
  await key(app, "ArrowRight");
  await expect(menu.getByRole("menuitem", { name: "Back" })).toBeFocused();
  await key(app, "ArrowLeft");
  await expect(menu.getByRole("menuitem", { name: "Import", exact: true })).toBeFocused();
  await key(app, "Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(menu).toBeVisible();
  await trigger.click();
  await expect(menu).toHaveCount(0);
});

test("Trash lists deleted notes and restores the chosen file in place", async ({ app }) => {
  const tree = app.getByRole("tree");
  const weather = tree.getByRole("treeitem", { name: "Weather log" });
  await weather.click({ button: "right" });
  await app.getByRole("menuitem", { name: /Move to Trash/ }).click();
  await expect(weather).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await app.getByRole("button", { name: "Vault menu" }).click();
  await app.getByRole("menuitem", { name: /Open Trash/ }).click();
  const list = app.getByRole("complementary", { name: "Trash" });
  await expect(list.getByRole("combobox")).toBeFocused();
  const row = list.getByRole("option", { name: /Weather log/ });
  await expect(row).toContainText("Restore");
  await row.click();
  await expect(weather).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(app.locator("[data-focused]")).toHaveAttribute("aria-label", /Weather log.md$/);
});
