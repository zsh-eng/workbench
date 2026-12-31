import { expect, type Page } from "@playwright/test";
import { button, editor, focus, field, test } from "./steps";

const ios =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
const android =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/137.0 Mobile Safari/537.36";

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 393, height: 852 },
  userAgent: async ({ browserName }, use) => use(browserName === "webkit" ? ios : android),
});

async function touch(app: Page) {
  const client = await app.context().newCDPSession(app);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", x = 0, y = 0) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchStart" || type === "touchMove" ? [{ id: 0, x, y }] : [],
    });
  const move = async (x: number, y: number, dx: number, dy: number, steps = 10) => {
    await finger("touchStart", x, y);
    for (let i = 1; i <= steps; i++)
      await finger("touchMove", x + (dx * i) / steps, y + (dy * i) / steps);
  };
  const release = () => finger("touchEnd");
  const pause = async () => app.waitForTimeout(138);
  const stop = () => finger("touchCancel");
  return { finger, move, release, pause, stop, detach: () => client.detach() };
}

test("a drawer stays dismissed after crossing the desktop breakpoint and rotating back", async ({
  app,
}) => {
  const panel = app.locator('div[role="dialog"]');
  await button(app, "Show files").tap();
  await expect(panel.getByRole("tree")).toBeVisible();
  await app.setViewportSize({ width: 1360, height: 820 });
  await expect(app.locator("[data-platform=desktop]")).toBeVisible();
  await app.setViewportSize({ width: 393, height: 852 });
  await expect(button(app, "Show files")).toBeVisible();
  // The hidden, inert surface still paints. Check the DOM, including hidden roles.
  await expect(panel).toHaveCount(0);
  await expect(app.locator('[aria-label="Close drawer"]')).toHaveCount(0);
  await button(app, "Note details").tap();
  await expect(app.getByRole("dialog", { name: "Note details" })).toBeVisible();
});

for (const direction of ["opening", "closing"] as const) {
  test(`Back cancels the drawer’s ${direction} swipe before touchend`, async ({
    app,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Real multi-point touch input requires CDP");
    const { finger, move, release, detach } = await touch(app);
    const drawer = app.getByRole("dialog", { name: "Files", exact: true });
    if (direction === "opening") {
      await move(55, 146, 142, 4);
    } else {
      await button(app, "Show files").tap();
      await expect(drawer).toBeVisible();
      await expect.poll(() => drawer.evaluate((n) => n.getAnimations().length)).toBe(0);
      await move(242, 176, -48, 2);
    }
    await expect(drawer).toBeVisible();
    expect((await drawer.boundingBox())!.x).toBeLessThan(-20);
    await app.evaluate(() => window.dispatchEvent(new Event("damai:back", { cancelable: true })));
    await expect(drawer).toHaveCount(0);
    await finger("touchMove", 226, 150);
    await release();
    await expect(app.locator('div[role="dialog"]')).toHaveCount(0);
    await expect(app.locator('[aria-label="Close drawer"]')).toHaveCount(0);
    await detach();
  });
}

// CDP coalesces tiny moves. Replay individual samples to check that the very
// first eligible move stays cancellable, even in the WebKit project.
test("slow pulls survive a shallow first move, reverse and tick just once", async ({ app }) => {
  const result = await editor(app).evaluate((note) => {
    const feedback: string[] = [];
    Object.assign(window, { damaiNative: { haptic: async (kind: string) => feedback.push(kind) } });
    const cue = document.querySelector<HTMLElement>("[data-search-pull]")!;
    const send = (type: string, dx = 0, dy = 0) => {
      const touches = type === "touchcancel" ? [] : [{ clientX: 145 + dx, clientY: 170 + dy }];
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { touches, targetTouches: touches, changedTouches: touches });
      return !note.dispatchEvent(event);
    };
    send("touchstart");
    const first = send("touchmove", 2, 4);
    send("touchmove", 8, 9);
    send("touchmove", 9, 95);
    const armed = cue.hasAttribute("data-armed");
    send("touchmove", 10, 28);
    const reversed = !cue.hasAttribute("data-armed");
    send("touchmove", 12, 101);
    const rearmed = cue.hasAttribute("data-armed");
    send("touchcancel");
    send("touchstart");
    send("touchmove", 1, 10);
    send("touchcancel");
    const opacity = Number(getComputedStyle(cue).opacity);
    send("touchstart");
    const scroll = send("touchmove", 1, -4);
    send("touchcancel");
    return { first, armed, reversed, rearmed, feedback, opacity, scroll };
  });
  expect(result).toMatchObject({
    first: true,
    armed: true,
    reversed: true,
    rearmed: true,
    scroll: false,
  });
  expect(result.feedback.filter((kind) => kind !== "prepare")).toEqual(["tick"]);
  expect(result.opacity).toBeLessThan(0.5);
  await expect(field(app)).toHaveCount(0);
});

