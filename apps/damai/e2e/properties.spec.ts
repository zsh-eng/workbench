import { expect } from "@playwright/test";
import { test, addNote, editor, key, run, focus } from "./steps";

const kindle = [
  "---",
  "kindle-sync:",
  "  bookId: '00123'",
  "  title: 'A book: With a subtitle'",
  "  author: First Writer # keep",
  "  highlightsCount: 102",
  "---",
  "# A book",
  "",
  "Reading notes",
].join("\n");

test("inline properties and inspector share live source, undo and comments", async ({ app }) => {
  await addNote(app, "Reading", kindle);
  const inline = editor(app).locator('[data-properties="inline"]');
  await expect(inline).toBeVisible();
  await expect(inline).toContainText("First Writer");
  await expect(inline).not.toContainText("00123");
  await inline.getByText("Book ID").click();
  await expect(inline).toContainText("00123");
  await inline.getByRole("button", { name: "Edit Author" }).click();
  const input = inline.getByRole("textbox", { name: "Author" });
  await input.fill("Next Writer");
  await input.press("Enter");
  await expect(inline).toContainText("Next Writer");
  await key(app, "Mod+Shift+b");
  await app
    .getByRole("complementary", { name: "Note details" })
    .getByRole("button", { name: "Properties", exact: true })
    .click();
  const side = app.locator('[data-properties="inspector"]');
  await expect(side).toContainText("Next Writer");
  await side.getByRole("button", { name: "Edit Highlights" }).click();
  const count = side.getByRole("textbox", { name: "Highlights" });
  await count.fill("12");
  await count.press("Enter");
  await expect(inline.getByRole("button", { name: "Edit Highlights" })).toHaveText("12");
  await editor(app).focus();
  await key(app, "Mod+z");
  await expect(side.getByRole("button", { name: "Edit Highlights" })).toHaveText("102");
  await side.getByText("YAML").click();
  await expect(inline).toHaveCount(0);
  expect(await editor(app).locator(".cm-line").allTextContents()).toEqual(
    kindle.replace("First Writer", "Next Writer").split("\n"),
  );
});

