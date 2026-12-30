import { expect, type Page } from "@playwright/test";
import { button, editor, field, focus, test } from "./steps";

test.use({
  viewport: { width: 393, height: 852 },
  hasTouch: true,
  isMobile: true,
});

// Don't wait for the exit transition to finish. Native keyboard commands can
// arrive while the old sheet is still moving off screen.
function reopen(page: Page, command: string) {
  return page.evaluate((id) => {
    const old = document.querySelector('dialog[inert][aria-hidden="true"]:not([open])');
    window.dispatchEvent(new CustomEvent("damai:command", { detail: { id } }));
    return !!old;
  }, command);
}
test("reversing a dismissal restores focus and clears the old search query", async ({ app }) => {
  await button(app, "Show files").tap();
  await button(app, "Quick open").tap();
  await field(app).fill("Coral");
  await button(app, "Dismiss").tap();
  expect(await reopen(app, "view.quickOpen")).toBe(true);
  await expect(field(app)).toBeFocused();
  await expect(field(app)).toHaveValue("");
  await expect(app.locator("dialog")).toHaveCount(1);
});
test("two quick new-note commands never reuse the submitting form", async ({ app }) => {
  await button(app, "New note").tap();
  const input = app.locator("dialog input").first();
  await input.fill("Walk 1");
  await input.press("Enter");
  await app.waitForFunction(() => !!document.querySelector("dialog[inert]"));
  expect(await reopen(app, "note.new")).toBe(true);
  await expect(input).toBeFocused();
  await expect(input).not.toHaveValue(/Walk 1/);
  await input.fill("Walk 2");
  await input.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Walk 2.md");
  await expect(editor(app)).toBeFocused();
});
