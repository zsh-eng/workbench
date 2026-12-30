import type { Page } from "@playwright/test";

// Play against the bundled Fieldwork vault with agent-kit time --runs 1
// --warmup 0 --trace frames.json. Each mark spans input through presentation.
export default async function workspaceFrames({ page }: { page: Page }) {
  const mark = async (label: string) =>
    page.evaluate((name) => {
      performance.mark("kit:" + name);
    }, label);
  const ready = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
  await page.locator(".cm-content").first().waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await ready();
  if ((page.viewportSize()?.width ?? 0) <= 740) {
    await page.getByRole("button", { name: "Show files" }).evaluate((el) => {
      performance.mark("kit:enter:start");
      (el as HTMLElement).click();
    });
    const drawer = page.locator("div[role=dialog]");
    await drawer.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      performance.mark("kit:enter:end");
    });
    const session = await page.context().newCDPSession(page);
    const box = (await drawer.boundingBox())!;
    const send = (type: "touchStart" | "touchMove" | "touchEnd", fraction: number) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [{ x: box.width * (0.82 - 0.61 * fraction), y: box.height * 0.54, id: 0 }],
      });
    await send("touchStart", 0);
    await mark("pull:start");
    for (let i = 1; i <= 44; i++) await send("touchMove", i / 44);
    await mark("pull:end");
    await mark("leave:start");
    await send("touchEnd", 1);
    await drawer.waitFor({ state: "detached" });
    await mark("leave:end");
    await session.detach();
    return;
  }
  await page.keyboard.press("ControlOrMeta+p");
  const input = page.getByRole("combobox");
  await input.fill("Field recordings");
  await page.keyboard.press("ControlOrMeta+Enter");
  const split = page.getByRole("separator", { name: "Resize columns" });
  await page.locator("[data-focused] table").waitFor();
  const box = (await split.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await ready();
  await mark("split:start");
  await page.mouse.move(x - 139, y, { steps: 46 });
  await page.mouse.move(x + 125, y, { steps: 88 });
  await page.mouse.up();
  await mark("split:end");
  const view = page.locator("[data-pane] .cm-scroller").first();
  await view.evaluate(async (el) => {
    const height = Math.min(el.scrollHeight - el.clientHeight, 650);
    if (height <= 0) throw Error("The sample must have enough text to scroll.");
    performance.mark("kit:scroll:start");
    for (let i = 0; i < 96; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      el.scrollTop = (height * (1 - Math.cos((i * Math.PI) / 48))) / 2;
    }
    performance.mark("kit:scroll:end");
  });
}
