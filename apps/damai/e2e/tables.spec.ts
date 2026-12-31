import { expect } from "@playwright/test";
import { addNote, editor, focus, key, panes, run, test } from "./steps";

const sample = `# Request times

| Tier | P95 | Result |
| --- | --- | --- |
| Cold | 18.4 ms | <kbd>Esc</kbd> |
| Warm | 5.3 ms | Hit |

## By region

| Service | Region | Calls | P50 | P95 | P99 | Change | Observation |
| --- | :---: | --- | --- | --- | --- | --- | --- |
| Gateway | Singapore | 481,039 | 12 ms | 35 ms | 57 ms | +21 / −3 | A steady baseline |
| Edge cache | Tokyo | 145,457 | 9 ms | 54 ms | 144 ms | +97 / −45 | A cold replica came back online |

Follow up tomorrow.`;

test("tables use spare space on desktop and stay inside a split, with exact cell editing", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1520, height: 902 });
  await addNote(app, "Response time", sample);
  const tables = editor(app).locator(".md-table-scroll");
  await expect(tables).toHaveCount(2);
  await app.evaluate(async () => await document.fonts.ready);
  const width = (await editor(app).boundingBox())!.width;
  const small = tables.first(),
    wide = tables.last();
  expect((await small.boundingBox())!.width).toBeLessThan(width * 0.8);
  expect((await wide.boundingBox())!.width).toBeGreaterThan(width + 100);
  const shortcut = small.locator("kbd");
  await expect(shortcut).toHaveText("Esc");
  await expect(shortcut).toHaveCSS("border-bottom-width", "2px");
  const values = wide.locator("tbody tr").first().locator("td");
  await expect(values.nth(1)).toHaveCSS("text-align", "center");
  await expect(values.nth(3)).toHaveCSS("text-align", "right");
  const measures = await values.evaluateAll((tds) =>
    tds.slice(3, 6).map((c) => c.getBoundingClientRect().width),
  );
  expect(Math.max(...measures) - Math.min(...measures)).toBeLessThan(1.5);
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  const local = async () => {
    const view = focus(app).locator(".cm-scroller");
    await expect.poll(() => view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const area = await wide.evaluate((el) => ({ width: el.clientWidth, total: el.scrollWidth }));
    expect(area.total).toBeGreaterThan(area.width);
  };
  await local();
  await run(app, "Toggle line numbers");
  await local();
  const last = values.last();
  await wide.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await last.click();
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("Check: ");
  await expect(editor(app)).toContainText("| Check: A steady baseline |");
  await key(app, "Mod+z");
  await expect(editor(app)).not.toContainText("Check:");
  await key(app, "Mod+End");
  await expect(wide).toContainText("A steady baseline");
});
