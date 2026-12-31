import { expect } from "@playwright/test";
import { addNote, button, editor, field, focus, key, panes, run, test } from "./steps";

test("vault search stays beside the editor and opens the exact Unicode hit in a split", async ({
  app,
}) => {
  await addNote(
    app,
    "Orchard",
    [
      "# Orchard",
      "",
      "- [ ] " + "pear trees ".repeat(7) + "🍐 in a bowl of crème brûlée",
      "## Later heading",
    ].join("\n"),
  );
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox", { name: "Search vault" });
  const tree = app.getByRole("tree");
  const before = await focus(app).boundingBox();
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await expect(tree).toHaveCount(0);
  await expect(app.getByRole("dialog")).toHaveCount(0);
  expect((await focus(app).boundingBox())!.width).toBe(before!.width);

  await input.fill("body:creme");
  const row = search.getByRole("option", { selected: true });
  await expect(row).toContainText("bowl of crème brûlée");
  await expect(row).not.toContainText("Later heading");
  await expect(row).toContainText("L3");
  await expect(row.locator("mark")).toHaveText("crème");
  await expect(row.locator("mark")).toBeInViewport({ ratio: 1 });

  // Do not let a queued Enter use the previous query’s span.
  await input.fill('body:"brulee"');
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app).locator(".dm-pulse")).toHaveText("brûlée");
  await expect(editor(app)).toBeFocused();
  await expect(input).toHaveValue('body:"brulee"');
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await app.keyboard.insertText("path:Coast");
  await expect(input).toHaveValue("path:Coast");
  await key(app, "Escape");
  await expect(tree).toBeVisible();
  await expect(editor(app)).toBeFocused();
});

test("temporary search restores a hidden sidebar, supports filters and yields to mobile search", async ({
  app,
}) => {
  const files = app.getByRole("complementary", { name: "Files" });
  const search = app.getByRole("search", { name: "Vault" });
  await button(app, "Hide sidebar").click();
  await expect(files).toHaveCount(0);
  await run(app, "Search vault");
  await expect(field(app)).toBeFocused();
  await search.getByRole("button", { name: /Folder or path/ }).click();
  await expect(field(app)).toHaveValue("path:");
  await app.keyboard.insertText("Coast");
  await button(app, "Search filters").click();
  await search.getByRole("button", { name: /Exact phrase/ }).click();
  await app.keyboard.insertText("Tidal pool");
  const query = 'path:Coast "Tidal pool"';
  await expect(field(app)).toHaveValue(query);
  await search.getByRole("option").filter({ hasText: "Field recordings" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
  await expect(field(app)).toHaveValue(query);
  await button(app, "Close vault search").click();
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue(query);
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(search).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(app.getByRole("dialog").getByRole("combobox")).toBeFocused();
  await key(app, "Escape");
  await app.setViewportSize({ width: 1300, height: 840 });
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue(query);
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue("");
});

test("vault menu, keyboard selection, Quick open and live edits share one local index", async ({
  app,
}) => {
  await addNote(app, "Ridge", "cobalt coast");
  await addNote(app, "Lake", "cobalt coast");
  await button(app, "Vault menu").click();
  await app.getByRole("menuitem", { name: /Search vault/ }).click();
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("body:cobalt");
  const rows = search.getByRole("option");
  await expect(rows).toHaveCount(2);
  await key(app, "ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  const target = (await rows.nth(1).getAttribute("title"))!;
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", target);
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+Shift+f");
  await expect(search.getByRole("option", { selected: true })).toHaveAttribute("title", target);
  await key(app, "Mod+p");
  const quick = app.getByRole("dialog").getByRole("combobox");
  await quick.fill("Field recordings");
  await key(app, "Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("body:cobalt");
  await expect(rows).toHaveCount(2);
  await key(app, "Enter");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await app.keyboard.insertText("empty shore");
  await key(app, "Mod+s");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).not.toHaveAttribute("title", target);
  await input.fill("body:cobalt -body:coast");
  await expect(search.getByRole("status")).toHaveText("No matches");
  await button(app, "Clear search").click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
});

test("sidebar hits follow unsaved edits and cannot jump into a replacement", async ({ app }) => {
  await addNote(app, "Pigment", "cobalt coast");
  await key(app, "Mod+Shift+f");
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  await input.fill("file:Pigment body:cobalt");
  const row = search.getByRole("option").filter({ hasText: "Pigment" });
  await expect(row).toContainText("cobalt coast");

  // Hold one writer request. Keep the real draft journal and search worker running.
  const pending = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let release: (() => void) | undefined;
    Worker.prototype.postMessage = function (message, ...args) {
      if (!message?.base || message.text !== "🐚 notes\ncobalt coast")
        return Reflect.apply(post, this, [message, ...args]);
      Worker.prototype.postMessage = post;
      release = () => post.call(this, message);
    };
    return { ready: () => !!release, resume: () => release!() };
  });
  await editor(app).focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("🐚 notes\n");
  await expect.poll(() => pending.evaluate((job) => job.ready())).toBe(true);
  await row.click();
  await expect(editor(app).locator(".dm-pulse")).toHaveText("cobalt");
  await expect(editor(app)).toBeFocused();

  await key(app, "Mod+a");
  await app.keyboard.insertText("New shoreline");
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await expect(row).toContainText("cobalt coast");
  await key(app, "Mod+Enter");
  await expect(app.getByText("This match changed.", { exact: true })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(panes(app)).toHaveCount(1);
  await expect(editor(app)).toHaveText("New shoreline");

  await pending.evaluate((job) => job.resume());
  await expect(row).toHaveCount(0);
});
