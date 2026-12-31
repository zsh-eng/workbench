import { expect, type Page } from "@playwright/test";
import { test, editor, focus, field } from "./steps";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
type State = {
  op: string;
  mode: string;
  session: string;
  query: string;
  waiting: boolean;
  revision: number;
  rows: {
    key: string;
    navigate: boolean;
    name: string;
    folder: string;
    extra: string;
    matches: { from: number; to: number }[];
  }[];
};
type Mock = Window & { messages: State[] };
async function install(page: Page, success = true) {
  await page.addInitScript((ok) => {
    const messages: unknown[] = [];
    Object.assign(window, {
      messages,
      damaiNative: { platform: "ios", setBindings: async () => {}, haptic: async () => {} },
    });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: {
        messageHandlers: {
          damaiPalette: {
            postMessage: async (data: unknown) => {
              messages.push(data);
              return ok;
            },
          },
        },
      },
    });
  }, success);
  await page.goto("/");
  await expect(editor(page)).toBeVisible();
}
const current = (page: Page) => page.evaluate(() => (window as unknown as Mock).messages.at(-1));
const command = (page: Page, id: string) =>
  page.evaluate((id) => {
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id } }));
  }, id);
const action = (page: Page, detail: Record<string, unknown>) =>
  page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent("damai:palette", { detail }));
  }, detail);

