import { expect } from "@playwright/test";
import { addNote, button, editor, key, run, test } from "./steps";
import { journal, doc } from "./journal-steps";

test("slash commands insert real Markdown with the caret at the editable field", async ({
  app,
}) => {
  await addNote(app, "Blocks", "");
  const list = app.locator(".cm-tooltip-autocomplete");
  await app.keyboard.type("/code");
  await expect(list.getByRole("option").first()).toContainText("Code block");
  await key(app, "Enter");
  await app.keyboard.type("ts");
  await key(app, "ArrowDown");
  await app.keyboard.type("/todo");
  await key(app, "Mod+Shift+9");
  await expect(list).toBeHidden();
  await expect(editor(app).locator(".cm-line")).toHaveText(["```ts", "/todo", "```"]);
});

test("tasks keep list markers, skip YAML and code and undo in one step", async ({ app }) => {
  await addNote(
    app,
    "Travel",
    "---\ntitle: Coast\n---\nBuy bread\n- Pack\n  * [x] Ready\n\n```\n/post\n```",
  );
  await run(app, "Show Markdown source");
  const lines = editor(app).locator(".cm-line");
  await key(app, "Mod+a");
  await key(app, "Mod+Shift+9");
  await expect(lines).toHaveText([
    "---",
    "title: Coast",
    "---",
    "- [ ] Buy bread",
    "- [ ] Pack",
    "  * [ ] Ready",
    "",
    "```",
    "/post",
    "```",
  ]);
  await key(app, "Mod+z");
  await expect(lines.nth(3)).toHaveText("Buy bread");
  await expect(lines.nth(5)).toHaveText("  * [x] Ready");
});

test("slash can be dismissed, paths stay literal, and Vim search owns Normal mode", async ({
  app,
}) => {
  await addNote(app, "Shortcuts", "Example\n");
  const list = app.locator(".cm-tooltip-autocomplete");
  await app.keyboard.type("/");
  await expect(list).toBeVisible();
  await key(app, "Escape");
  await app.keyboard.type("usr/bin");
  await expect(editor(app).locator(".cm-line").last()).toHaveText("/usr/bin");
  await run(app, "Turn Vim on");
  await app.keyboard.type("/Example");
  await expect(list).toBeHidden();
  await key(app, "Enter");
  await app.keyboard.type("Go/task");
  await expect(list).toContainText("To-do");
  await key(app, "Tab");
  await app.keyboard.type("Try it");
  await key(app, "Escape");
  await run(app, "Show Markdown source");
  await expect(editor(app).locator(".cm-line").last()).toHaveText("- [ ] Try it");
});

test("Journal documents share slash commands and task toggling", async ({ app }) => {
  await journal(app);
  await button(app, "New document").click();
  await doc(app).focus();
  await app.keyboard.type("/h2");
  await expect(app.locator(".cm-tooltip-autocomplete")).toContainText("Heading 2");
  await key(app, "Enter");
  await app.keyboard.type("Tomorrow");
  await key(app, "Enter");
  await key(app, "Mod+Shift+9");
  await app.keyboard.type("Visit");
  await key(app, "Mod+Shift+9");
  await expect(doc(app).getByRole("checkbox", { name: "Reopen task" })).toBeChecked();
});

test("a fast Return inserts the requested block even before the suggestion timer fires", async ({
  app,
}) => {
  await addNote(app, "Fast", "");
  await app.keyboard.type("/h2");
  await key(app, "Enter");
  await app.keyboard.type("Coast");
  await key(app, "Mod+e");
  await expect(editor(app).locator(".cm-line")).toHaveText(["## Coast"]);
});
