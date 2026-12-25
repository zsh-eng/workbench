import type { Page } from "@playwright/test";
import { expect, openAccountMenu } from "../helpers/fixtures";

export default async function bookImprint({ page }: { page: Page }) {
  const tap = (name: string) => page.getByRole("button", { name, exact: true }).tap();
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  const debug = page.getByRole("switch", { name: "Debug mode" });
  if (!(await debug.isChecked())) await debug.tap();
  await page.getByRole("link", { name: /^Debug tools/ }).tap();
  await page.getByRole("link", { name: /^Reading prompts/ }).tap();
  await tap("Cover & Undo");
  const picker = page.getByRole("combobox", { name: "Preview book" });
  const manual = page.getByRole("button", { name: "Mark as reading", exact: true });
  const ready = async () => {
    await expect(manual).toBeEnabled();
    await page.waitForTimeout(1050);
  };
  await ready();
  await tap("Simulate reading");
  await expect(page.getByRole("status"), "Automatic change").toContainText("Marked as reading");
  await page.waitForTimeout(2300);
  await tap("Undo");
  await page.waitForTimeout(950);
  await expect(page.getByRole("status")).toContainText("Want to read");
  const ids = await picker
    .locator("optgroup option")
    .evaluateAll((options) => options.map((o) => o.getAttribute("value")!));
  expect(ids.length).toBeGreaterThan(0);
  for (const id of [...ids.slice(0, 3), "no-cover"]) {
    await picker.selectOption(id);
    await ready();
    const slow = page.getByRole("checkbox", { name: "Slow motion" });
    if (await slow.isVisible()) await slow.check();
    await manual.tap();
    await expect(page.getByRole("status"), "Manual change").toContainText("Marked as reading");
    await page.waitForTimeout(2540);
    await tap("Undo");
    await page.waitForTimeout(1880);
  }
}
