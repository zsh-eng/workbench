import { expect, type Page } from "@playwright/test";

// Use the real touch scroller, including inertial snapping between pages.
export default async function ({ page }: { page: Page }) {
  const client = await page.context().newCDPSession(page);
  const pause = (ms: number) => page.waitForTimeout(ms);
  const tap = async (name: string, ms = 740) => {
    await page.getByRole("button", { name, exact: true }).first().tap();
    await pause(ms);
  };
  await pause(550);
  await tap("Article", 1000);
  await tap("Settings", 1100);
  await tap("Article", 800);
  await tap("Inbox", 680);
  await tap("View, Inbox", 450);
  await tap("Highlights", 1080);
  await tap("Share passage", 920);
  await expect(
    page.getByRole("button", { name: "Glass background" }),
  ).toBeVisible();
  const card = page.locator(".passage-card canvas");
  const track = page.locator(".passage-backgrounds");
  for (const colour of ["Lagoon", "Dusk", "Pine", "Glass"]) {
    if (colour === "Dusk") await tap("Sentence", 720);
    const initial = await card.boundingBox();
    const start = await track.evaluate((el) => el.scrollLeft);
    const box = (await page.locator(".passage-paper").boundingBox())!;
    const y = box.y + box.height * 0.55;
    const x = box.x + box.width * 0.88;
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (let i = 1; i <= 14; i++) {
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: x - box.width * 0.77 * Math.sin((Math.PI * i) / 28), y },
        ],
      });
      if (i === 7) {
        const offset = (await track.evaluate((el) => el.scrollLeft)) - start;
        expect(offset).toBeGreaterThan(box.width * 0.2);
        expect(offset).toBeLessThan(box.width * 0.8);
        expect(await card.boundingBox()).toEqual(initial);
        if (colour === "Dusk")
          await page.screenshot({ path: "arctic-study.local/mid-swipe.png" });
      }
    }
    await pause(100);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await pause(790);
    await expect(
      page.locator(".passage-dots [aria-pressed=true]"),
    ).toHaveAttribute("aria-label", colour + " background");
    expect(await card.boundingBox()).toEqual(initial);
  }

  await tap("Paragraph", 1450);
  await tap("Quote", 1050);
}
