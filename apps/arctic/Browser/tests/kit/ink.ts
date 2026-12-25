import { expect, type Locator, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// Run against a local export. Use a drag on desktop and a DOM selection
// followed by touch input on WebKit (native selection handles need a device).
export default async function ({ page }: { page: Page }) {
  const width = page.viewportSize()!.width;
  const mobile = width < 810;
  const press = (target: Locator) => (mobile ? target.tap() : target.click());
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const shot = async (name: string) => {
    await page.waitForTimeout(290);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: resolve("arctic-study.local/" + name + "-" + width + ".png"),
    });
  };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    pathToFileURL(resolve("arctic-study.local/library.html")).href,
  );
  await press(page.locator(".shelf-row .shelf-link").first());
  await page.locator(".prose p").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const paragraph = page
    .locator(".prose p")
    .filter({ hasText: /.{64}/ })
    .nth(4);
  await paragraph.evaluate((p) =>
    scrollBy(0, p.getBoundingClientRect().top - innerHeight * 0.38),
  );
  await page.waitForTimeout(350);
  const start = await paragraph.evaluate((p, mobile) => {
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (
        node.parentElement?.closest("a,sup,code") ||
        node.textContent!.length < 25
      )
        continue;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 13);
      const rect = range.getClientRects()[0]!;
      if (mobile) {
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
      }
      return {
        left: rect.left + 1,
        right: rect.right - 1,
        y: rect.top + rect.height / 2,
        scroll: scrollY,
      };
    }
    throw Error("Choose an article with a plain text paragraph.");
  }, mobile);
  if (!mobile) {
    await page.mouse.move(start.left, start.y);
    await page.mouse.down();
    await page.mouse.move(start.right, start.y, { steps: 14 });
    await page.mouse.up();
  }
  const sage = button("Highlight sage");
  await expect(sage).toBeInViewport();
  if (mobile) await expect(page.locator(".shelf-tabs")).toBeHidden();
  await shot("palette");
  await press(sage);
  const ink = (colour: string, tab = page) =>
    tab
      .locator('.passage-ink .arctic-ink[style*="--hl-ink-' + colour + '"]')
      .first();
  const pick = async (colour: string, tab = page) => {
    const point = await ink(colour, tab).evaluate((el) => {
      const rect = el.parentElement!.getBoundingClientRect();
      return { x: rect.left + 16, y: rect.top + rect.height / 2 };
    });
    if (mobile) await tab.touchscreen.tap(point.x, point.y);
    else await tab.mouse.click(point.x, point.y);
  };
  await expect(ink("sage")).toBeAttached();
  expect(
    Math.abs((await page.evaluate(() => scrollY)) - start.scroll),
  ).toBeLessThan(2);
  await pick("sage");
  await press(button("Share passage"));
  await expect(
    page.locator('.share-passage canvas[aria-hidden="false"]'),
  ).toBeVisible();
  await press(button("Paragraph"));
  await shot("share-context");
  await press(button("Glass background"));
  await expect(button("Glass background")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await shot("share-glass");
  await press(button("Close"));
  await expect(page.locator(".share-passage")).toHaveCount(0);
  await pick("sage");
  await press(button("Note"));
  const editor = page.locator("textarea:visible").first();
  await expect(editor).toBeFocused();
  await page.keyboard.type("Return to this passage.");
  await shot("jot");
  expect(
    Math.abs((await page.evaluate(() => scrollY)) - start.scroll),
    "scroll shift on note entry",
  ).toBeLessThan(2);
  if (mobile) await press(button("Save note"));
  else await editor.blur();
  await expect(editor).toBeHidden();
  await page.reload();
  await expect(ink("sage")).toBeAttached();
  await page.keyboard.press("5");
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(350);
  await press(button("Article actions"));
  await press(
    page.locator(".decision-menu").getByRole("button", { name: /Highlights/ }),
  );
  const entry = page.locator(".decision-quote");
  await expect(entry).toContainText("Return to this passage.");
  await shot("passages");
  await press(entry);
  await expect(ink("sage")).toBeInViewport();
  await page.waitForTimeout(550);
  await shot("marked");
  await pick("sage");
  if (mobile) {
    // An editor opened without typing should follow a change in a second tab.
    await press(button("Edit"));
    await expect(editor).toHaveValue("Return to this passage.");
    const other = await page.context().newPage();
    await other.goto(page.url());
    const tap = (name: string) =>
      other.getByRole("button", { name, exact: true }).tap();
    await other.locator(".prose").waitFor();
    await other.evaluate(() => scrollTo(0, 0));
    await tap("Article actions");
    await other
      .locator(".decision-menu")
      .getByRole("button", { name: /Highlights/ })
      .tap();
    await other.locator(".decision-quote").tap();
    await other.waitForTimeout(650);
    await pick("sage", other);
    await tap("Edit");
    await other
      .getByRole("textbox", { name: "Edit note" })
      .fill("From the other tab.");
    await tap("Save changes");
    await expect(other.locator(".arctic-island")).toBeHidden();
    await expect(other.getByText("Note updated")).toBeVisible();
    await other.close();
    await page.bringToFront();
    await editor.tap();
    await expect(editor).toHaveValue("From the other tab.");
    await page.keyboard.press("Escape");
    await pick("sage");
    await expect(page.locator(".arctic-island")).toContainText(
      "From the other tab.",
    );
  } else {
    await press(button("Highlight rose"));
    await expect(ink("rose")).toBeAttached();
  }
  await press(button("Remove"));
  await expect(page.locator(".passage-ink .arctic-ink")).toHaveCount(0);
  await press(button("Undo"));
  await expect(ink(mobile ? "sage" : "rose")).toBeAttached();
  await page.evaluate(() => scrollTo(0, 0));
  await press(button("Back to library"));
  await press(button("View, Inbox"));
  await press(button("Highlights"));
  const quote = page.locator(".shelf-quote").first();
  await expect(quote).toBeVisible();
  await shot("highlights");
  await press(quote);
  await expect(ink(mobile ? "sage" : "rose")).toBeInViewport();
  expect(errors).toEqual([]);
}
