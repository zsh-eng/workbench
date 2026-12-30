import { devices, expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const editor = (page: Page) => page.getByRole("textbox", { name: "Note", exact: true });

for (const android of [false, true]) {
  test.describe(android ? "Android EditContext" : "DOM composition", () => {
    if (android) test.use({ userAgent: devices["Pixel 7"].userAgent });
    test("an incoming edit waits for composition and survives local undo", async ({
      page,
      context,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "The IME driver uses Chromium DevTools.");
      await page.goto("/");
      await button(page, "New note").click();
      await expect(editor(page)).toBeFocused();
      await page.keyboard.insertText("Sea 🌊.");
      await button(page, "Save note").click();
      await expect(page.locator(".note-page")).toContainText("Sea 🌊.");

      const other = await context.newPage();
      await other.goto(page.url());
      await button(other, "Write in this note").click();
      await expect(editor(other)).toBeFocused();
      await page.bringToFront();
      await button(page, "Write in this note").click();
      const active = editor(page);
      await expect(active).toBeFocused();
      expect(
        await active.evaluate(
          (el) => !!(el as HTMLElement & { editContext?: EventTarget }).editContext,
        ),
      ).toBe(android);
      await page.keyboard.press("End");
      const ime = await context.newCDPSession(page);
      await ime.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
      await expect(active).toHaveText("Sea 🌊.あ");

      // Save in the background without moving focus away from the IME.
      await editor(other).evaluate((el) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "Far ");
        el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
      });
      await expect(editor(other)).toHaveText("Far Sea 🌊.");
      await button(other, "Save note").evaluate((el) => (el as HTMLButtonElement).click());
      await expect(page.locator(".note-page")).toContainText("Far Sea 🌊.");
      await expect(active).toHaveText("Sea 🌊.あ");
      await ime.send("Input.insertText", { text: "雨" });
      await ime.detach();
      await expect(active).toHaveText("Far Sea 🌊.雨");

      await page.keyboard.press(android ? "Control+z" : "ControlOrMeta+z");
      await expect(active).toHaveText("Far Sea 🌊.");
      await page.keyboard.press(android ? "Control+y" : "ControlOrMeta+Shift+z");
      await expect(active).toHaveText("Far Sea 🌊.雨");
      await button(page, "Save note").click();
      await expect(other.locator(".note-page")).toContainText("Far Sea 🌊.雨");
    });
  });
}
