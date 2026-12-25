import { expect, type Page } from "@playwright/test";

// Start in a shelf with a parked article and a queue. Touch the selected tab
// and scrub to its neighbour, then compare two layouts at the same passage.
export default async function ({ page }: { page: Page }) {
  const client = await page.context().newCDPSession(page);
  const wait = (ms: number) => page.waitForTimeout(ms);
  const nav = page.locator(".shelf-tabs");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  async function slide(to: string) {
    const source = (await nav.locator("[aria-current]").boundingBox())!;
    const target = (await nav
      .getByRole("button", { name: to, exact: true })
      .boundingBox())!;
    const y = source.y + source.height / 2;
    for (let i = 0; i <= 22; i++) {
      const x =
        source.x +
        source.width / 2 +
        ((target.x - source.x) * (1 - Math.cos((Math.PI * i) / 22))) / 2;
      await client.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x, y }],
      });
      await wait(18);
    }
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(
      nav.getByRole("button", { name: to, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await wait(900);
  }
  await wait(650);
  await page.locator(".shelf-row .shelf-link").nth(1).tap();
  await page.locator(".prose").waitFor();
  await wait(900);
  await slide("Settings");
  await slide("Article");
  await button("Typography").tap();
  await wait(950);
  await button("Themes").tap();
  await wait(850);
  await button("Folio").tap();
  await wait(1200);
  await page.keyboard.press("Escape");
  await wait(480);
  await page.evaluate(() =>
    scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "smooth",
    }),
  );
  await wait(1900);
  await expect(page.locator(".shelf-next")).toBeInViewport();
  await slide("Inbox");
  await expect(page.getByText("Almost done").first()).toBeVisible();
  await slide("Article");
  await expect(page.locator(".shelf-next")).toBeInViewport();
  await page.locator(".reading-done").tap();
  await expect(page.locator(".shelf-feedback")).toContainText("Finished");
  await wait(1300);
}
