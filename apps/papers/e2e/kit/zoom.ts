import type { Page } from "@playwright/test";

// Trace movement and the subsequent detail render separately. Supply a
// multi-page paper with PAPERS_KIT_INPUT to include real text and graphics.
export default async function zoom({ page }: { page: Page }) {
  await page.locator(".paper-link").first().click();
  await page.locator(".sheet canvas").first().waitFor();
  const field = page.getByLabel("Page", { exact: true });
  await field.fill("6");
  await field.press("Enter");
  const sheet = page.locator('.sheet[data-page="6"]');
  await sheet.locator(".textLayer span").first().waitFor();
  await page.locator(".pdf-scroll").evaluate((el) => {
    el.scrollTop += 125;
  });
  await page.waitForTimeout(450);
  return sheet.evaluate(async (sheet) => {
    const scroll = sheet.closest<HTMLElement>(".pdf-scroll")!;
    const rect = scroll.getBoundingClientRect();
    const frame = () => new Promise<number>(requestAnimationFrame);
    const start = performance.now();
    const mark = (name: string) => performance.mark("kit:" + name);
    async function span(name: string, ms: number) {
      const begin = performance.now();
      while (performance.now() - begin < ms) await frame();
      mark(name + ":end");
    }
    mark("button:start");
    document.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();
    // A fixed window includes idle compositor ticks after motion ends.
    // Mark the actual animation and count refinement separately.
    while (scroll.hasAttribute("data-zooming")) {
      if (performance.now() - start > 3000) throw Error("Zoom never settled.");
      await frame();
    }
    mark("button:end");
    mark("redraw:start");
    await span("redraw", 410);
    mark("pinch:start");
    for (let i = 0; i < 34; i++) {
      scroll.dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          deltaY: -2.1,
          cancelable: true,
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height * 0.4,
        }),
      );
      await frame();
    }
    mark("pinch:end");
    mark("settle:start");
    await span("settle", 580);
    return performance.now() - start;
  });
}
