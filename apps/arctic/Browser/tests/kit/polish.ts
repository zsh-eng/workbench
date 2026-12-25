import { expect, type Page } from "@playwright/test";

// Replay the same decisions against two frozen offline libraries on a common clock.
export default async function ({ page }: { page: Page }) {
  const start = Date.now();
  const at = (ms: number) =>
    page.waitForTimeout(Math.max(0, start + ms - Date.now()));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const scroll = (dy: number) =>
    page.evaluate((top) => scrollBy({ top, behavior: "smooth" }), dy);
  await at(1100);
  await button("Queue 3").tap();
  const rows = page.locator(".shelf-queue li");
  const first = await rows.first().locator("strong").innerText();
  await at(2400);
  const handle = rows.first().locator(".shelf-handle");
  if ((await handle.getAttribute("draggable")) === "true") {
    await at(2860);
    await button("Move down " + first).tap();
  } else {
    const client = await page.context().newCDPSession(page);
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (let i = 1; i <= 20; i++) {
      await at(2400 + i * 24);
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x, y: y + (85 * (1 - Math.cos((Math.PI * i) / 20))) / 2 },
        ],
      });
    }
    await at(3020);
    await page.screenshot({ path: "arctic-study.local/polish/drag.png" });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await expect(rows.nth(1).locator("strong")).toHaveText(first);
  await at(4000);
  await button("Remove " + first).tap();
  await expect(rows).toHaveCount(2);
  await at(5300);
  await button("Library").tap();
  await at(6200);
  await scroll(740);
  await at(7560);
  const saved = page.locator(".shelf-row .shelf-link");
  const article = saved.nth(6);
  const preceding = await saved.nth(5).locator("strong").innerText();
  const neighbour = saved.filter({ hasText: preceding });
  const anchor = await neighbour.boundingBox();
  await page.screenshot({ path: "arctic-study.local/polish/open.png" });
  await article.tap();
  await page.locator(".prose").waitFor();
  await at(9060);
  await scroll(790);
  await at(10200);
  await scroll(-110);
  await at(11600);
  await button("Article actions").tap();
  await at(12700);
  await button("Archive").tap();
  await page.screenshot({ path: "arctic-study.local/polish/return.png" });
  await at(14400);
  await button("Undo").tap();
  await at(15500);
  await page.screenshot({ path: "arctic-study.local/polish/undo.png" });
  await at(15700);
  if (!page.url().includes("/before/")) {
    expect(
      Math.abs((await neighbour.boundingBox())!.y - anchor!.y),
    ).toBeLessThan(3);
  }
  await button("Settings").tap();
  await at(16900);
  await page
    .getByRole("button", { name: /^Theme\b/ })
    .first()
    .tap();
  await at(18100);
  await button("Folio").tap();
  await at(19700);
}
