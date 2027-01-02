import { expect } from "@playwright/test";
import { addNote, editor, focus, key, run, test } from "./steps";

test("Vim previews the source under a diagram or table without committing a motion", async ({
  app,
}) => {
  await addNote(
    app,
    "Sketch",
    [
      "Above",
      "",
      "~~~mermaid",
      "flowchart LR",
      "  A[Source] --> B[Replica]",
      "~~~",
      "",
      "| Tier | Latency |",
      "| --- | --- |",
      "| Storage | 10ms |",
      "",
      "Below",
    ].join("\n"),
  );
  await run(app, "Turn Vim on");
  const ed = editor(app);
  const diagram = ed.locator(".dm-diagram-preview");
  const table = ed.locator(".dm-table-preview");
  const match = ed.locator(".cm-vimCurrent");
  const cursor = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await app.keyboard.type("gg0/");
  const query = app.getByRole("textbox", { name: "Search forward" });
  await query.fill("Replica");
  await expect(match).toHaveText("Replica");
  await expect(diagram).toHaveCount(0);
  await expect(table).toBeVisible();
  await query.fill("Storage");
  await expect(match).toHaveText("Storage");
  await expect(diagram).toBeVisible();
  await expect(table).toHaveCount(0);
  await key(app, "Escape");
  await expect(table).toBeVisible();
  await expect(cursor).toHaveText("A");

  await app.keyboard.type("/");
  await query.fill("Replica");
  await key(app, "Enter");
  await expect(cursor).toHaveText("R");
  await app.keyboard.type("iNew ");
  await key(app, "Escape");
  await expect(ed).toContainText("B[New Replica]");
  await app.keyboard.type("G");
  await expect(diagram).toBeVisible();
});

test("Vim walks and edits highlighted fence lines in both directions, with live search", async ({
  app,
}) => {
  const source = ["Above", "```ts", "const replica = 42;", "send(replica);", "```", "Below"];
  await addNote(app, "Fence", source.join("\n"));
  const ed = editor(app);
  const cursor = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(ed.locator(".dm-fence")).toHaveText(source.slice(1, -1));
  await expect(ed.locator(".dm-keyword")).toHaveText("const");
  await expect(ed.locator(".dm-literal")).toHaveText("42");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0j");
  await expect(cursor).toHaveText("`");
  await app.keyboard.type("j");
  await expect(cursor).toHaveText("c");
  await app.keyboard.type("G0kk");
  await expect(cursor).toHaveText("s");
  await app.keyboard.type("gg0/");
  await app.keyboard.insertText("replica");
  await expect(ed.locator(".cm-vimCurrent")).toHaveText("replica");
  await key(app, "Enter");
  await expect(cursor).toHaveText("r");
  await app.keyboard.type("ciwtarget");
  await key(app, "Escape");
  await app.keyboard.type("j0i");
  await key(app, "Tab");
  expect(await ed.locator(".cm-line").nth(3).textContent()).toBe("  send(replica);");
  await key(app, "Shift+Tab");
  await key(app, "Escape");
  await app.keyboard.type("G");
  source[2] = "const target = 42;";
  expect(await ed.locator(".cm-line").allTextContents()).toEqual(source);
});

test("Enter uses the mounted grammar and Tab follows the live editor width", async ({ app }) => {
  await addNote(app, "Indentation", "~~~js\nfunction read() {\n}\n~~~\n");
  const ed = editor(app);
  await expect(ed.locator(".dm-keyword")).toHaveText("function");
  await key(app, "Mod+,");
  const settings = app.getByRole("complementary", { name: "Settings" });
  await settings.getByRole("button", { name: "Editor", exact: true }).click();
  await settings.getByRole("button", { name: "4 spaces" }).click();
  await key(app, "Escape");
  await ed.focus();
  await key(app, "Mod+Home");
  await key(app, "ArrowDown");
  await key(app, "End");
  await key(app, "Enter");
  const line = ed.locator(".cm-line").nth(2);
  await app.keyboard.insertText("return");
  expect(await line.textContent()).toBe("    return");
  await key(app, "Tab");
  await app.keyboard.insertText("42;");
  expect(await line.textContent()).toBe("    return    42;");
  await key(app, "Shift+Tab");
  expect(await line.textContent()).toBe("return    42;");
  await expect(line).toHaveCSS("tab-size", "4");
});

test("Markdown examples inside code stay literal, including unknown or still open fences", async ({
  app,
}) => {
  const source = [
    "```html",
    "<details>",
    "<summary>Example</summary>",
    "[[Page|label]] and $x+y$",
    "</details>",
    "```",
    "",
    "~~~custom",
    "| A | B |",
    "| --- | --- |",
    "~~~",
    "",
    "~~~",
    "",
  ];
  await addNote(app, "Examples", source.join("\n"));
  const ed = editor(app);
  await expect(ed.locator(".dm-keyword").first()).toHaveText("details");
  await expect(ed.locator(".dm-preview")).toHaveCount(0);
  expect(await ed.locator(".cm-line").allTextContents()).toEqual(source);
  await key(app, "Tab");
  await app.keyboard.insertText("text");
  expect(await ed.locator(".cm-line").last().textContent()).toBe("  text");
});

test("a parked Journal draft picks up Tab width, Vim search and desktop mode in place", async ({
  app,
}) => {
  const { journal, attach, doc, destination } = await import("./journal-steps");
  await journal(app);
  await attach(app, "Document");
  const body = doc(app);
  await body.click();
  await app.keyboard.insertText(
    "Draft\n~~~js\nfunction read(){return 42}\n~~~\n\n| Name |\n| --- |\n| Replica |\n\nEnd",
  );
  const original = await body.elementHandle();
  await app.getByRole("treeitem", { name: "Weather log" }).click();
  await expect(editor(app)).toBeVisible();
  await key(app, "Mod+,");
  const settings = app.getByRole("complementary", { name: "Settings" });
  await settings.getByRole("button", { name: "Editor", exact: true }).click();
  await settings.getByRole("button", { name: "4 spaces" }).click();
  await settings.getByRole("switch", { name: "Vim keys" }).click();
  await key(app, "Escape");
  await destination(app, "Journal").click();
  await body.focus();
  await app.keyboard.type("gg2j0i");
  await key(app, "Tab");
  const lines = body.locator(".cm-line");
  expect(await lines.nth(2).textContent()).toBe("    function read(){return 42}");
  await key(app, "Shift+Tab");
  await key(app, "Escape");
  await app.keyboard.type(":format");
  await key(app, "Enter");
  // Whole-note formatting adds the missing blank line before the fence.
  await expect.poll(() => lines.nth(4).textContent()).toBe("    return 42;");

  await app.keyboard.type("gg0/");
  await app.keyboard.insertText("Replica");
  await expect(body.locator(".cm-vimCurrent")).toHaveText("Replica");
  await key(app, "Escape");
  await expect(body.locator(".dm-table-preview")).toBeVisible();
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(body.locator(".dm-code-preview")).toBeVisible();
  await app.setViewportSize({ width: 1240, height: 844 });
  await expect(body.locator(".dm-fence").first()).toBeVisible();
  expect(await body.evaluate((el, original) => el === original, original)).toBe(true);
  await body.focus();
  await app.keyboard.type("u");
  await expect(body).toContainText("function read(){return 42}");
});
