import type { Page } from "@playwright/test";

// Run after sidebar-fixture.ts in an agent-kit desktop session, at 1400 × 840.
// Do not read layout on every scroll step. The browser tests check coverage
// separately so a geometry read can't force an early layout in this trace.
export default async function sidebarFrames({ page }: { page: Page }) {
  const mark = (name: string) => page.evaluate((label) => performance.mark("kit:" + label), name);
  const ready = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  await page.locator(".cm-content").first().waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.keyboard.press("ControlOrMeta+p");
  await page.getByRole("combobox").fill("Field recordings");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.locator("[data-focused] table").waitFor();
  async function resize(name: string, label: string, direction: number) {
    const seam = page.getByRole("separator", { name, exact: true });
    await seam.waitFor();
    await ready();
    const box = await seam.boundingBox();
    if (!box) throw Error("Expected a desktop divider");
    const x = box.x + 5,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await ready();
    await mark(label + ":start");
    // Stay away from both width limits. No stationary samples at the stops.
    await page.mouse.move(x - direction * 45, y, { steps: 24 });
    await page.mouse.move(x + direction * 72, y, { steps: 60 });
    await page.mouse.move(x, y, { steps: 36 });
    await page.mouse.up();
    await ready();
    await mark(label + ":end");
    if ((await seam.boundingBox())?.x !== box.x) throw Error(name + " drifted");
  }
  await resize("Resize sidebar", "files", 1);
  await page.getByRole("button", { name: "Note details", exact: true }).last().click();
  await resize("Resize details", "info", -1);
  const tree = page.getByRole("tree");
  await tree.evaluate((el) => {
    if (el.scrollHeight < 110000) throw Error("Run sidebar-fixture.ts first.");
    el.scrollTop = 10000;
  });
  await ready();
  await tree.evaluate(async (el) => {
    const start = el.scrollTop;
    for (const [label, speed] of [
      ["track", 56],
      ["fast", 190],
      ["flick", 385],
    ] as const) {
      performance.mark("kit:" + label + ":start");
      for (let i = 1; i <= 80; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        el.scrollTop = start + speed * (i <= 40 ? i : 80 - i);
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      performance.mark("kit:" + label + ":end");
    }
  });
}
