import { expect } from "@playwright/test";
import {
  copyMarkdown,
  edits,
  original,
  pasteMarkdown,
  repeatSource,
  replaceShortcuts,
  visualRepeats,
} from "../../../packages/markdown-editor/test/edits";
import { addNote, editor, focus, key, panes, run, test } from "./steps";

test("Vim edits round-trip through live split panes and the vault, seed 7301", async ({ app }) => {
  await addNote(app, "Jetty", original);
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await run(app, "Turn Vim on");
  const views = app.locator(".cm-content");
  const copy = async () => {
    await app.keyboard.type("ggVG");
    const text = await editor(app).evaluate(copyMarkdown);
    await key(app, "Escape");
    return text;
  };
  let index = 0;
  let expected = original;
  for (const { keys, source } of edits(7301)) {
    for (const [method, text] of keys) {
      if (method === "paste") await editor(app).evaluate(pasteMarkdown, text);
      else await app.keyboard[method](text);
    }
    expected = source;
    index++;
    expect(await copy(), "step " + index + " " + keys[0][1]).toBe(source);
    if (index % 10 === 0) {
      await expect(focus(app).locator("[data-mode]")).toHaveText("normal");
      await key(app, "Mod+e");
      for (const pane of await views.all())
        expect(await pane.locator(".cm-line").allTextContents()).toEqual(source.split("\n"));
      await key(app, "Mod+e");
      await app.locator("[data-pane]:not([data-focused]) .cm-content").focus();
      await expect(editor(app)).toBeFocused();
    }
  }
  await key(app, "Mod+s");
  await app.reload();
  await expect(views).toHaveCount(2);
  for (const pane of await views.all()) {
    await pane.focus();
    await expect(editor(app)).toBeFocused();
    // Reload may paint the previous checkpoint while the draft is replayed.
    await expect.poll(copy).toBe(expected);
  }
});

test("dot repeats visual edits by grapheme and undoes each edit separately", async ({ app }) => {
  await addNote(app, "Repeat", repeatSource);
  await run(app, "Turn Vim on");
  for (const { row, keys, text } of visualRepeats()) {
    for (const key of keys) await app.keyboard.press(key);
    expect(await editor(app).locator(".cm-line").nth(row).textContent(), keys.join("")).toBe(text);
  }
  // A recorded rX replaces one glyph. Dot still repeats the two-glyph rZ.
  const first = editor(app).locator(".cm-line").first();
  await app.keyboard.type("gg0qarXqlvlrZll@a");
  await expect(first).toHaveText("XZZXdefghi");
  await app.keyboard.type("l.");
  await expect(first).toHaveText("XZZXZZfghi");
});

test("Replace mode passes Undo and Paste through and keeps AltGr and Vim keys", async ({ app }) => {
  await addNote(app, "Replace", "🌊abc");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0RA");
  await expect(editor(app)).toHaveText("Aabc");
  await key(app, "Mod+z");
  await expect(editor(app)).toHaveText("🌊abc");
  await app.keyboard.type("B");
  expect(await editor(app).evaluate(replaceShortcuts)).toBe(true);
  await expect(editor(app)).toHaveText("B€bc");
  await editor(app).evaluate(pasteMarkdown, "Ω");
  await expect(editor(app)).toHaveText("B€Ωbc");
  await key(app, "Control+[");
  await expect(focus(app).locator("[data-mode]")).toHaveText("normal");
});

test("a paused Vim change undoes in one step and leaves the previous edit alone", async ({
  app,
}) => {
  await addNote(app, "Change", "🌊abc");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0xcl");
  await expect(editor(app)).toHaveText("bc");
  // Cross CodeMirror's 500 ms history gap before entering the replacement.
  await app.waitForTimeout(700);
  await app.keyboard.type("Zoo");
  await key(app, "Escape");
  await expect(editor(app)).toHaveText("Zoobc");
  await app.keyboard.type("u");
  expect(await editor(app).textContent()).toBe("abc");
  await app.keyboard.type("u");
  await expect(editor(app)).toHaveText("🌊abc");
  await key(app, "Control+r");
  await key(app, "Control+r");
  await expect(editor(app)).toHaveText("Zoobc");

  // Native Undo during a change cancels the pending replacement.
  await app.keyboard.type("gg0cl");
  await key(app, "Mod+z");
  await expect(editor(app)).toHaveText("Zoobc");
  await app.keyboard.type("Q");
  await expect(editor(app)).toHaveText("Qoobc");
  await key(app, "Escape");
  await app.keyboard.type("u");
  await expect(editor(app)).toHaveText("Zoobc");
});