test("the focused editor accepts a slow right swipe without a software keyboard", async ({
  app,
}) => {
  await editor(app).focus();
  const result = await editor(app).evaluate((note) => {
    const send = (type: string, dx = 0, dy = 0) => {
      const touches = type === "touchcancel" ? [] : [{ clientX: 118 + dx, clientY: 190 + dy }];
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { touches, targetTouches: touches, changedTouches: touches });
      return !note.dispatchEvent(event);
    };
    send("touchstart");
    const first = send("touchmove", 4, 2);
    send("touchmove", 10, 9);
    send("touchmove", 138, 15);
    const open = !!document.querySelector('[role="dialog"][aria-label="Files"]');
    send("touchcancel");
    return { first, open };
  });
  expect(result).toEqual({ first: true, open: true });
  await expect(app.locator('div[role="dialog"]')).toHaveCount(0);
});

test("UIKit owns eligible pulls and the drawer still tracks non-cancelable moves", async ({
  app,
}) => {
  const trace = await editor(app).evaluate(async (note) => {
    const messages: Record<string, unknown>[] = [],
      haptics: string[] = [];
    const damaiPan = {
      postMessage: async (body: Record<string, unknown>) => {
        messages.push(body);
        return true;
      },
    };
    Object.assign(window, {
      damaiNative: { platform: "ios", haptic: async (kind: string) => haptics.push(kind) },
    });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: { messageHandlers: { damaiPan } },
    });
    const send = (type: string, dx = 0, dy = 0) => {
      const touches =
        type === "touchcancel" || type === "touchend"
          ? []
          : [{ clientX: 128 + dx, clientY: 186 + dy }];
      const event = new Event(type, { bubbles: true, cancelable: false });
      Object.assign(event, { touches, targetTouches: touches, changedTouches: touches });
      note.dispatchEvent(event);
    };
    send("touchstart");
    await Promise.resolve();
    send("touchmove", 2, 100);
    const cue = document.querySelector<HTMLElement>("[data-search-pull]")!;
    const armed = cue.hasAttribute("data-armed");
    send("touchend");
    const range = window.getSelection()!;
    range.selectAllChildren(note);
    send("touchstart");
    send("touchcancel");
    range.removeAllRanges();
    const scroller = note.closest<HTMLElement>(".cm-scroller")!;
    scroller.scrollTop = 70;
    send("touchstart");
    await Promise.resolve();
    send("touchmove", 144, 6);
    const body = document.querySelector('[role="dialog"][aria-label="Files"]');
    const extent = body?.getBoundingClientRect().right;
    send("touchcancel");
    return { messages, armed, haptics, extent };
  });
  expect(trace.messages).toHaveLength(3);
  expect(trace.messages[0]).toMatchObject({ atTop: true, x: 128, y: 186 });
  expect(trace.messages[1]).toMatchObject({ atTop: false });
  expect(trace.messages[2]).toEqual({ cancel: trace.messages[1]!.id });
  expect(trace.armed).toBe(false);
  expect(trace.haptics).toEqual([]);
  expect(trace.extent).toBeCloseTo(144, -1);
  await expect(app.locator('div[role="dialog"]')).toHaveCount(0);
  await expect(field(app)).toHaveCount(0);
  await app.evaluate(
    (target) =>
      window.dispatchEvent(
        new CustomEvent("damai:command", { detail: { id: "view.quickOpen", target } }),
      ),
    trace.messages[0]!.file,
  );
  await expect(field(app)).toBeFocused();
});

