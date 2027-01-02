import { expect } from "@playwright/test";
import { button, editor, field, focus, test } from "./steps";

test.use({
  viewport: { width: 393, height: 852 },
  hasTouch: true,
  isMobile: true,
});

test("reopening a dismissed search restores focus and clears the old search query", async ({
  app,
}) => {
  await button(app, "Show files").tap();
  await button(app, "Quick open").tap();
  await field(app).fill("Coral");
  await button(app, "Dismiss").tap();
  await app.evaluate(() =>
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "view.quickOpen" } })),
  );
  await expect(field(app)).toBeFocused();
  await expect(field(app)).toHaveValue("");
  await expect(app.locator("dialog")).toHaveCount(0);
});
test("two quick new-note commands never reuse the submitting form", async ({ app }) => {
  await button(app, "New note").tap();
  const input = app.getByRole("textbox", { name: "New note" });
  await input.fill("Walk 1");
  await input.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", /Walk 1.md$/);
  await app.evaluate(() =>
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "note.new" } })),
  );
  await expect(editor(app)).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("Walk 2");
  await input.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", /Walk 2.md$/);
  await expect(editor(app)).toBeFocused();
});
