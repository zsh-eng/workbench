import { expect, type Page } from "@playwright/test";
import { test, editor, focus, addNote, open, key } from "./steps";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
type Launch = {
  text: string;
  session: string;
  title: string;
  size: number;
  start: number;
  end: number;
};
type Phone = Window & {
  writing: Launch[];
  commands: { id: string }[];
  damaiWrite?: (message: object) => Promise<string>;
  damaiFinishWriting?: (session: string) => void;
};
async function prepare(page: Page) {
  await page.addInitScript(() => {
    const phone = window as unknown as Phone;
    Object.assign(window, {
      commands: [],
      writing: [],
      damaiNative: { platform: "ios", setBindings: async () => {}, haptic: async () => {} },
    });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: {
        messageHandlers: {
          damaiChrome: {
            postMessage: async (s: { actions: { id: string }[][] }) => {
              phone.commands = s.actions.flat();
              return true;
            },
          },
          damaiWriting: {
            postMessage: async (s: Launch) => {
              phone.writing.push(s);
              return true;
            },
          },
        },
      },
    });
  });
  await page.goto("/");
  await expect(editor(page)).toBeVisible();
  await addNote(page, "Jetty", "A🌊B");
}
const launch = async (page: Page) => {
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as Phone).commands.some((item) => item.id === "editor.native"),
      ),
    )
    .toBe(true);
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "editor.native" } })),
  );
  await expect.poll(() => page.evaluate(() => (window as unknown as Phone).writing.length)).toBe(1);
  return page.evaluate(() => (window as unknown as Phone).writing[0]);
};
const send = (
  page: Page,
  session: string,
  sequence: number,
  text: string,
  edits: { from: number; removed: string; inserted: string }[] = [],
  done = false,
) =>
  page.evaluate(async (packet) => (window as unknown as Phone).damaiWrite?.(packet), {
    session,
    sequence,
    length: text.length,
    edits,
    start: text.length,
    end: text.length,
    ...(done ? { final: text } : {}),
  });
const finish = (page: Page, session: string) =>
  page.evaluate((session) => (window as unknown as Phone).damaiFinishWriting?.(session), session);

test("iPhone input acknowledges a journaled batch once and keeps composing text on reload", async ({
  page,
}) => {
  await prepare(page);
  const initial = await launch(page);
  expect(initial).toMatchObject({ text: "A🌊B", title: "Jetty", size: 15 });
  const { session } = initial;
  const first = [
    { from: 1, removed: "🌊", inserted: "海" },
    { from: 2, removed: "", inserted: "風" },
  ];
  expect(await send(page, "another", 1, "A海風B", first)).toBe("stale");
  expect(await send(page, session, 2, "A海風B", first)).toBe("retry");
  expect(await send(page, session, 1, "A海風B", first)).toBe("saved");
  // Drop the first acknowledgement and retry the identical batch.
  expect(await send(page, session, 1, "A海風B", first)).toBe("saved");
  await expect(editor(page)).toHaveText("A海風B");
  await page.reload();
  await expect(editor(page)).toHaveText("A海風B");
  expect(await send(page, session, 1, "A海風B", first)).toBeUndefined();
});
test("an unseen edit survives a simultaneous native deletion and finishing saves both", async ({
  page,
  context,
}) => {
  await prepare(page);
  const { session } = await launch(page);
  const other = await context.newPage();
  try {
    await other.goto("/");
    await expect(editor(other)).toBeVisible();
    await open(other, "Jetty");
    // Quick Open can select the pane before the peer's text has loaded.
    await expect(editor(other)).toHaveText("A🌊B");
    await editor(other).focus();
    await expect(editor(other)).toBeFocused();
    await key(other, "Mod+Home");
    await key(other, "ArrowRight");
    await other.keyboard.insertText("回");
    await key(other, "Mod+s");
    await expect(editor(page)).toHaveText("A回🌊B");
    expect(await send(page, session, 1, "B", [{ from: 0, removed: "A🌊", inserted: "" }])).toBe(
      "saved",
    );
    expect(await send(page, session, 2, "B", [], true)).toBe("saved");
    await finish(page, session);
    await expect(editor(page)).toHaveText("回B");
    await expect(editor(other)).toHaveText("回B");
    await page.reload();
    await expect(editor(page)).toHaveText("回B");
  } finally {
    await other.close();
  }
});
test("a stale native selection cannot overwrite another note", async ({ page }) => {
  await prepare(page);
  const { session } = await launch(page);
  expect(await send(page, session, 1, "A🌊?", [{ from: 3, removed: "Q", inserted: "?" }])).toBe(
    "stale",
  );
  expect(
    await send(page, session, 1, "A🌊?", [{ from: 3, removed: "B", inserted: "!" }], true),
  ).toBe("stale");
  await expect(editor(page)).toHaveText("A🌊B");
  await open(page, "Field recordings");
  await expect(focus(page)).toHaveAttribute("aria-label", /Field recordings.md$/);
  expect(await send(page, session, 1, "A🌊B!", [{ from: 4, removed: "", inserted: "!" }])).toBe(
    "stale",
  );
  await finish(page, session);
  await open(page, "Jetty");
  await expect(editor(page)).toHaveText("A🌊B");
});

test("a failed final checkpoint can be retried with just the original packet", async ({ page }) => {
  await prepare(page);
  const { session } = await launch(page);
  const edits = [{ from: 4, removed: "", inserted: "潮" }];
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const [stores, mode] = args;
      if (
        mode === "readwrite" &&
        Array.isArray(stores) &&
        stores.includes("entries") &&
        stores.includes("drafts")
      ) {
        IDBDatabase.prototype.transaction = transaction;
        throw new DOMException("Simulated checkpoint failure", "QuotaExceededError");
      }
      return transaction.apply(this, args);
    };
  });
  expect(await send(page, session, 1, "A🌊B潮", edits, true)).toBe("retry");
  await expect(editor(page)).toHaveText("A🌊B潮");
  // A retry can't downgrade the required checkpoint to a draft or change its contents.
  expect(await send(page, session, 1, "A🌊B潮", edits)).toBe("stale");
  expect(await send(page, session, 1, "A🌊B岸", [{ ...edits[0], inserted: "岸" }], true)).toBe(
    "stale",
  );
  expect(await send(page, session, 1, "A🌊B潮", edits, true)).toBe("saved");
  // A lost terminal reply can be recovered, but cannot open a new editing window.
  expect(await send(page, session, 1, "A🌊B潮", edits, true)).toBe("saved");
  expect(await send(page, session, 1, "A🌊B潮", [], true)).toBe("stale");
  expect(await send(page, session, 2, "A🌊B潮!", [{ from: 5, removed: "", inserted: "!" }])).toBe(
    "stale",
  );
  await finish(page, session);
  await page.reload();
  await expect(editor(page)).toHaveText("A🌊B潮");
});

test("a native session cannot write through a second tab of the same note", async ({ page }) => {
  await prepare(page);
  const { session } = await launch(page);
  const original = await editor(page).elementHandle();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "tab.duplicate" } })),
  );
  await expect.poll(() => original!.evaluate((el) => el.isConnected)).toBe(false);
  await expect(editor(page)).toHaveText("A🌊B");
  await editor(page).focus();
  await key(page, "Mod+a");
  await key(page, "ArrowLeft");
  expect(
    await send(page, session, 1, "A🌊B!", [{ from: 4, removed: "", inserted: "!" }], true),
  ).toBe("stale");
  await expect(editor(page)).toHaveText("A🌊B");
  await finish(page, session);
  await page.keyboard.insertText("岸");
  await expect(editor(page)).toHaveText("岸A🌊B");
});
