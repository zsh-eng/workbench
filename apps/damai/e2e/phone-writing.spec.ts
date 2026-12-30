import { expect, type Page } from "@playwright/test";
import { test, editor, focus, key } from "./steps";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });

type Launch = {
  text: string;
  title: string;
  start: number;
  end: number;
  caretY?: number;
  images?: { from: number; to: number; width: number; height: number; png: string }[];
  session: string;
};
type Phone = Window & {
  runs: Launch[];
  legacy: number;
  damaiWrite: (message: object) => Promise<string>;
  damaiFinishWriting: (session: string) => void;
};

async function setup(page: Page) {
  await page.addInitScript(() => {
    const host = window as unknown as Phone;
    Object.assign(host, {
      runs: [],
      legacy: 0,
      damaiNative: { platform: "ios", setBindings: async () => {}, haptic: async () => {} },
    });
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: {
        messageHandlers: {
          damaiChrome: { postMessage: async () => true },
          damaiWriting: {
            postMessage: async () => {
              host.legacy++;
              return false;
            },
          },
          damaiWriteAtPoint: {
            postMessage: async (request: Launch) => {
              host.runs.push(request);
              return true;
            },
          },
        },
      },
    });
  });
  await page.goto("/");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await expect(editor(page)).toContainText("refrigerator");
  await page.evaluate(() => document.fonts.ready);
}
const count = (page: Page) => page.evaluate(() => (window as unknown as Phone).runs.length);
async function launch(page: Page, number = 1) {
  await expect.poll(() => count(page)).toBe(number);
  expect(await page.evaluate(() => (window as unknown as Phone).legacy)).toBe(0);
  return page.evaluate(() => (window as unknown as Phone).runs.at(-1)!);
}
const command = (page: Page, id: string) =>
  page.evaluate((id) => {
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id } }));
  }, id);
async function finish(page: Page, state: Launch, inserted = "") {
  const { start, end, text, session } = state;
  const final = text.slice(0, start) + inserted + text.slice(end);
  const saved = await page.evaluate(
    async (packet) => {
      const host = window as unknown as Phone;
      const reply = await host.damaiWrite(packet);
      if (reply === "saved") host.damaiFinishWriting(packet.session);
      return reply;
    },
    {
      session,
      final,
      sequence: 1,
      length: final.length,
      edits:
        inserted || end > start ? [{ from: start, removed: text.slice(start, end), inserted }] : [],
      start: start + inserted.length,
      end: start + inserted.length,
      caretY: state.caretY,
    },
  );
  expect(saved).toBe("saved");
}

// A real rendered glyph determines the tap, never a synthetic source offset.
async function letter(page: Page, needle: string) {
  return editor(page).evaluate((el, word) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const start = node.textContent!.indexOf(word);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      // At a soft wrap WebKit may return a zero-width box on the previous
      // line as well. Tap a painted glyph, not the union between the lines.
      const rect = Array.from(range.getClientRects()).find((r) => r.width > 0)!;
      return { x: rect.left + 1, y: (rect.top + rect.bottom) / 2 };
    }
    throw Error("Missing rendered text");
  }, needle);
}

test("tap enters native writing on the intended source character and Done checkpoints the note", async ({
  page,
}) => {
  await setup(page);
  const { x, y } = await letter(page, "refrigerator");
  await page.touchscreen.tap(x, y);
  const first = await launch(page);
  expect(first.start).toBe(first.text.indexOf("refrigerator"));
  expect(first.end).toBe(first.start);
  expect(Math.abs(first.caretY! - y)).toBeLessThan(6);
  await page.touchscreen.tap(x, y);
  expect(await count(page)).toBe(1);
  await finish(page, first, "quiet ");
  await expect(editor(page)).toContainText("quiet refrigerator");
  await page.reload();
  await expect(editor(page)).toContainText("quiet refrigerator");
});

test("only decoded local block images accompany the original source into native writing", async ({
  page,
}) => {
  await setup(page);
  const image = editor(page).locator(".dm-block.dm-embed-preview img").first();
  await image.evaluate((node: HTMLImageElement) => node.decode());
  const bounds = await image.boundingBox();
  const tap = await letter(page, "refrigerator");
  await page.touchscreen.tap(tap.x, tap.y);
  const first = await launch(page);
  expect(first.images).toHaveLength(1);
  const preview = first.images![0];
  expect(first.text.slice(preview.from, preview.to)).toBe("![[Soundings.svg]]");
  expect(preview.width).toBeCloseTo(bounds!.width);
  expect(preview.height).toBeCloseTo(bounds!.height);
  expect(preview.png.startsWith("iVBORw0KGgo")).toBe(true);
  expect(preview.png.length).toBeLessThan(900000);
  await finish(page, first);
  // A DOM clone has the very same blob URL, but no live local renderer.
  await image.evaluate(async (node: HTMLImageElement) => {
    const clone = node.cloneNode() as HTMLImageElement;
    node.replaceWith(clone);
    await clone.decode();
  });
  await page.touchscreen.tap(tap.x, tap.y);
  const second = await launch(page, 2);
  expect(second.images).toBeUndefined();
  expect(second.text).toBe(first.text);
  await finish(page, second);
});

