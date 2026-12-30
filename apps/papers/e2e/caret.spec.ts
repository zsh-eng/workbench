import { expect, test } from "@playwright/test";
import { article } from "./sample";

test.use({ deviceScaleFactor: 2 });

test("the insert caret lands on physical pixels and stays still during IME composition", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Tide.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(article),
  });
  await page.locator(".paper-link").click();
  await expect(page.locator(".prose p").first()).toBeVisible();
  await page.keyboard.press("Shift+n");
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("Rain in the hills.\nSea below the cliffs.");
  await page.getByRole("button", { name: "Vim mode" }).click();
  await page.keyboard.type("gg0");
  await expect(page.locator(".cm-fat-cursor")).toHaveText("R");
  await page.keyboard.press("i");
  const caret = page.locator(".cm-cursor-primary:not(.cm-fat-cursor)");
  await expect(caret).toHaveCSS("width", "1.5px");
  await expect(caret).toHaveCSS("transform", "none");

  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches(".cm-cursor-primary")) {
        const frame = (animation.effect as KeyframeEffect).getKeyframes()[0];
        const dy = new DOMMatrix(String(frame.transform)).m42;
        const data = document.documentElement.dataset;
        data.direction = Math.abs(dy) > 8 ? "vertical" : "horizontal";
        data.moves = String(Number(data.moves ?? 0) + 1);
      }
      return animation;
    };
  });
  const root = page.locator("html");
  await page.keyboard.press("ArrowDown");
  await expect(root).toHaveAttribute("data-direction", "vertical");
  await expect(caret).toHaveCSS("transform", "none");
  const position = await caret.evaluate((el) => el.getBoundingClientRect().left * devicePixelRatio);
  expect(Math.abs(position - Math.round(position))).toBeLessThan(0.1);

  if (browserName === "chromium") {
    const session = await page.context().newCDPSession(page);
    for (const text of ["あ", "雨"]) {
      await session.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
      await expect(editor).toContainText(text + "Sea");
    }
    await session.send("Input.insertText", { text: "雨" });
    await session.detach();
    await expect(root).toHaveAttribute("data-moves", "1");
  }

  await page.keyboard.press("x");
  await expect(editor).toContainText("xSea");
  await expect(root).toHaveAttribute("data-direction", "horizontal");
  await expect(root).toHaveAttribute("data-moves", "2");
});
