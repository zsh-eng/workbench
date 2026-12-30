import { expect } from "@playwright/test";
import { addNote, editor, field, focus, key, panes, test } from "./steps";

test("switching modes preserves the query, keyboard target and footer position", async ({
  app,
}) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await key(app, "Mod+p");
  const palette = app.getByRole("dialog");
  const input = field(app);
  const selected = app.getByRole("option", { selected: true });
  const footer = palette.locator("footer");
  const y = () => footer.evaluate((node) => node.getBoundingClientRect().top);
  await expect(selected).toContainText("The shape of silence");
  const initial = await y();
  await input.fill("field");
  await expect(selected.locator("mark").first()).toHaveText("Field");
  for (const name of ["Search", "Commands", "Quick open"]) {
    await key(app, "Tab");
    await expect(palette.getByRole("button", { name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("field");
    await expect.poll(y).toBe(initial);
  }
  await expect(selected).toContainText("Field recordings");
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
});

test("narrow text search keeps the hit visible and seeks to the original Unicode span", async ({
  app,
}) => {
  await addNote(
    app,
    "Orchard",
    [
      "# Orchard",
      "",
      "- [ ] " + "pear trees ".repeat(7) + "🍐 in a bowl of crème brûlée",
      "",
      "## Later heading",
    ].join("\n"),
  );
  await app.setViewportSize({ width: 320, height: 568 });
  await key(app, "Mod+Shift+f");
  await field(app).fill("creme");
  const result = app.getByRole("option", { selected: true });
  await expect(result).toContainText("bowl of crème brûlée");
  await expect(result).not.toContainText("Later heading");
  await expect(result).toContainText("L3");
  const hit = result.locator("mark");
  await expect(hit).toHaveText("crème");
  await expect(hit).toBeInViewport({ ratio: 1 });
  await key(app, "Enter");
  await expect(editor(app).locator(".dm-pulse")).toHaveText("crème");
});
