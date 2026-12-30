import { expect, test } from "@playwright/test";
test("sidebar hints wait once per group and remain inside the window without shifting buttons", async ({
  page,
}) => {
  await page.goto("/");
  const search = page.getByRole("button", { name: "Search", exact: true }).first();
  const hide = page.getByRole("button", { name: "Hide sidebar", exact: true }).first();
  const tip = page.getByRole("tooltip");
  await expect(search).toBeVisible();
  const start = await search.boundingBox();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1200));
  await search.dispatchEvent("pointerover", { pointerType: "mouse" });
  await page.clock.runFor(300);
  expect(await tip.count()).toBe(0);
  await page.clock.runFor(240);
  await expect(tip).toContainText("Search");
  await expect(tip.getByText(/K$/)).toBeVisible();
  await search.dispatchEvent("pointerout", { pointerType: "mouse" });
  await hide.dispatchEvent("pointerover", { pointerType: "mouse" });
  await expect(tip).toContainText("Hide sidebar");
  expect(await search.boundingBox()).toEqual(start);
  const box = await tip.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(8);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width - 8);
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
});
