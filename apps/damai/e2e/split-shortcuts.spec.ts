import { expect } from "@playwright/test";
import { editor, field, focus, panes, test } from "./steps";

test("Mac split shortcuts dispatch before the editor and keep the backslash alternatives", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0 });
  });
  await page.goto("/");
  await editor(page).focus();
  await page.keyboard.press("Meta+k");
  await field(page).fill("Split right");
  await expect(page.getByRole("option").first().locator("kbd")).toHaveText("⌘D");
  await page.keyboard.press("Escape");
  await editor(page).focus();

  await page.keyboard.press("Meta+d");
  await expect(panes(page)).toHaveCount(2);
  await expect(page.getByRole("separator", { name: "Resize columns" })).toHaveCount(1);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Meta+Shift+d");
  await expect(panes(page)).toHaveCount(3);
  await expect(page.getByRole("separator", { name: "Resize rows" })).toHaveCount(1);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Meta+Alt+ArrowLeft");
  await expect(panes(page).first()).toHaveAttribute("data-focused", "true");
  await expect(focus(page)).toHaveAttribute("aria-label", /silence.md$/);
  await page.keyboard.press("Meta+Backslash");
  await expect(panes(page)).toHaveCount(4);
  await page.keyboard.press("Meta+Shift+Backslash");
  await expect(panes(page)).toHaveCount(5);
});