test("tag-only headers stay compact, cancel cleanly and reveal source during Vim search", async ({
  app,
}) => {
  await addNote(
    app,
    "Language",
    ["---", "tags:", "  - korean", "  - languagelearning", "---", "Practice today"].join("\n"),
  );
  const inline = editor(app).locator('[data-properties="inline"]');
  await expect(inline).toContainText("korean");
  await expect(inline.getByText("Properties")).toHaveCount(0);
  await inline.getByRole("button", { name: "Edit Tags" }).click();
  const tags = inline.getByRole("textbox", { name: "Tags" });
  await tags.fill("changed");
  await tags.press("Escape");
  await expect(inline).toContainText("korean");
  await editor(app).focus();
  await run(app, "Turn Vim on");
  await app.keyboard.type("G0/");
  const query = app.getByRole("textbox", { name: "Search forward" });
  await query.fill("languagelearning");
  await expect(editor(app).locator(".cm-vimCurrent")).toHaveText("languagelearning");
  await expect(inline).toHaveCount(0);
  await key(app, "Enter");
  await expect(focus(app).locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("l");
  await app.keyboard.type("G");
  await expect(inline).toContainText("korean");
});

test("unsupported headers stay literal and new journal dates render without a form", async ({
  app,
}) => {
  await addNote(app, "Invalid", "---\ntags: [not closed\n---\nBody");
  await expect(editor(app)).toContainText("not closed");
  await expect(editor(app).locator("[data-properties]")).toHaveCount(0);
  await addNote(app, "Thursday", "---\ncreation date: 2026-12-31 02:32\n---\nThursday");
  const inline = editor(app).locator('[data-properties="inline"]');
  await expect(inline).toContainText("31 Dec 2026");
  await expect(inline).toContainText("02:32");
  await expect(inline.getByText("Properties")).toHaveCount(0);
});

test("blur across panes commits to the original editor, without changing the destination", async ({
  app,
}) => {
  await addNote(app, "Reading", kindle);
  await key(app, "Mod+Backslash");
  await expect(app.locator("[data-properties=inline]")).toHaveCount(2);
  await addNote(app, "Second", "---\nauthor: Another\n---\nSecond note");
  await key(app, "Mod+Shift+b");
  await app
    .getByRole("complementary", { name: "Note details" })
    .getByRole("button", { name: "Properties", exact: true })
    .click();
  const side = app.locator('[data-properties="inspector"]');
  await side.getByRole("button", { name: "Edit Author" }).click();
  await side.getByRole("textbox", { name: "Author" }).fill("Last Writer");
  await app
    .locator("[data-pane]")
    .filter({ hasText: "First Writer" })
    .locator(".cm-line")
    .last()
    .click();
  await expect(side).toContainText("First Writer");
  await expect(
    app.locator("[data-properties=inline]").filter({ hasText: "Last Writer" }),
  ).toHaveCount(1);
});

test("split edits, whole-note formatting and reopening preserve literal YAML", async ({ app }) => {
  const prefix = "---\n# imported\naliases: ['Sea charts']\ntags: [navigation, reading]\n---";
  await addNote(
    app,
    "Atlas",
    prefix + "\n# Atlas\n\n-   calibration #coast\n\n~~~ts\nconst tide=1\n~~~",
  );
  await key(app, "Mod+Backslash");
  const both = app.locator('[data-properties="inline"]');
  await expect(both).toHaveCount(2);
  const active = editor(app);
  await active.getByRole("button", { name: "Edit Tags" }).click();
  const tags = active.getByRole("textbox", { name: "Tags" });
  await tags.fill("navigation, books");
  await tags.press("Enter");
  await expect(both.filter({ hasText: "books" })).toHaveCount(2);
  await active.focus();
  await run(app, "Format Markdown note");
  await expect(active).toContainText("const tide = 1;");
  await key(app, "Mod+Shift+b");
  await app
    .getByRole("complementary", { name: "Note details" })
    .getByRole("button", { name: "Properties", exact: true })
    .click();
  const info = app.getByRole("complementary", { name: "Note details" });
  await expect(info.locator("dd")).toContainText(["coast"]);
  await expect(info.getByText("Sea charts", { exact: true })).toHaveCount(1);
  await active.getByText("YAML", { exact: true }).click();
  const lines = active.locator(".cm-line");
  await expect(lines.nth(1)).toHaveText("# imported");
  await expect(lines.nth(2)).toHaveText("aliases: ['Sea charts']");
  await expect(lines.nth(3)).toContainText("books");
  await key(app, "Mod+s");
  await app.reload();
  await expect(app.locator(".cm-content").filter({ hasText: "books" }).first()).toBeVisible();
});

test("icons stay beside the first line of wrapped properties and tags", async ({ app }) => {
  const tag =
    "distributed-systems-and-database-internals-for-an-advanced-programming-course-with-a-very-long-tag";
  await addNote(
    app,
    "Alignment",
    [
      "---",
      "creation date: 2026-12-31 02:32",
      "a property name that takes several lines: text",
      "tags: [javascript, " + tag + "]",
      "id: example",
      "---",
      "# Alignment",
      "",
      "Body",
    ].join("\n"),
  );
  await key(app, "Mod+Shift+b");
  await app
    .getByRole("complementary", { name: "Note details" })
    .getByRole("button", { name: "Properties", exact: true })
    .click();
  const panels = app.locator("[data-properties]");
  await expect(panels).toHaveCount(2);
  await app.evaluate(() => document.fonts.ready);
  for (const zoom of [1, 1.25, 1.5, 2]) {
    const samples = await panels.evaluateAll((groups, scale) => {
      return groups.map((group) => {
        (group as HTMLElement).style.zoom = String(scale);
        return Array.from(group.querySelectorAll("svg"), (svg) => {
          let parent = svg.parentElement!;
          while (!parent.textContent?.trim() && parent !== group) parent = parent.parentElement!;
          const text = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = range.getClientRects();
          const icon = svg.getBoundingClientRect();
          const delta = icon.top + icon.height / 2 - lines[0].top - lines[0].height / 2;
          return { label: text.textContent, lines: lines.length, offset: Math.abs(delta) / scale };
        });
      });
    }, zoom);
    for (const rows of samples) {
      expect(rows.find((r) => r.label === tag)?.lines).toBeGreaterThan(1);
      for (const row of rows)
        expect(row.offset, row.label + " at " + zoom + "×").toBeLessThanOrEqual(1);
    }
  }
});