test("a table keeps its own horizontal gesture in the iPhone shell", async ({ app }) => {
  await button(app, "Show files").tap();
  await button(app, "Quick open").tap();
  await field(app).fill("Field recordings");
  await app.getByRole("option").filter({ hasText: "Field recordings" }).first().tap();
  const table = focus(app).locator(".md-table-scroll").first();
  await expect(table).toBeVisible();
  const state = await table.evaluate((node) => {
    let grants = 0;
    const damaiPan = {
      postMessage: async () => {
        grants++;
        return true;
      },
    };
    Object.assign(window, { damaiNative: { platform: "ios" } });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: { messageHandlers: { damaiPan } },
    });
    const emit = (type: string, x: number) => {
      const touches = type === "touchcancel" ? [] : [{ clientX: x, clientY: 280 }];
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { touches, targetTouches: touches, changedTouches: touches });
      return !node.dispatchEvent(event);
    };
    emit("touchstart", 95);
    const prevented = emit("touchmove", 262);
    emit("touchcancel", 262);
    return { prevented, grants };
  });
  expect(state).toEqual({ prevented: false, grants: 0 });
});

test("a swipe follows the finger, allows reversal and only arms Quick open at the top", async ({
  app,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Real multi-point touch input requires CDP");
  const { finger, move, release, pause, stop, detach } = await touch(app);
  const drawer = app.getByRole("dialog", { name: "Files", exact: true });
  const details = app.getByRole("dialog", { name: "Note details", exact: true });
  const page = focus(app).locator(".cm-scroller");
  const cue = app.locator("[data-search-pull]");
  await move(55, 146, 142, 4);
  const mid = await drawer.boundingBox();
  expect(mid!.x).toBeLessThan(-40);
  expect(mid!.x + mid!.width).toBeCloseTo(142, -1);
  await finger("touchMove", 78, 146);
  await pause();
  await release();
  await expect(drawer).toHaveCount(0);
  await expect(app.locator('[aria-label="Files"][role="dialog"]')).toHaveCount(0);
  await move(55, 146, 203, 4);
  await release();
  await expect(app.getByRole("tree")).toBeVisible();
  await button(app, "Hide sidebar").tap();
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(303, 143, -211, 4);
  await release();
  await expect(details).toBeVisible();
  await button(app, "Close drawer").tap({ position: { x: 10, y: 170 } });
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(152, 155, 2, 112);
  await expect(cue).toHaveAttribute("data-armed", "");
  await expect(field(app)).toHaveCount(0);
  await finger("touchMove", 156, 188);
  await expect(cue).not.toHaveAttribute("data-armed");
  await release();
  await expect(field(app)).toHaveCount(0);
  await move(152, 155, 2, 114);
  await expect(cue).toHaveAttribute("data-armed", "");
  await release();
  await expect(field(app)).toBeFocused();
  await button(app, "Dismiss").tap();
  await expect(app.locator("dialog")).toHaveCount(0);
  await move(88, 166, 218, 0);
  await stop();
  await expect(app.locator("div[role=dialog]")).toHaveCount(0);
  await move(182, 460, 2, -210);
  await release();
  await expect.poll(() => page.evaluate((n) => n.scrollTop)).toBeGreaterThan(20);
  await move(147, 177, -2, 99);
  await release();
  await expect(field(app)).toHaveCount(0);
  await expect(editor(app)).not.toBeFocused();
  await detach();
});
