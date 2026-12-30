import { expect } from "@playwright/test";
import { addNote, editor, key, test } from "./steps";

const source = [
  "# Tide pools",
  "",
  "> [!note] Equipment",
  "> Try the long cable next time. Keep the recorder in the shade.",
  "",
  "> [!warning] Check the time before moving the recorder",
  "> Keep **one hand** free.",
  "",
  "> [!question]",
  "> Can we hear the reef before dawn?",
  "",
  "> [!danger] Check pressure",
  "> Do not lean over the edge.",
  "",
  "End",
].join("\n");

test("callouts align the icon, title and body and retain editable Markdown", async ({ app }) => {
  await addNote(app, "Shoreline", source);
  const el = editor(app);
  const titles = el.locator(".dm-callout.dm-first");
  await expect(titles).toHaveCount(4);
  await expect(titles.nth(1).getByRole("img", { name: "Warning" })).toHaveCount(1);
  await expect(titles.last().getByRole("img", { name: "Danger" })).toHaveCount(1);
  await expect(titles.nth(2)).toContainText("Question");
  for (const [width, font] of [
    [1180, 16],
    [390, 15],
    [320, 13],
    [390, 21],
    [720, 24],
  ] as const) {
    await app.setViewportSize({ width, height: 1240 });
    await el.evaluate(async (node, size) => {
      node.style.setProperty("--font-size", size + "px");
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, font);
    await expect(titles).toHaveCount(4);
    const metrics = await titles.evaluateAll((rows) => {
      function first(line: Element) {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const index = node.textContent?.search(/[a-z]/i) ?? -1;
          if (index < 0) continue;
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          return range.getBoundingClientRect();
        }
        throw Error("Missing text");
      }
      return rows.map((row) => {
        const glyph = row.querySelector("svg")!.getBoundingClientRect();
        const title = first(row);
        const body = first(row.nextElementSibling!);
        return {
          font: parseFloat(getComputedStyle(row).fontSize),
          y: glyph.top + glyph.height / 2 - title.top - title.height / 2,
          x: title.left - body.left,
          spacing: title.left - glyph.right,
          fill: getComputedStyle(row).backgroundColor,
          overflow: row.scrollWidth - row.clientWidth,
        };
      });
    });
    for (const { x, y, font: rendered, spacing, overflow, fill } of metrics) {
      expect(rendered).toBe(font);
      expect(Math.abs(y)).toBeLessThanOrEqual(Math.max(1.5, font * 0.1));
      expect(Math.abs(x)).toBeLessThanOrEqual(1);
      expect(spacing).toBeGreaterThan(font * 0.35);
      expect(overflow).toBeLessThanOrEqual(1);
      expect(fill).not.toBe("rgba(0, 0, 0, 0)");
    }
  }
  await el.focus();
  await key(app, "Mod+a");
  await expect(el).toContainText("[!note] Equipment");
  await expect(el).toContainText("[!warning] Check the time");
  await app.keyboard.press("ArrowRight");
  await expect(titles.getByRole("img", { name: "Warning" })).toHaveCount(1);
});
