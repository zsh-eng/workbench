import type { Page } from "@playwright/test";

// Drive the actual scroller by a fixed distance on every animation frame.
// Cover both unseen content and the return path, keeping the pointer over
// the shelf. Use kit frames for presentation (rAF alone misses raster stalls).
export default async function scroll({ page }: { page: Page }) {
  const list = process.env.PAPERS_KIT_VIEW === "list";
  const shelf = page.locator(".library");
  if (list && !(await page.locator(".list").count()))
    await page.getByRole("button", { name: "List view", exact: true }).click();
  await shelf
    .locator(list ? ".list .paper-link" : ".grid .paper-link")
    .first()
    .waitFor();
  await page.mouse.move(661, 471);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await page.waitForTimeout(500);
  return shelf.evaluate(async (root, list) => {
    const frames = 120;
    const step = list ? 96 : 128;
    const frame = () => new Promise<number>(requestAnimationFrame);
    if (root.scrollHeight - root.clientHeight < step * frames)
      throw new Error("Import a larger library before measuring scroll.");
    await frame();
    const start = performance.now();
    for (const d of [1, -1]) {
      const name = "kit:" + (d === 1 ? "down" : "return");
      performance.mark(name + ":start");
      let last = await frame();
      const dt: number[] = [];
      for (let i = 0; i < frames; i++) {
        root.scrollTop += d * step;
        const now = await frame();
        dt.push(now - last);
        last = now;
      }
      performance.mark(name + ":end");
      dt.sort((a, b) => a - b);
      performance.mark(
        name +
          ":p95-" +
          dt[Math.floor(frames * 0.95)].toFixed(1) +
          "-max-" +
          dt[frames - 1].toFixed(1),
      );
    }
    return performance.now() - start;
  }, list);
}