test("iOS Quick open, text search and commands share a session without opening a second sheet", async ({
  page,
}) => {
  await install(page);
  await command(page, "view.quickOpen");
  await expect
    .poll(() => current(page))
    .toMatchObject({ mode: "open", query: "", op: "show", waiting: false });
  const { session } = (await current(page))!;
  await expect(page.locator("dialog")).toHaveCount(0);
  await action(page, { session, op: "query", mode: "open", query: "record" });
  await action(page, { session, op: "query", mode: "search", query: "tidal pool" });
  await expect
    .poll(() => current(page))
    .toMatchObject({ mode: "search", query: "tidal pool", waiting: false, session });
  const results = (await current(page))!;
  const hit = results.rows.find((row) => row.name === "Field recordings")!;
  expect(hit.navigate).toBe(true);
  expect(hit.folder).toBe("Coast");
  expect(hit.extra).toMatch(/Tidal pool/i);
  const { from, to } = hit.matches[0]!;
  expect(hit.extra.slice(from, to)).toMatch(/tidal/i);
  await action(page, { session, op: "query", mode: "commands", query: "outline" });
  await expect
    .poll(() => current(page))
    .toMatchObject({ mode: "commands", query: "outline", waiting: false, session });
  await action(page, { session, op: "query", mode: "open", query: "field rec" });
  await expect
    .poll(() => current(page))
    .toMatchObject({ mode: "open", query: "field rec", waiting: false, session });
  const result = (await current(page))!;
  const index = result.rows.findIndex((row) => row.name === "Field recordings");
  await action(page, {
    session,
    op: "pick",
    index,
    key: result.rows[index]!.key,
    mode: result.mode,
    query: result.query,
    revision: result.revision,
  });
  expect(result.rows[index]!.navigate).toBe(true);
  await expect(focus(page)).toHaveAttribute("aria-label", /Field recordings.md/);
  await expect.poll(() => current(page)).toMatchObject({ op: "close", session });
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("native Open tabs can start rendering the selected note during dismissal", async ({
  page,
}) => {
  await install(page);
  const first = await focus(page).getAttribute("aria-label");
  await command(page, "view.quickOpen");
  await expect.poll(() => current(page)).toMatchObject({ mode: "open", waiting: false });
  const files = (await current(page))!;
  const index = files.rows.findIndex((r) => r.name === "Field recordings");
  expect(index).toBeGreaterThanOrEqual(0);
  await action(page, { ...files, op: "pick", index, key: files.rows[index]!.key });
  await expect(focus(page)).toHaveAttribute("aria-label", /Field recordings.md/);
  await command(page, "view.tabs");
  await expect.poll(() => current(page)).toMatchObject({ mode: "tabs", waiting: false });
  const tabs = (await current(page))!;
  const previous = tabs.rows.findIndex((r) => first?.endsWith(r.name + ".md"));
  expect(previous).toBeGreaterThanOrEqual(0);
  expect(tabs.rows.every((row) => row.navigate)).toBe(true);
  const pick = { ...tabs, op: "pick", index: previous, key: tabs.rows[previous]!.key };
  await action(page, pick);
  await expect(focus(page)).toHaveAttribute("aria-label", first!);
  await expect.poll(() => current(page)).toMatchObject({ op: "close", session: tabs.session });
  await action(page, { ...pick, index: 0, key: tabs.rows[0]!.key });
  await expect(focus(page)).toHaveAttribute("aria-label", first!);
});

for (const [title, id, mode] of [
  ["Open Trash", "vault.trash", "trash"],
  ["Commands", "view.commands", "commands"],
] as const) {
  test(`choosing ${title} opens a fresh palette without the command filter`, async ({ page }) => {
    await install(page);
    await command(page, "view.commands");
    await expect.poll(() => current(page)).toMatchObject({ op: "show", mode: "commands" });
    const { session } = (await current(page))!;
    await action(page, { op: "query", session, mode: "commands", query: title });
    await expect
      .poll(() => current(page))
      .toMatchObject({ op: "show", query: title, waiting: false });
    const result = (await current(page))!;
    const index = result.rows.findIndex((row) => row.key === id);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(result.rows[index]!.navigate).toBe(false);
    await action(page, {
      op: "pick",
      session,
      index,
      key: id,
      mode: "commands",
      query: title,
      revision: result.revision,
    });
    await expect
      .poll(() => current(page))
      .toMatchObject({ op: "show", mode, query: "", waiting: false });
    const next = (await current(page))!;
    expect(next.session).not.toBe(session);
    await action(page, { op: "dismiss", session });
    expect((await current(page))!.session).toBe(next.session);
  });
}

test("late replies cannot choose from a previous query or dismiss a new session", async ({
  page,
}) => {
  await install(page);
  await command(page, "view.quickOpen");
  await expect.poll(() => current(page)).toMatchObject({ op: "show" });
  const initial = (await current(page))!;
  await action(page, {
    session: initial.session,
    op: "query",
    mode: "open",
    query: "Field recordings",
  });
  await expect
    .poll(() => current(page))
    .toMatchObject({ query: "Field recordings", waiting: false });
  const updated = (await current(page))!;
  await action(page, {
    session: initial.session,
    op: "pick",
    index: 0,
    key: updated.rows[0]!.key,
    mode: updated.mode,
    query: updated.query,
    revision: initial.revision,
  });
  await expect.poll(() => current(page)).toMatchObject({ op: "close", session: initial.session });
  await expect(focus(page)).toHaveAttribute("aria-label", /The shape of silence.md/);
  await command(page, "view.search");
  await expect.poll(() => current(page)).toMatchObject({ op: "show", mode: "search" });
  const second = (await current(page))!;
  expect(second.session).not.toBe(initial.session);
  await action(page, { session: initial.session, op: "dismiss" });
  await action(page, { session: second.session, op: "query", mode: "search", query: "coast" });
  await expect
    .poll(() => current(page))
    .toMatchObject({ op: "show", session: second.session, query: "coast", waiting: false });
  await action(page, { session: second.session, op: "dismiss" });
  await expect.poll(() => current(page)).toMatchObject({ op: "close", session: second.session });
});

test("a rejected native presentation keeps search accessible", async ({ page }) => {
  await install(page, false);
  await command(page, "view.quickOpen");
  await expect(field(page)).toBeFocused();
  await field(page).fill("Field recordings");
  await page.getByRole("option").filter({ hasText: "Field recordings" }).first().tap();
  await expect(focus(page)).toHaveAttribute("aria-label", /Field recordings.md/);
});

test("a native heading pick closes the session even if the shared draft changed", async ({
  page,
}) => {
  await install(page);
  await command(page, "view.outline");
  await expect.poll(() => current(page)).toMatchObject({ mode: "headings", waiting: false });
  const sheet = (await current(page))!;
  const row = sheet.rows[0]!;
  expect(row.navigate).toBe(true);
  // Model a concurrent change between presenting the sheet and receiving
  // its final pick. UIKit dismisses as soon as a file is chosen.
  const held = await page.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let save: (() => void) | undefined;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.base && message.text) save = () => post.call(this, message);
      else Reflect.apply(post, this, [message, ...args]);
    };
    return {
      waiting: () => !!save,
      resume: () => {
        Worker.prototype.postMessage = post;
        save!();
      },
    };
  });
  await editor(page).getByRole("checkbox", { name: "Complete task" }).first().tap();
  await expect.poll(() => held.evaluate((job) => job.waiting())).toBe(true);
  await action(page, {
    session: sheet.session,
    op: "pick",
    index: 0,
    key: row.key,
    mode: sheet.mode,
    query: sheet.query,
    revision: sheet.revision,
  });
  await expect.poll(() => current(page)).toMatchObject({ op: "close", session: sheet.session });
  await expect(page.getByText("This heading changed.", { exact: true })).toBeVisible();
  await held.evaluate((job) => job.resume());
  await command(page, "view.quickOpen");
  await expect.poll(() => current(page)).toMatchObject({ mode: "open", waiting: false });
  expect((await current(page))!.session).not.toBe(sheet.session);
});
