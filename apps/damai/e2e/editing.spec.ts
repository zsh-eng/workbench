import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { addNote, button, editor, focus, key, open, panes, run, test } from "./steps";

async function download(p: Page) {
  const pending = p.waitForEvent("download");
  await run(p, "Download file");
  const download = await pending;
  const text = await readFile(await download.path(), "utf8");
  await download.delete();
  return text;
}
test("live Markdown keeps its source and an interactive task only changes its checkbox", async ({
  app,
}) => {
  const text = [
    "# Observations",
    "",
    "An *unhurried* note.",
    "",
    "- One pass",
    "- [ ] Repeat tomorrow",
    "",
    "| day | tide |",
    "| --- | ---: |",
    "| Wed | 0.2 |",
    "",
    "A value of $x^2$.",
    "",
    "```mermaid",
    "graph TD",
    "  Rain --> Tide",
    "```",
    "",
    "Last line.",
  ].join("\n");
  await addNote(app, "Log", text);
  const note = editor(app);
  await expect(note.locator(".dm-em")).toHaveCSS("font-style", "italic");
  await expect(note.locator(".dm-bullet").first()).toHaveCSS("background-image", /radial-gradient/);
  await expect(note.locator("table")).toContainText("Wed");
  await expect(note.locator(".katex").first()).toBeVisible();
  await expect(note.getByLabel("Mermaid diagram").locator("svg")).toBeVisible();
  await note.getByLabel("Complete task").click();
  await expect(note.getByLabel("Reopen task")).toBeChecked();
  await key(app, "Mod+e");
  await expect(note).toContainText("*unhurried*");
  await expect(note).toContainText("[x] Repeat");
  expect(await download(app)).toBe(text.replace("[ ]", "[x]"));
});

test("switching to source immediately after typing cancels pending suggestions", async ({
  app,
}) => {
  await app.clock.install();
  await addNote(app, "Checklist", "- [ ] East");
  await app.keyboard.type(" wind");
  await key(app, "Mod+e");
  // Let the delayed wiki lookup run before leaving the source editor.
  await app.clock.fastForward(200);
  await expect(editor(app)).toHaveText("- [ ] East wind");
  await expect(app.getByRole("listbox")).toHaveCount(0);
});

test("Tab just after typing indents a task while wiki suggestions are pending", async ({ app }) => {
  await addNote(app, "Checklist", "- [x] East");
  await key(app, "Enter");
  await app.keyboard.type("West");
  await key(app, "Tab");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+e");
  const last = editor(app).locator(".cm-line").last();
  expect(await last.textContent()).toBe("  - [ ] West");
  await key(app, "Shift+Tab");
  expect(await last.textContent()).toBe("- [ ] West");
});

test("completing a link keeps its full path behind a short reading label", async ({ app }) => {
  await addNote(app, "Low tide", "");
  await app.keyboard.type("[[field");
  const row = app.getByRole("option").filter({ hasText: "Field recordings" }).first();
  await expect(row.locator(".cm-completionDetail")).toHaveText("Coast");
  await expect(row).toHaveCSS("font-family", /Inter/);
  expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(32);
  await key(app, "Tab");
  await key(app, "Enter");
  const link = editor(app).getByRole("link", { name: "Field recordings", exact: true });
  await expect(link).toHaveAttribute("title", "Coast/Field recordings");
  expect(await download(app)).toBe("[[Coast/Field recordings]]\n");
  await link.click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
});

test("two panes mirror typing, undo and persistence while preserving selection", async ({
  app,
}) => {
  await addNote(app, "Draft", "Between waves");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText(" and tides");
  const views = app.locator(".cm-content");
  await expect(views).toHaveText(["Between waves and tides", "Between waves and tides"]);
  await key(app, "Mod+z");
  await expect(views).toHaveText(["Between waves", "Between waves"]);
  await app.keyboard.insertText(" and light");
  await key(app, "Mod+s");
  await app.reload();
  await expect(views).toHaveText(["Between waves and light", "Between waves and light"]);
  await expect(focus(app)).toHaveAttribute("aria-label", "Draft.md");
});

test("find stays still as the count changes, and Escape goes back to writing", async ({ app }) => {
  await addNote(app, "Repeated", "around ".repeat(136) + "at noon");
  for (const width of [1312, 768, 390, 320]) {
    await app.setViewportSize({ width, height: 810 });
    await key(app, "Mod+f");
    const field = app.getByRole("textbox", { name: "Find in note" });
    await expect(field).toBeFocused();
    const next = button(app, "Next result");
    const before = [await field.boundingBox(), await next.boundingBox()];
    for (const q of ["ar", "noon", "none", "a"]) {
      await field.fill(q);
      expect([await field.boundingBox(), await next.boundingBox()]).toEqual(before);
    }
    // Reopening starts at the previous selection. Next wraps to the first match.
    const bar = app.getByRole("search");
    const selected = Number((await bar.innerText()).split("/")[0]);
    expect(selected).toBeGreaterThan(0);
    await key(app, "Enter");
    await expect(bar).toContainText((selected % 137) + 1 + " / 137");
    await key(app, "Escape");
    await expect(editor(app)).toBeFocused();
  }
});

