import { expect, test } from "@playwright/test";
import { article, phone, signUp } from "./phone";
import { publisher } from "./publisher";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ context }) => signUp(context));

test("Continue reading scrolls between covers without changing the queue", async ({
  page,
  context,
  browserName,
}, info) => {
  const site = await publisher();
  try {
    const stories = [0, 1, 2].map((i) =>
      article("https://example.com/in-progress-" + i, {
        title:
          i === 1
            ? "The long road home along the edge of the coast"
            : "In progress " + i,
        image: site.origin + "/cover.svg?tone=" + i,
      }),
    );
    const inbox = Array.from({ length: 12 }, (_, i) =>
      article("https://example.org/notes-" + i, { title: "Field notes " + i }),
    );
    await phone(context.request).push(
      [...stories, ...inbox].flatMap((a) => a.records),
    );
    await phone(context.request, "arctic-reading").push(
      stories.map((a, i) => ({
        key: "session/position/" + a.id + "/phone",
        value: JSON.stringify({
          savedAt: Date.now() - 10000 * i,
          anchor: "",
          fraction: 0,
          progress: 0.4,
          index: 1,
        }),
      })),
    );
    await page.goto("/shelf");
    const strip = page.locator(".resume-strip");
    await expect(strip.locator(".resume-art img[data-loaded]")).toHaveCount(3);
    await expect(strip.locator(".shelf-current strong").nth(1)).toHaveCSS(
      "opacity",
      "1",
    );
    const checkAxes = async () => {
      const dimensions = await strip.evaluate((el) => ({
        horizontal: el.scrollWidth - el.clientWidth,
        vertical: el.scrollHeight - el.clientHeight,
        overflowY: getComputedStyle(el).overflowY,
      }));
      expect(dimensions.horizontal).toBeGreaterThan(0);
      expect(dimensions.vertical).toBe(0);
      expect(dimensions.overflowY).toBe("hidden");
    };
    await checkAxes();
    if (browserName === "chromium") {
      const client = await context.newCDPSession(page);
      const swipe = async (dx: number, dy: number) => {
        const box = (await strip.boundingBox())!;
        const touch = (i: number) =>
          client.send("Input.dispatchTouchEvent", {
            type: i === 0 ? "touchStart" : "touchMove",
            touchPoints: [
              { x: 275 + (dx * i) / 10, y: box.y + 130 + (dy * i) / 10 },
            ],
          });
        for (let i = 0; i <= 10; i++) await touch(i);
        await client.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      };
      // A mostly horizontal drag settles on the second card with no vertical drift.
      await swipe(-205, -18);
      const middle = strip.locator(".shelf-current").nth(1);
      await expect
        .poll(() =>
          middle.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return Math.abs(box.left + box.width / 2 - innerWidth / 2);
          }),
        )
        .toBeLessThan(1);
      await expect(strip.locator(".shelf-current strong").first()).toHaveCSS(
        "opacity",
        "0",
      );
      await expect(strip.locator(".shelf-current strong").last()).toHaveCSS(
        "opacity",
        "1",
      );
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await page.screenshot({ path: info.outputPath("middle.png") });
      const left = await strip.evaluate((el) => el.scrollLeft);
      // Vertical swipes over the same cover belong to the library.
      await swipe(4, -110);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40);
      expect(await strip.evaluate((el) => el.scrollTop)).toBe(0);
      expect(await strip.evaluate((el) => el.scrollLeft)).toBe(left);
      await page.evaluate(() => scrollTo(0, 0));
      await strip.evaluate((el) =>
        el.scrollTo({ left: 0, behavior: "instant" }),
      );
    }
    await page.getByRole("button", { name: "Queue 0", exact: true }).tap();
    await page.setViewportSize({ width: 1280, height: 850 });
    await expect(
      page.getByRole("button", { name: "Paste", exact: true }),
    ).toBeVisible();
    await checkAxes();
    await page
      .getByRole("button", { name: "Next article", exact: true })
      .click();
    await expect(strip.locator(".shelf-resume").last()).toBeInViewport({
      ratio: 0.95,
    });
    await expect(page.locator(".shelf-queue li")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Add to queue: In progress 2" })
      .click();
    await expect(page.locator(".shelf-queue li strong")).toHaveText(
      "In progress 2",
    );
    await expect(page.locator(".shelf-queue img")).toHaveCount(0);
  } finally {
    await site.close();
  }
});