test("new notes start in UIKit and a formatted tap maps past hidden Markdown and UTF-16", async ({
  page,
}) => {
  await setup(page);
  await key(page, "Mod+n");
  await page.locator("dialog input").first().fill("Jetty");
  await key(page, "Enter");
  const first = await launch(page);
  expect(first).toMatchObject({ text: "", title: "Jetty", start: 0, end: 0 });
  const markdown = "# 🌊 Jetty\n\nA **quiet waterfront** and 🌊 today.";
  await finish(page, first, markdown);
  await expect(editor(page).locator(".dm-strong")).toContainText("waterfront");
  const point = await letter(page, "waterfront");
  await page.touchscreen.tap(point.x, point.y);
  const second = await launch(page, 2);
  expect(second.start).toBe(markdown.indexOf("waterfront"));
  await finish(page, second, "blue ");
  await expect(editor(page)).toContainText("quiet blue waterfront");
});

test("links, media, checkboxes, drag and read-only remain with the rich reader", async ({
  page,
}) => {
  await setup(page);
  const line = editor(page).locator(".cm-line").filter({ hasText: "refrigerator" });
  await line.evaluate((el) => {
    const data = {
      isPrimary: true,
      pointerId: 2,
      pointerType: "touch",
      bubbles: true,
      clientX: 70,
      clientY: 148,
    };
    el.dispatchEvent(new PointerEvent("pointerdown", data));
    el.dispatchEvent(new PointerEvent("pointermove", { ...data, clientX: 14 }));
    el.dispatchEvent(new MouseEvent("click", { ...data, detail: 1 }));
  });
  await editor(page).getByAltText("Soundings.svg").tap();
  await expect(page.getByRole("dialog", { name: "Media/Soundings.svg" })).toBeVisible();
  await key(page, "Escape");
  await editor(page).getByRole("checkbox", { name: "Complete task" }).first().tap();
  await expect(editor(page).getByRole("checkbox", { name: "Reopen task" })).toHaveCount(2);
  await editor(page).getByRole("link", { name: "Field recordings" }).tap();
  await expect(focus(page)).toHaveAttribute("aria-label", /Field recordings.md/);
  await expect(editor(page).locator("table")).toContainText("Tidal pool");
  await command(page, "editor.read");
  await editor(page).locator(".cm-line").filter({ hasText: "hydrophone picks" }).tap();
  expect(await count(page)).toBe(0);
  await command(page, "editor.read");
  await editor(page).getByRole("cell", { name: "Tidal pool" }).tap();
  const opened = await launch(page);
  expect(opened.text.slice(opened.start)).toMatch(/^\s*Tidal pool/);
});

test("selection can be copied or opened intentionally with the menu and keyboard", async ({
  page,
}) => {
  await setup(page);
  const line = editor(page).locator(".cm-line").filter({ hasText: "refrigerator" });
  await line.evaluate((node) => {
    const text = node.firstChild!;
    const i = text.textContent!.indexOf("refrigerator");
    const range = document.createRange();
    range.setStart(text, i);
    range.setEnd(text, i + "refrigerator".length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  expect(await count(page)).toBe(0);
  await command(page, "editor.native");
  const selected = await launch(page);
  expect(selected.text.slice(selected.start, selected.end)).toBe("refrigerator");
  await finish(page, selected, "fan");
  await expect(editor(page)).toContainText("island was the fan.");
  await editor(page).focus();
  await key(page, "Enter");
  const second = await launch(page, 2);
  await finish(page, second);
  await key(page, "Mod+Alt+e");
  await launch(page, 3);
});

test("assistive activation, Find and canceled touches respect the active note", async ({
  page,
}) => {
  await setup(page);
  const line = editor(page).locator(".cm-line").filter({ hasText: "refrigerator" });
  await line.evaluate((node) => {
    const opts = {
      isPrimary: true,
      pointerType: "touch",
      pointerId: 4,
      bubbles: true,
      clientX: 120,
      clientY: 163,
    };
    node.dispatchEvent(new PointerEvent("pointerdown", opts));
    node.dispatchEvent(new PointerEvent("pointercancel", opts));
    node.dispatchEvent(new MouseEvent("click", { ...opts, detail: 1 }));
  });
  await command(page, "editor.find");
  const find = page.getByRole("textbox", { name: "Find in note" });
  await find.fill("fan");
  await line.tap();
  expect(await count(page)).toBe(0);
  await page.getByRole("button", { name: "Close find" }).tap();
  await editor(page).evaluate((el) => (el as HTMLElement).click());
  const started = await launch(page);
  expect(started.text).toContain("refrigerator");
  // A viewport hint has meaning only on the terminal packet.
  const ack = await page.evaluate(
    (s) =>
      (window as unknown as Phone).damaiWrite({
        session: s.session,
        sequence: 1,
        edits: [],
        length: s.text.length,
        start: s.start,
        end: s.end,
        caretY: 30,
      }),
    started,
  );
  expect(ack).toBe("stale");
});
