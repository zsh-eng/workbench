import { expect } from "@playwright/test";
import { addNote, editor, focus, key, panes, run, test } from "./steps";

test.use({ viewport: { width: 1040, height: 870 } });

test("real heading prefixes stay on the baseline through Vim motions and a narrow split", async ({
  app,
}) => {
  const source = [
    "# The shape of the coast in winter",
    "## The night crossing",
    "### At low water",
    "#### Sandbanks",
    "##### Currents",
    "###### A marker",
    "",
    "- ## A title in a list",
    "  - ### A nested title",
    "",
    "Still water.",
  ];
  await app.emulateMedia({ reducedMotion: "reduce" });
  await addNote(app, "Headings", source.join("\n"));
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await app.mouse.move(0, 0);
  const note = editor(app);
  const titles = note.getByRole("heading");
  await expect(titles).toHaveCount(8);
  await app.evaluate(() => document.fonts.ready);
  const positions = () =>
    titles.evaluateAll((rows) =>
      rows.map((row) => {
        const text = document.createRange();
        text.setStart(row.lastChild!, 0);
        text.setEnd(row.lastChild!, 1);
        const first = text.getBoundingClientRect();
        return { x: first.left, y: first.top };
      }),
    );
  const resting = await positions();
  await run(app, "Turn Vim on");
  await note.focus();
  await key(app, "Escape");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  for (const [n, line] of [1, 2, 3, 4, 5, 6, 8, 9].entries()) {
    await app.keyboard.type(line + "G0");
    if (line >= 8) await app.keyboard.type(line === 8 ? "w" : "ww");
    const title = titles.nth(n);
    const marker = title.locator(".cm-md-marker");
    await expect(marker).toHaveCSS("opacity", "1");
    await expect(block).toHaveText("#");
    const size = await title.evaluate((row) => getComputedStyle(row).fontSize);
    await expect(marker).toHaveCSS("font-size", size);
    await expect(block).toHaveCSS("font-size", size);
    // WebKit rounds an inline span and the actual character range
    // differently. Vim's block is positioned against the character.
    const ink = await marker.evaluate((el) => {
      const glyph = document.createRange();
      glyph.setStart(el.firstChild!, 0);
      glyph.setEnd(el.firstChild!, 1);
      const { left, top } = glyph.getBoundingClientRect();
      return { x: left, y: top };
    });
    const clip = await focus(app).locator(".cm-scroller").boundingBox();
    expect(ink.x - clip!.x).toBeGreaterThan(1);
    expect(Math.abs(ink.x - (await block.boundingBox())!.x)).toBeLessThan(1);
    const here = (await positions())[n];
    expect(Math.abs(here.x - resting[n].x)).toBeLessThan(1);
    expect(Math.abs(here.y - resting[n].y)).toBeLessThan(1.1);
    expect(Math.abs(here.y - ink.y)).toBeLessThan(1);
  }
  await app.keyboard.type("gg0v5j3l");
  const paint = await focus(app)
    .locator(".cm-selectionBackground")
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(titles.nth(1).locator(".cm-md-selected")).toHaveCSS("background-color", paint);
  await key(app, "Escape");
  await run(app, "Toggle line numbers");
  await note.focus();
  await app.keyboard.type("gg0");
  await expect(block).toHaveText("#");
  const checkGutter = async () => {
    const gutter = await focus(app).locator(".cm-gutters").boundingBox();
    const text = await note.evaluate((content) => {
      const first = content.querySelector(".cm-md-marker") ?? content.querySelector(".cm-line")!;
      const scroller = content.closest(".cm-scroller")!;
      return {
        x: first.getBoundingClientRect().left,
        overflow: scroller.scrollWidth - scroller.clientWidth,
      };
    });
    expect(text.x).toBeGreaterThan(gutter!.x + gutter!.width);
    expect(text.overflow).toBeLessThanOrEqual(1);
  };
  await checkGutter();
  await run(app, "Turn Vim off");
  await key(app, "Mod+e");
  await expect(note.locator(".cm-md-marker")).toHaveCount(0);
  expect(await note.locator(".cm-line").allTextContents()).toEqual(source);
  await checkGutter();
});

test("wrapping aligns with the first word of nested list items and tasks", async ({ app }) => {
  const body = "Bring the extra microphone to hear the water beyond the rocks in the morning.";
  await addNote(
    app,
    "Lists",
    ["- " + body, "  - " + body, "  - [ ] " + body, "", "12. " + body, "", "End"].join("\n"),
  );
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  const rows = editor(app).locator(".cm-md-list");
  await expect(rows).toHaveCount(4);
  await app.evaluate(() => document.fonts.ready);
  const starts = await rows.evaluateAll((items) =>
    items.map((row) => {
      const text = row.lastChild!;
      const range = document.createRange();
      range.setStart(text, text.textContent!.indexOf("Bring"));
      range.setEnd(text, text.textContent!.length);
      return [...range.getClientRects()].map((r) => r.left);
    }),
  );
  for (const xs of starts) {
    expect(xs.length).toBeGreaterThan(1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1.5);
  }
  expect(starts[1][0] - starts[0][0]).toBeGreaterThan(15);
  expect(Math.abs(starts[1][0] - starts[2][0])).toBeLessThan(1);
});