test("a link follows a renamed note, trash has immediate undo, and read-only mode blocks edits", async ({
  app,
}) => {
  await addNote(app, "Compass", "Point north.");
  await addNote(app, "Chart", "[[Compass|North]]\n\nAt the jetty.");
  const link = editor(app).getByRole("link", { name: "North" });
  await link.click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Compass.md");
  await key(app, "F2");
  await app.getByRole("textbox", { name: "Filename" }).fill("Bearing");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Bearing.md");
  await run(app, "Move to folder");
  await app.getByRole("combobox", { name: "Search folders" }).fill("Kit");
  await app.getByRole("option", { name: "Create folder Kit" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Kit/Bearing.md");
  await open(app, "Chart");
  await expect(link).toBeVisible();
  await link.click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Kit/Bearing.md");
  await run(app, "Move to Trash");
  await expect(app.locator("dialog")).toHaveCount(0);
  await button(app, "Undo").click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Kit/Bearing.md");
  await run(app, "Toggle reading mode");
  await editor(app).click();
  await app.keyboard.type("READONLY");
  await expect(editor(app)).toHaveText("Point north.");
  await run(app, "Toggle reading mode");
  expect(await download(app)).toBe("Point north.");
});

test("Vim uses a full block after zz, flashes the yank and switches to a thin insert caret", async ({
  app,
}) => {
  await addNote(
    app,
    "Takes",
    Array.from({ length: 80 }, (_, n) => "Recording " + (n + 1)).join("\n"),
  );
  await run(app, "Turn Vim on");
  await editor(app).click();
  await key(app, "Escape");
  await app.keyboard.type("gg36Gzz");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveCount(1);
  const size = await editor(app).evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  await expect
    .poll(async () => (await block.boundingBox())?.height ?? 0)
    .toBeGreaterThan(size * 0.9);
  const resting = (await block.boundingBox())!;
  expect(resting.width).toBeGreaterThan(3);
  for (const command of ["d", "c", "y", "2d", "di"]) {
    await app.keyboard.type(command);
    await block.evaluate(() => new Promise(requestAnimationFrame));
    const pending = (await block.boundingBox())!;
    expect(pending.height).toBeCloseTo(resting.height, 0);
    expect(pending.y).toBeCloseTo(resting.y, 0);
    await expect(block).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await key(app, "Escape");
  }
  await app.evaluate(() => {
    const watch = new MutationObserver(() => {
      if (document.querySelector(".yank-flash")) {
        document.documentElement.dataset.yanked = "yes";
        watch.disconnect();
      }
    });
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  });
  await app.keyboard.type("yy");
  await expect(app.locator("html")).toHaveAttribute("data-yanked", "yes");
  await expect(app.getByText(/lines? yanked/i)).toHaveCount(0);
  await key(app, "i");
  await expect(focus(app).locator("[data-mode]")).toHaveText("insert");
  const caret = focus(app).locator(".cm-cursor-primary:not(.cm-fat-cursor)").first();
  await expect(caret).toBeAttached();
  expect((await caret.boundingBox())!.width).toBeLessThanOrEqual(2);
});

test("Markdown works on first input and Vim receives its first key", async ({ app }) => {
  await addNote(app, "Markup", "Tide");
  await key(app, "Mod+a");
  await editor(app).evaluate((content) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "https://example.test/shore");
    content.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  await expect(editor(app)).toContainText("[Tide](https://example.test/shore)");

  await key(app, "Mod+a");
  await app.keyboard.type("<div>");
  await key(app, "Enter");
  await app.keyboard.type("See <em>low tide</em>");
  await key(app, "Enter");
  await key(app, "Enter");
  await app.keyboard.type("- Coast");
  await key(app, "Enter");
  await app.keyboard.type("Cove");
  await run(app, "Turn Vim on");
  await key(app, "i");
  await expect(focus(app).locator("[data-mode]")).toHaveText("insert");
  await key(app, "Escape");
  expect(await download(app)).toBe("<div>\nSee <em>low tide</em>\n\n- Coast\n- Cove");
});

test("Find reconciles its offsets after the other split replaces the whole note", async ({
  app,
}) => {
  await addNote(app, "Far apart", "Distance ".repeat(140) + "buoy");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await key(app, "Mod+f");
  const bar = app.getByRole("search");
  await bar.getByRole("textbox").fill("buoy");
  await expect(bar).toContainText("1 / 1");
  const other = panes(app).first().locator(".cm-content");
  await other.focus();
  await key(app, "Mod+a");
  await app.keyboard.insertText("Nothing");
  await expect(bar).toContainText("0 / 0");
  await expect(button(app, "Next result")).toBeDisabled();
  await expect(other).toBeFocused();
  await app.keyboard.insertText(" but one buoy.");
  await expect(button(app, "Next result")).toBeEnabled();
  await expect(other).toBeFocused();
  await button(app, "Next result").click();
  await expect(bar).toContainText("1 / 1");
  await expect(panes(app).last().locator(".cm-content")).toHaveText("Nothing but one buoy.");
});
test("undo and redo survive switching notes without applying to other content", async ({ app }) => {
  await addNote(app, "Waves", "Cove");
  await open(app, "Field recordings");
  await open(app, "Waves");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+z");
  await expect(editor(app).locator(".cm-placeholder")).toBeVisible();
  await open(app, "Field recordings");
  await open(app, "Waves");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+Shift+z");
  await expect(editor(app)).toHaveText("Cove");
});
test("reading mode makes internal links keyboard reachable while staying read only", async ({
  app,
}) => {
  await addNote(app, "Path", "Listen to [[Field recordings]].");
  await key(app, "Mod+Shift+r");
  const doc = editor(app);
  await expect(doc).toHaveAttribute("contenteditable", "false");
  await doc.focus();
  await key(app, "Tab");
  await app.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(doc.getByRole("link", { name: "Field recordings" })).toBeFocused();
  await expect(focus(app).locator(".cm-cursorLayer")).toHaveCount(0);
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", /Field recordings.md$/);
  await expect(editor(app)).toHaveAttribute("contenteditable", "false");
});

test("reading mode leaves list syntax intact even when a Markdown command handles the key", async ({
  app,
}) => {
  await addNote(app, "Schedule", "- Watch the tide");
  await key(app, "Mod+Shift+r");
  const doc = editor(app);
  await expect(doc).toHaveAttribute("contenteditable", "false");
  await doc.focus();
  await key(app, "Enter");
  await expect(doc.locator(".cm-line")).toHaveCount(1);
  await key(app, "Mod+z");
  expect(await download(app)).toBe("- Watch the tide");
  await key(app, "Mod+Shift+r");
  await expect(doc).toHaveAttribute("contenteditable", "true");
  await doc.focus();
  await key(app, "Mod+End");
  await key(app, "Enter");
  await expect(doc.locator(".cm-line")).toHaveCount(2);
  await key(app, "Mod+Shift+r");
  await expect(doc).toHaveAttribute("contenteditable", "false");
  await doc.focus();
  await key(app, "Backspace");
  expect(await download(app)).toBe("- Watch the tide\n- ");
});

test("a blank provisional note disappears on Back and the first written note keeps the selected folder", async ({
  app,
}) => {
  const initial = await focus(app).getAttribute("aria-label");
  await key(app, "Mod+n");
  await expect(focus(app)).toHaveAttribute("aria-label", "Untitled.md");
  await expect(editor(app)).toBeFocused();
  await expect(app.getByRole("dialog")).toHaveCount(0);
  await key(app, "Mod+[");
  await expect(focus(app)).toHaveAttribute("aria-label", initial!);
  await expect(app.getByRole("treeitem", { name: "Untitled" })).toHaveCount(0);
  await app.getByRole("treeitem", { name: "Coast", exact: true }).click({ button: "right" });
  await app.getByRole("menuitem", { name: "New note inside" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Untitled.md");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("First line");
  await key(app, "Mod+s");
  await expect(app.getByRole("treeitem", { name: "Untitled" })).toBeVisible();
  await app.reload();
  await expect(editor(app)).toHaveText("First line");
  await expect(app.getByRole("treeitem", { name: "Untitled" })).toHaveCount(1);
});

test("the optional title catches a filename collision in place", async ({ app }) => {
  await key(app, "Mod+n");
  const title = app.getByRole("textbox", { name: "New note" });
  await title.fill("Using Damai");
  await title.press("Enter");
  await expect(app.getByRole("alert")).toContainText("Name already in use");
  await title.fill("New field notes");
  await title.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "New field notes.md");
  await expect(editor(app)).toBeFocused();
});

test("an import report reopens after reload with skipped and failed paths", async ({ app }) => {
  await app.locator("#pick-files").setInputFiles([
    { name: ".hidden", mimeType: "text/plain", buffer: Buffer.from("hidden") },
    { name: "Broken.md", mimeType: "text/markdown", buffer: Buffer.from([0]) },
  ]);
  const report = app.getByRole("complementary", { name: "Transfers" });
  await expect(report).toContainText("Broken.md");
  await expect(report).toContainText(".hidden");
  await key(app, "Escape");
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await app.getByRole("button", { name: "Vault menu" }).first().click();
  await app.getByRole("menuitem", { name: "Import report" }).click();
  await expect(report).toContainText("Broken.md");
});

test("the first body checkpoint keeps an unfinished title focused and renames the same note", async ({
  app,
}) => {
  await key(app, "Mod+n");
  await expect(focus(app)).toHaveAttribute("aria-label", "Untitled.md");
  await expect(editor(app)).toBeFocused();
  const id = await focus(app).locator("[data-note]").getAttribute("data-note");
  // Hold just the first writer request so the checkpoint always lands
  // during the title edit, even on a slow machine.
  const gate = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let resume: (() => void) | undefined;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.text === "A first paragraph" && message.base) {
        Worker.prototype.postMessage = post;
        resume = () => Reflect.apply(post, this, [message, ...args]);
        return;
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
    return { ready: () => !!resume, release: () => resume!() };
  });
  await app.keyboard.insertText("A first paragraph");
  await key(app, "Mod+s");
  await expect.poll(() => gate.evaluate((g) => g.ready())).toBe(true);
  const title = app.getByRole("textbox", { name: "New note" });
  await title.fill("Field");
  await gate.evaluate((g) => g.release());
  await expect(app.getByRole("treeitem", { name: "Untitled", exact: true })).toBeVisible();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("Field");
  await app.keyboard.insertText(" diary");
  await title.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Field diary.md");
  await expect(app.getByRole("treeitem", { name: "Untitled", exact: true })).toHaveCount(0);
  await app.reload();
  await expect(focus(app).locator("[data-note]")).toHaveAttribute("data-note", id!);
  await expect(editor(app)).toHaveText("A first paragraph");
});

test("a colliding title survives writing the body and switching to phone chrome", async ({
  app,
}) => {
  await key(app, "Mod+n");
  const title = app.getByRole("textbox", { name: "New note" });
  await title.fill("Using Damai");
  await editor(app).focus();
  await app.keyboard.insertText("Keep this line");
  await key(app, "Mod+s");
  await expect(app.getByRole("treeitem", { name: "Untitled", exact: true })).toBeVisible();
  await expect(title).toHaveValue("Using Damai");
  await expect(app.getByRole("alert")).toContainText("Name already in use");
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(app.locator("[data-navigation]")).toBeVisible();
  await expect(title).toHaveValue("Using Damai");
  await expect(app.getByRole("alert")).toContainText("Name already in use");
  await title.fill("Revised field notes");
  await title.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Revised field notes.md");
  await expect(editor(app)).toHaveText("Keep this line");
});

test("rename and move keep unfinished fields in their original split", async ({ app }) => {
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  const left = panes(app).first().locator(".cm-content");
  const right = panes(app).last();
  await key(app, "F2");
  const filename = right.getByRole("textbox", { name: "Filename" });
  await filename.fill("Unfinished");
  await right.getByRole("checkbox", { name: "Update links to this file" }).uncheck();
  await left.locator(".cm-line").first().click();
  await expect(left).toBeFocused();
  await expect(filename).toHaveValue("Unfinished");
  await expect(
    right.getByRole("checkbox", { name: "Update links to this file" }),
  ).not.toBeChecked();
  await filename.press("Escape");
  await right.locator(".cm-line").first().click();
  await run(app, "Move to folder");
  const move = app.getByRole("dialog", { name: "Move to folder" });
  await move.getByRole("combobox").fill("Drafts");
  await move.getByRole("checkbox").uncheck();
  await move.getByRole("button", { name: "Close", exact: true }).click();
  await left.locator(".cm-line").first().click();
  await expect(left).toBeFocused();
  await right.locator(".cm-line").first().click();
  await run(app, "Move to folder");
  await expect(move.getByRole("combobox")).toHaveValue("Drafts");
  await expect(move.getByRole("checkbox")).not.toBeChecked();
});

test("the pane title edits in place and protects the extension and folder", async ({ app }) => {
  const title = button(app, "Rename The shape of silence");
  const rect = await editor(app).boundingBox();
  const field = app.getByRole("textbox", { name: "Filename" });
  await title.click();
  await expect(field).toHaveValue("The shape of silence");
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS("outline-style", "none");
  await expect(field).toHaveCSS("box-shadow", "none");
  expect(await editor(app).boundingBox()).toEqual(rect);
  await app.keyboard.type("Wrong/place");
  await key(app, "Enter");
  await expect(app.getByRole("alert")).toContainText("Move to folder");
  await key(app, "Escape");
  await expect(title).toBeVisible();
  await title.click();
  await app.keyboard.type("Silence.md");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Silence.md");
  await button(app, "Rename Silence").click();
  await app.keyboard.type("Quiet");
  await editor(app).locator(".cm-line").first().click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Quiet.md");
  await expect(editor(app)).toBeFocused();
});
