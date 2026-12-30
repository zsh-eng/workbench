import { expect, type Page } from "@playwright/test";
import { test, editor, focus, button } from "./steps";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
type State = {
  op: string;
  session: string;
  version: string;
  open: boolean;
  file: string;
  selected: number;
  rows?: { name: string; depth: number; expanded?: boolean }[];
};
type Mock = Window & { files: State[]; bars: { visible: boolean }[] };
async function setup(p: Page, success = true) {
  await p.addInitScript((ok) => {
    const files: unknown[] = [],
      bars: unknown[] = [];
    Object.assign(window, {
      files,
      bars,
      damaiNative: { platform: "ios", haptic: async () => {}, setBindings: async () => {} },
    });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: {
        messageHandlers: {
          damaiSidebar: {
            postMessage: async (data: unknown) => {
              files.push(data);
              return ok;
            },
          },
          ...(ok
            ? {
                damaiChrome: {
                  postMessage: async (data: unknown) => {
                    bars.push(data);
                    return true;
                  },
                },
              }
            : {}),
        },
      },
    });
  }, success);
  await p.goto("/");
  await expect(editor(p)).toBeVisible();
  await expect.poll(() => current(p)).toBeDefined();
}
const current = (page: Page) => page.evaluate(() => (window as unknown as Mock).files.at(-1)!);
const labels = (page: Page) =>
  page.evaluate(() => (window as unknown as Mock).files.filter((f) => f.rows).at(-1)!);
async function action(p: Page, state: State, op: string, index?: number) {
  const { session, version, file } = state;
  await p.evaluate(
    (detail) => {
      window.dispatchEvent(new CustomEvent("damai:sidebar", { detail }));
    },
    { op, version, session, file, index },
  );
}
function row(state: State, name: string) {
  const i = state.rows!.findIndex((r) => r.name === name);
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
}

test("the native tree reuses labels and ignores stale file indices while keeping the note's toolbar mounted", async ({
  page,
}) => {
  await setup(page);
  const tree = await labels(page);
  expect(tree.rows![tree.selected].name).toBe("The shape of silence");
  expect(
    tree.rows!.every((r) => Object.keys(r).every((k) => ["name", "depth", "expanded"].includes(k))),
  ).toBe(true);
  expect(tree.rows!.every((r) => !r.name.includes("/"))).toBe(true);
  const before = await editor(page).boundingBox();
  await action(page, tree, "open");
  await expect.poll(() => current(page)).toMatchObject({ open: true });
  expect((await current(page)).rows).toBeUndefined();
  await expect(page.locator('[role="tree"]')).toHaveCount(0);
  expect(await editor(page).boundingBox()).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as Mock).bars.at(-1)?.visible)).toBe(true);
  await action(page, tree, "select", row(tree, "Coast"));
  await expect.poll(async () => (await labels(page)).version).not.toBe(tree.version);
  const folded = await labels(page);
  expect(folded.rows![row(folded, "Coast")].expanded).toBe(false);
  await action(page, tree, "select", row(tree, "Field recordings"));
  await action(page, { ...folded, session: "old" }, "close");
  expect((await current(page)).open).toBe(true);
  await action(page, folded, "select", row(folded, "Coast"));
  await expect.poll(async () => (await labels(page)).version).not.toBe(folded.version);
  const fresh = await labels(page);
  await action(page, fresh, "select", row(fresh, "Weather log"));
  await expect(focus(page)).toHaveAttribute("aria-label", /Weather log.md$/);
  await expect
    .poll(() => current(page))
    .toMatchObject({ open: false, selected: row(fresh, "Weather log") });
  await action(page, tree, "open");
  expect((await current(page)).open).toBe(false);
  await action(page, await current(page), "open");
  await expect.poll(() => current(page)).toMatchObject({ open: true });
  await action(page, await current(page), "close");
  await expect.poll(() => current(page)).toMatchObject({ open: false });
});

test("a refused native list restores the local file drawer", async ({ page }) => {
  await setup(page, false);
  await button(page, "Show files").tap();
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("treeitem", { name: "Weather log" }).tap();
  await expect(focus(page)).toHaveAttribute("aria-label", /Weather log.md$/);
});

test("native file actions keep names bound to one vault and retire on desktop", async ({
  page,
}) => {
  await setup(page);
  const tree = await labels(page);
  await action(page, tree, "open");
  await expect.poll(() => current(page)).toMatchObject({ open: true });
  await action(page, tree, "actions", row(tree, "Weather log"));
  await expect(page.getByRole("menuitem", { name: "Rename or move", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect.poll(() => current(page)).toMatchObject({ op: "detach", session: tree.session });
  await page.setViewportSize({ width: 393, height: 852 });
  await expect.poll(async () => (await current(page)).session).not.toBe(tree.session);
  await action(page, tree, "open");
  expect((await current(page)).open).toBe(false);
});

test("only UIKit moves the note when both the native pan and file list are available", async ({
  page,
}) => {
  await setup(page);
  const state = await current(page);
  const events = await editor(page).evaluate(async (target) => {
    const trace: unknown[] = [];
    const moves: boolean[] = [];
    const host = window as Window & { webkit?: { messageHandlers: Record<string, unknown> } };
    host.webkit!.messageHandlers.damaiPan = {
      postMessage: async (data: unknown) => {
        trace.push(data);
        return true;
      },
    };
    for (const [type, x] of [
      ["touchstart", 100],
      ["touchmove", 128],
      ["touchmove", 252],
      ["touchend", 252],
    ] as const) {
      const touches =
        type === "touchend" ? [] : [{ clientX: x, clientY: 238, screenX: x, screenY: 238 }];
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches,
        targetTouches: touches,
        changedTouches: touches,
      });
      target.dispatchEvent(event);
      if (type === "touchmove") moves.push(event.defaultPrevented);
      await Promise.resolve();
    }
    return { trace, moves };
  });
  expect(events.moves).toEqual([false, false]);
  expect(events.trace).toHaveLength(1);
  expect(events.trace[0]).toMatchObject({ file: state.file, x: 100, y: 238 });
  expect((await current(page)).open).toBe(false);
  const grant = async (file: string) =>
    page.evaluate(
      (detail) =>
        !window.dispatchEvent(new CustomEvent("damai:sidebar", { detail, cancelable: true })),
      { op: "open", session: state.session, file },
    );
  expect(await grant("obsolete")).toBe(false);
  expect(await grant(state.file)).toBe(true);
  await expect.poll(() => current(page)).toMatchObject({ open: true });
  await expect(page.locator('[aria-label="Files"]')).toHaveCount(0);
});
