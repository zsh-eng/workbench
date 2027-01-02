import { expect } from "@playwright/test";
import { button, editor, focus, test } from "./steps";

const ios =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
const android =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/137.0 Mobile Safari/537.36";

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 393, height: 852 },
  userAgent: async ({ browserName }, use) => use(browserName === "webkit" ? ios : android),
});

test("tapping a web address leaves the note, cursor and file history in place", async ({
  app,
  browserName,
}) => {
  const calls: string[] = [];
  await app.exposeFunction("openInSheet", (url: string) => {
    calls.push(url);
    return true;
  });
  await app.evaluate(
    (platform) => {
      window.damaiNative = {
        platform,
        saveBlob: async () => false,
        openWeb: (url) =>
          (
            window as typeof window & { openInSheet: (url: string) => Promise<boolean> }
          ).openInSheet(url),
      };
    },
    browserName === "webkit" ? ("ios" as const) : ("android" as const),
  );
  await button(app, "New note").tap();
  await app.getByRole("textbox", { name: "New note" }).fill("Pointers");
  await app.keyboard.press("Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Pointers.md");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText(
    [
      "# A reading list",
      "",
      "An [essay](https://example.org/read#tides).",
      "",
      "https://example.org/sea_(level).",
      "",
      "<https://example.org/sound>",
      "",
      "www.example.org/notes",
      "",
      "`https://example.org/code` [private](file:///data) [blocked](https://user:pwd@example.org)",
      "",
      "End.",
    ].join("\n"),
  );
  await button(app, "Finish editing").tap();
  const links = editor(app).getByRole("link");
  await expect(links).toHaveCount(4);
  expect(calls).toEqual([]);
  const scroll = () =>
    focus(app)
      .locator(".cm-scroller")
      .evaluate((n) => n.scrollTop);
  const position = await scroll();
  for (let i = 0; i < 4; i++) await links.nth(i).tap();
  await expect
    .poll(() => calls)
    .toEqual([
      "https://example.org/read#tides",
      "https://example.org/sea_(level)",
      "https://example.org/sound",
      "https://www.example.org/notes",
    ]);
  await expect(focus(app)).toHaveAttribute("aria-label", "Pointers.md");
  await expect(editor(app)).not.toBeFocused();
  expect(await scroll()).toEqual(position);
  await button(app, "Back").tap();
  await expect(editor(app)).toContainText("The shape of silence");
});
