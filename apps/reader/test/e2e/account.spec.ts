import { test, expect, openAccountMenu } from "./helpers/fixtures";

test("signed-out Devices requests neither sessions nor device activity", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("reader-debug-enabled-v1", "true"));
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/get-session", async (route) => {
    await waiting;
    await route.fallback();
  });
  let requests = 0;
  await page.route("**/api/{devices,sessions}", async (route) => {
    requests += 1;
    await route.fulfill({ json: { sessions: [] } });
  });
  await page.goto("/devices");
  await expect(page.getByRole("status", { name: "Loading devices" })).toBeVisible();
  await expect(page.locator("[data-sync-devices]")).toHaveCount(0);
  release();
  await expect(page.getByRole("button", { name: "Open a book", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(requests).toBe(0);
});

test.describe("Account menu", () => {
  test.use({ signedIn: true });
  test("names the account and leads to its devices", async ({ page }) => {
    await page.route("**/api/sessions", (route) => route.fulfill({ json: { sessions: [] } }));
    await page.goto("/");
    const menu = await openAccountMenu(page);
    await expect(menu.getByText("reader@example.test")).toBeVisible();
    await menu.getByRole("menuitem", { name: "Devices", exact: true }).click();
    await expect(page).toHaveURL("/devices");
    await expect(page.getByRole("heading", { name: "Devices", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Back to library" }).click();
    await expect(page).toHaveURL("/");
  });

  test("Paper fills the chosen mode's drawing and stays open", async ({ page }) => {
    await page.goto("/");
    const menu = await openAccountMenu(page);
    const mode = (name: string) => menu.getByRole("menuitemradio", { name, exact: true });
    // The active icon uses a second ink. The other two stay monochrome.
    const filled = (name: string) => mode(name).locator('svg [fill^="var(--"][fill$="-line)"]');
    // A closing menu stays on screen for its exit; only an open one has this.
    const open = () => expect(menu).toHaveAttribute("data-open", "");
    await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
    await expect(mode("Light")).toHaveAttribute("aria-checked", "true");
    await expect(filled("Light")).toHaveCount(1);
    await expect(filled("Dark")).toHaveCount(0);
    await expect(filled("Match system")).toHaveCount(0);

    await mode("Dark").click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await open();
    await expect(mode("Dark")).toHaveAttribute("aria-checked", "true");
    await expect(filled("Dark")).toHaveCount(1);
    await expect(filled("Light")).toHaveCount(0);

    // From the keyboard: up from the first item wraps to Sign out, then
    // reaches the last mode.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Account/ }).focus();
    await page.keyboard.press("ArrowDown");
    await open();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(mode("Match system")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(mode("Match system")).toHaveAttribute("aria-checked", "true");
    await expect(filled("Match system")).toHaveCount(1);
    await expect(filled("Dark")).toHaveCount(0);
    await open();
  });
});
