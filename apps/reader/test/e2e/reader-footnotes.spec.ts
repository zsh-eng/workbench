import { epubVariant } from "./helpers/epub-variants";
import { expect } from "./helpers/fixtures";
import { test } from "./helpers/profile-test";
import { importAndOpenEpub } from "./helpers/reader-books";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("bracketed notes preserve the passage and open from the edge of the touch target", async ({
  page,
}) => {
  const title = "At the pond";
  const file = epubVariant({
    name: "notes",
    title,
    author: "Test Author",
    documents: {
      "OEBPS/wrap0000.xhtml":
        () => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Notes</title></head><body>
      <h2>Soundings</h2>
      <p>Look across the sea.<sup><a href="#depth">1</a></sup> The depth<a href="#depth"><sup>12</sup></a> is in metres.<a href="#depth" role="doc-noteref">*</a></p>
      <p>Area in m<sup>2</sup>. See the map.<a href="#depth"><sup>[3]</sup></a></p>
      ${"<p>We rowed across the pond.</p>".repeat(36)}
      <p id="depth">The deepest sounding.</p></body></html>`,
    },
  });
  await importAndOpenEpub(page, file, title);

  const spread = page.locator('[data-reader-spread-layer="current"]');
  const links = spread.locator("a.reader-note-ref");
  await expect(links).toHaveText(["1", "12", "*", "[3]"]);
  const first = links.first();
  expect(
    await first.locator("span").evaluate((el) => getComputedStyle(el, "::before").content),
  ).toBe('"["');
  await expect(links.last().locator("[data-note-open],[data-note-close]")).toHaveCount(0);
  await expect(spread.locator(".reader-inline-superscript")).toHaveText("2");
  const point = await first.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    return {
      hit:
        document.elementFromPoint(r.left + r.width / 2 + 10, r.top + r.height / 2)?.closest("a") ===
        el,
      x: r.left + r.width / 2 + 10,
      y: r.top + r.height / 2,
      width: r.width,
      text: range.toString(),
    };
  });
  expect(point.hit).toBe(true);
  expect(point.text).toBe("1");
  expect(point.width).toBeLessThan(20);
  await page.touchscreen.tap(point.x, point.y);
  await expect(spread).toContainText("The deepest sounding.");
  await page.locator(".reader-return").tap();
  await expect(first).toBeVisible();
});
