import { expect } from "@playwright/test";
import { test, editor, button, focus, key } from "./steps";

test.use({ isMobile: true, hasTouch: true, viewport: { width: 430, height: 932 } });
test("a tap previews a local illustration and pinch, pan and dismiss preserve the editor", async ({
  app,
  browserName,
}) => {
  const picture = editor(app).getByAltText("Soundings.svg");
  const ink = await picture.boundingBox();
  await picture.tap();
  const box = app.locator("dialog[data-lightbox]");
  const art = box.locator("img");
  await expect(art).toBeVisible();
  const settle = async () =>
    art.evaluate(async (e) => {
      await Promise.allSettled(e.getAnimations().map((a) => a.finished));
    });
  await settle();
  await button(app, "Zoom in").tap();
  await settle();
  const wide = await art.boundingBox();
  expect(wide!.width).toBeGreaterThan(860);
  await button(app, "Fit image").tap();
  await settle();
  if (browserName === "chromium") {
    const conn = await app.context().newCDPSession(app);
    const send = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      ...ps: [number, number][]
    ) =>
      conn.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: ps.map(([x, y], id) => ({ x, y, id })),
      });
    await send("touchStart", [170, 450], [260, 450]);
    for (let i = 1; i <= 7; i++) await send("touchMove", [170 - i * 8, 450], [260 + i * 8, 450]);
    await send("touchEnd");
    await expect(box).toHaveAttribute("data-zoom", "in");
    const zoom = await art.boundingBox();
    expect(zoom!.width).toBeGreaterThan(800);
    await send("touchStart", [178, 440]);
    await send("touchMove", [252, 511]);
    await send("touchEnd");
    expect((await art.boundingBox())!.x - zoom!.x).toBeGreaterThan(49);
    await button(app, "Fit image").tap();
    await settle();
    await send("touchStart", [165, 457]);
    await send("touchMove", [162, 580]);
    await send("touchCancel");
    await settle();
    await expect(box).toHaveAttribute("data-zoom", "fit");
    await send("touchStart", [165, 457]);
    await send("touchMove", [162, 580]);
    await send("touchMove", [162, 629]);
    await send("touchEnd");
    await conn.detach();
  } else {
    await app.setViewportSize({ width: 844, height: 390 });
    await expect(art).toBeInViewport();
    await app.setViewportSize({ width: 430, height: 932 });
    await key(app, "Escape");
  }
  await expect(box).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await expect(picture).toBeVisible();
  await expect
    .poll(async () => Math.abs((await picture.boundingBox())!.y - ink!.y))
    .toBeLessThan(1);
});
test("a reduced motion lightbox closes without animating", async ({ app }) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await editor(app).getByAltText("Soundings.svg").tap();
  const box = app.locator("dialog[data-lightbox]");
  await expect(box).toBeVisible();
  expect(await box.evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0);
  await button(app, "Close image").tap();
  await expect(box).toHaveCount(0);
});
