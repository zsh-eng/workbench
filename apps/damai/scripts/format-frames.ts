import type { Page } from "@playwright/test";

// Run kit time in an isolated browser profile. Time only the shortcut through
// the DOM mutation. The trace also includes a rendering opportunity after it.
const editor = (p: Page) => p.locator("[data-focused] .cm-content");
const lines = Array.from(
  { length: 20 },
  (_, i) => "export function level" + i + "(x:number){return x>" + i + "}",
);

export default async function formatFrames({ page }: { page: Page }) {
  const content = editor(page);
  await content.waitFor();
  if (!(await content.evaluate((el) => el.dataset.benchmark))) {
    await page.keyboard.press("ControlOrMeta+n");
    await page.locator("dialog input").first().fill("Tide levels");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.matches("[data-focused] .cm-content"));
    await page.keyboard.insertText(["~~~ts", ...lines, "~~~"].join("\n"));
    await content.locator(".cm-line").nth(1).click();
    await content.evaluate((el) => {
      el.dataset.benchmark = "format";
    });
  }
  // Allow the real code-fence dwell timer to fire outside the measurement.
  await page.waitForTimeout(250);
  const result = await content.evaluateHandle((el) => {
    const sample = { elapsed: -1, done: false };
    const start = (event: KeyboardEvent) => {
      if (event.code !== "KeyF") return;
      window.removeEventListener("keydown", start, true);
      const label = "format-" + performance.getEntriesByName("format:dom").length;
      const t = performance.mark(`kit:${label}:start`).startTime;
      const observer = new MutationObserver(() => {
        if (!el.textContent?.includes("x: number")) return;
        observer.disconnect();
        sample.elapsed = performance.mark("format:dom").startTime - t;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            performance.mark(`kit:${label}:end`);
            sample.done = true;
          }),
        );
      });
      observer.observe(el, { subtree: true, childList: true, characterData: true });
    };
    window.addEventListener("keydown", start, true);
    return sample;
  });
  await page.keyboard.press("Alt+Shift+f");
  await page.waitForFunction((s) => s.done, result, { timeout: 5000 });
  const ms = await result.evaluate((s) => s.elapsed);
  await result.dispose();
  return ms;
}

export async function reset({ page }: { page: Page }) {
  await page.keyboard.press("ControlOrMeta+z");
  await editor(page)
    .locator(".cm-line")
    .filter({ hasText: "x:number" })
    .first()
    .waitFor({ timeout: 3000 });
}
