import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { SAMPLE_EPUB_PATH, waitForReaderReady, waitForArrival } from "../helpers/fixtures";

// One fresh local library per run. Mark the real input events so the trace
// excludes the picker and Playwright's actionability checks.
export default async function openArrival({ page }: { page: Page }) {
  const buffer = await readFile(process.env.READER_IMPORT_EPUB ?? SAMPLE_EPUB_PATH);
  const add = page
    .getByRole("button", { name: /^(Open a book|Choose EPUB files|Add books)$/ })
    .first();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), add.tap()]);
  await page.evaluate(() => {
    document.addEventListener(
      "change",
      () => {
        performance.mark("kit:import:start");
        const frame = () => {
          if (!document.querySelector("[data-arrival-sheet='ready'] canvas[data-painted]")) {
            requestAnimationFrame(frame);
            return;
          }
          performance.mark("binding");
          performance.mark("kit:reveal:start");
          performance.mark("kit:import:end");
          window.setTimeout(() => performance.mark("kit:reveal:end"), 1200);
        };
        requestAnimationFrame(frame);
      },
      { capture: true, once: true },
    );
    document.addEventListener(
      "click",
      () => {
        performance.mark("kit:read:start");
        const frame = () => {
          const content = document.querySelector("[data-reader-ready]");
          if (content && !performance.getEntriesByName("page").length) performance.mark("page");
          if (
            performance.getEntriesByName("page").length &&
            !document.querySelector(
              "[data-arrival-sheet],[data-arrival-flight],[data-arrival-opening]",
            )
          ) {
            performance.mark("kit:read:end");
            return;
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      },
      { capture: true, once: true },
    );
  });
  await chooser.setFiles({ name: "Book.epub", mimeType: "application/epub+zip", buffer });
  const sheet = await waitForArrival(page);
  if (!process.env.READER_TAP_IMMEDIATELY) {
    await page.waitForFunction(() => performance.getEntriesByName("kit:reveal:end").length > 0);
    await page.waitForTimeout(400);
  }
  const spine = await sheet
    .locator("canvas[data-painted]")
    .evaluate((canvas: HTMLCanvasElement) => {
      const rgb = canvas
        .getContext("2d")!
        .getImageData(canvas.width * 0.25, canvas.height * 0.4, 1, 1).data;
      return Array.from(rgb);
    });
  const book = sheet.locator("button:has(canvas)");
  if (await book.count()) await book.tap();
  else await sheet.getByRole("button", { name: "Read now" }).tap();
  await waitForReaderReady(page);
  await page.waitForFunction(() => performance.getEntriesByName("kit:read:end").length > 0);
  const times = await page.evaluate(() => {
    const at = (name: string) => performance.getEntriesByName(name)[0]!.startTime;
    return {
      binding: Math.round(at("binding") - at("kit:import:start")),
      page: Math.round(at("page") - at("kit:read:start")),
      revealed: Math.round(at("kit:read:end") - at("kit:read:start")),
    };
  });
  console.log(JSON.stringify({ ...times, spine }));
  await page.waitForTimeout(850);
  return times.binding;
}
