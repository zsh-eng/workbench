import { expect, test } from "@playwright/test";
import {
  copyMarkdown,
  edits,
  original,
  pasteMarkdown,
  repeatSource,
  replaceShortcuts,
  visualRepeats,
} from "../../../packages/markdown-editor/test/edits";

test("Vim edits survive live and source mode, preview and reopening a note, seed 8053", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  const copy = async () => {
    await page.keyboard.type("ggVG");
    const text = await editor.evaluate(copyMarkdown);
    await page.keyboard.press("Escape");
    return text;
  };
  await page.goto("/");
  await button("New note").click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText(original);
  await expect(editor.getByLabel("Complete task")).toBeVisible();
  await button("Vim mode").click();
  await expect(page.locator(".mode")).toHaveText("normal");
  let index = 0;
  let expected = original;
  for (const { keys, source } of edits(8053)) {
    for (const [method, text] of keys) {
      if (method === "paste") await editor.evaluate(pasteMarkdown, text);
      else await page.keyboard[method](text);
    }
    expected = source;
    index++;
    expect(await copy(), "step " + index + " " + keys[0][1]).toBe(source);
    if (index === 15 || index === 30) {
      await expect(page.locator(".mode")).toHaveText("normal");
      await button("Editor options").click();
      await button("Source mode").click();
      await expect(editor).toBeFocused();
      if (index === 15)
        expect(await editor.locator(".cm-line").allTextContents()).toEqual(source.split("\n"));
      else await expect(editor.getByRole("heading", { level: 1 }).first()).toBeVisible();
    }
  }
  await page.keyboard.press("ControlOrMeta+e");
  await expect(page.locator(".writing-preview h1").first()).toHaveText("Field notes");
  await button("Return to writing").click();
  await expect(editor).toBeFocused();
  await button("Save note").click();
  await expect(page.locator(".note-page h1").first()).toHaveText("Field notes");
  await page.reload();
  await button("Write in this note").click();
  await expect(editor).toBeFocused();
  await expect(page.locator(".mode")).toHaveText("normal");
  expect(await copy()).toBe(expected);
  expect(errors).toEqual([]);
});

test("dot repeats visual edits by grapheme and undoes each edit separately", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New note" }).click();
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText(repeatSource);
  await page.getByRole("button", { name: "Vim mode" }).click();
  for (const { row, keys, text } of visualRepeats()) {
    for (const key of keys) await page.keyboard.press(key);
    expect(await editor.locator(".cm-line").nth(row).textContent(), keys.join("")).toBe(text);
  }
  // A recorded rX replaces one glyph. Dot still repeats the two-glyph rZ.
  const first = editor.locator(".cm-line").first();
  await page.keyboard.type("gg0qarXqlvlrZll@a");
  await expect(first).toHaveText("XZZXdefghi");
  await page.keyboard.type("l.");
  await expect(first).toHaveText("XZZXZZfghi");
});

test("Replace mode passes Undo and Paste through and keeps AltGr and Vim keys", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New note" }).click();
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("🌊abc");
  await page.getByRole("button", { name: "Vim mode" }).click();
  await page.keyboard.type("gg0RA");
  await expect(editor).toHaveText("Aabc");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toHaveText("🌊abc");
  await page.keyboard.type("B");
  expect(await editor.evaluate(replaceShortcuts)).toBe(true);
  await expect(editor).toHaveText("B€bc");
  await editor.evaluate(pasteMarkdown, "Ω");
  await expect(editor).toHaveText("B€Ωbc");
  await page.keyboard.press("Control+[");
  await expect(page.locator(".mode")).toHaveText("normal");
});

test("a paused Vim change undoes in one step and leaves the previous edit alone", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New note" }).click();
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("🌊abc");
  await page.getByRole("button", { name: "Vim mode" }).click();
  await page.keyboard.type("gg0xcl");
  await expect(editor).toHaveText("bc");
  // Cross CodeMirror's 500 ms history gap before entering the replacement.
  await page.waitForTimeout(700);
  if (browserName === "chromium") {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.imeSetComposition", {
      text: "あ",
      selectionStart: 1,
      selectionEnd: 1,
    });
    await session.send("Input.insertText", { text: "雨" });
    await session.detach();
  } else await page.keyboard.insertText("雨");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveText("雨bc");
  await page.keyboard.type("u");
  expect(await editor.textContent()).toBe("abc");
  await page.keyboard.type("u");
  await expect(editor).toHaveText("🌊abc");
  await page.keyboard.press("Control+r");
  await page.keyboard.press("Control+r");
  await expect(editor).toHaveText("雨bc");

  // Moving away and back starts a separate edit, even at the same column.
  await page.keyboard.type("gg0cl");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("Q");
  await page.keyboard.press("Escape");
  await page.keyboard.type("u");
  await expect(editor).toHaveText("bc");
  await page.keyboard.type("u");
  await expect(editor).toHaveText("雨bc");
});
