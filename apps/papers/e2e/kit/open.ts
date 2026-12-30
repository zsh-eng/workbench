import type { Page } from "@playwright/test";

// Include the real route, local file lookup, worker and text layer. The first
// animation frame after both layers are in the document ends the measurement.
export default async function open({ page }: { page: Page }) {
  const title = process.env.PAPERS_KIT_TITLE;
  const target = Number(process.env.PAPERS_KIT_PAGE || 0);
  if (!Number.isSafeInteger(target) || target < 0) throw Error("Choose a positive page number.");
  const link = title
    ? page.getByRole("link", { name: "Open " + title, exact: true }).first()
    : page.locator(".paper-link").first();
  await link.waitFor();
  return link.evaluate(async (el, target) => {
    el.scrollIntoView({ block: "center" });
    await new Promise(requestAnimationFrame);
    const start = performance.mark("kit:open:start").startTime;
    (el as HTMLAnchorElement).click();
    while (performance.now() - start < 12000) {
      await new Promise(requestAnimationFrame);
      // A prefetched neighbor can finish before the requested sheet.
      // A scan has an empty text layer but is still a complete page.
      const root = document.querySelector(".pdf-scroll");
      if (!root) continue;
      const bounds = root.getBoundingClientRect();
      for (const layer of root.querySelectorAll(".sheet .textLayer")) {
        const sheet = layer.closest<HTMLElement>(".sheet")!;
        if (target && Number(sheet.dataset.page) !== target) continue;
        if (!sheet.querySelector("canvas")) continue;
        const rect = sheet.getBoundingClientRect();
        if (rect.bottom > bounds.top && rect.top < bounds.bottom)
          return performance.mark("kit:open:end").startTime - start;
      }
    }
    throw Error("Open a desktop PDF with the requested page visible.");
  }, target);
}
export async function reset({ page }: { page: Page }) {
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.locator(".lib-head").waitFor();
}
