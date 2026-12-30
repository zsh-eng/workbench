import { test, expect, type Page } from "@playwright/test";
import { pack } from "../src/archive";
import { stage } from "../src/files";
import { empty, newRow } from "../src/model";
import { preamble } from "../src/projection";

const compact = `| Plan | Cost | Limit | Memo |
| :---: | --- | :--- | --- |
| **Local** | 12.4 ms | 1 KB | Fast |
| Cloud | 8.5 ms | 8 KB | Offsite |`;

const full = `| Service | P50 | P95 | P99 | Status | Yesterday | Region |
| --- | --- | --- | --- | --- | --- | --- |
| gateway | 19.4 ms | 32.4 ms | 42.3 ms | Passing | +249 / -5 | Singapore |
| serializer | 11 ms | 8.9 ms | 4.3 ms | Pending | +1,152 / -31 | London |`;

const wide = `| Stage | Location | Availability zone | Total calls | P50 | P95 | P99 | Memory | Transfer rate | Delta | Observations |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Cache lookup | Philadelphia | us-east-1a | 10,100 | 119.4 ms | 132.4 ms | 159.3 ms | 128.8 MiB | 1.4 GB/s | +149 / -15 | Some objects were fetched from disk after cache eviction |
| Serialization | Singapore | ap-southeast-1a | 1,231 | 32 ms | 4.9 ms | 7.7 ms | 512 MiB | 19.6 MB/s | +1,152 / -31 | A few keys expired early |`;

async function open(page: Page) {
  const files = new Map<string, Blob>();
  const data = empty();
  const header = preamble({
    source: "xxh64:0123456789abcdef",
    model: "gemini-helium-low",
    pages: 1,
  });
  const text = header + "<!-- page 1 -->\n" + [compact, full, wide].join("\n\n");
  const markdown = await stage(files, new Blob([text], { type: "text/markdown" }), "Tables.md");
  const row = { ...newRow("tables"), title: "Response times" };
  data.papers.push({ ...row, authors: [], tags: [] });
  data.editions.push({ ...row, paperId: row.id, markdown });
  const archive = await pack(data, async (f) => files.get(f.id)!);
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Tables.papers",
    mimeType: archive.type,
    buffer: Buffer.from(await archive.arrayBuffer()),
  });
  await page.locator(".paper-link").click();
  await expect(page.locator("section[data-page] table")).toHaveCount(3);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test("tables borrow only the reader margins, keep numeric siblings even and scroll locally", async ({
  page,
}) => {
  await open(page);
  const tables = page.locator(".article-scroll .table-scroll");
  const wideTable = tables.last();
  const prose = page.locator(".article-copy .prose");
  const column = (await prose.boundingBox())!;
  const small = (await tables.first().boundingBox())!;
  expect(small.x).toBeCloseTo(column.x);
  expect(small.width).toBeLessThan(column.width);
  expect(await tables.first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect((await tables.nth(1).boundingBox())!.width).toBeCloseTo(column.width);
  const siblings = await tables
    .nth(1)
    .locator("th")
    .evaluateAll((cells) => cells.slice(1, 4).map((el) => el.getBoundingClientRect().width));
  expect(Math.max(...siblings) - Math.min(...siblings)).toBeLessThanOrEqual(1);
  const initial = (await wideTable.boundingBox())!;
  expect(initial.width).toBeGreaterThan(column.width);
  await page.getByRole("button", { name: "Highlights and notes", exact: true }).click();
  const reader = page.locator(".article-scroll");
  const pane = (await reader.boundingBox())!;
  const withPanel = (await wideTable.boundingBox())!;
  expect(withPanel.width).toBeLessThan(initial.width);
  expect(withPanel.width).toBeLessThan(pane.width);
  expect(Math.abs(withPanel.x + withPanel.width / 2 - pane.x - pane.width / 2)).toBeLessThan(8);
  await page.getByRole("button", { name: "Close panel" }).click();

  await page.emulateMedia({ reducedMotion: "reduce" });
  let previous = 0;
  for (const width of [390, 628, 850, 851, 1030, 1390, 1710]) {
    await page.setViewportSize({ width, height: 900 });
    const size = (await wideTable.boundingBox())!.width;
    expect(size).toBeGreaterThanOrEqual(previous);
    expect(size).toBeLessThanOrEqual(1440);
    expect(await reader.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    previous = size;
  }
  expect(previous).toBeGreaterThan(1120);
  await page.setViewportSize({ width: 390, height: 844 });
  const delta = wideTable.getByRole("cell", { name: "+1,152 / -31" });
  await expect(delta).toHaveCSS("white-space", "nowrap");
  await expect(delta).toHaveCSS("text-align", "right");
  const first = wideTable.getByRole("cell", { name: "Cache lookup" });
  const left = (await first.boundingBox())!.x;
  await wideTable.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  expect(await wideTable.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  expect((await first.boundingBox())!.x).toBeCloseTo(left);
  await expect(wideTable).toHaveCSS("mask-image", "none");
});

test("note previews keep authored alignment, formatting, captions and merged cells", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Shift+n");
  await expect(page.getByRole("textbox", { name: "Note", exact: true })).toBeFocused();
  await page.keyboard.insertText(
    compact +
      "\n\n" +
      wide +
      "\n\n" +
      '<table><caption>By area</caption><tr><th colspan="2" scope="colgroup">Samples</th></tr>' +
      '<tr><td rowspan="2">West</td><td>5</td></tr><tr><td>7</td></tr></table>',
  );
  await expect(page.locator(".live-block table").first()).toBeVisible();
  await page.getByRole("button", { name: "Editor options" }).click();
  await page.getByRole("button", { name: "Preview note" }).click();
  const preview = page.locator(".writing-preview");
  const table = preview.locator("table").first();
  await expect(table.locator("strong")).toHaveText("Local");
  await expect(table.getByRole("cell", { name: "Local" })).toHaveCSS("text-align", "center");
  await expect(table.getByRole("cell", { name: "1 KB" })).toHaveCSS("text-align", "left");
  await expect(table.getByRole("cell", { name: "12.4 ms" })).toHaveCSS("text-align", "right");
  const merged = preview.getByRole("table", { name: "By area" });
  await expect(merged.locator("th")).toHaveAttribute("colspan", "2");
  await expect(merged.locator("td[rowspan]")).toHaveText("West");
  await expect(merged.locator(".quantity")).toHaveCount(0);
  expect(await preview.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("Find, highlight and a Notes jump all reveal the right passage in a scrolling table", async ({
  page,
}) => {
  await open(page);
  await page.setViewportSize({ width: 620, height: 840 });
  const table = page.locator(".article-scroll .table-scroll").last();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const quote = "19.6 MB/s";
  const value = table.getByRole("cell", { name: quote, exact: true });
  const revealed = (text: string) =>
    table.getByRole("cell", { name: text, exact: true }).evaluate((cell) => {
      const label = cell.parentElement!.firstElementChild!.getBoundingClientRect();
      const frame = cell.closest(".table-scroll")!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(cell);
      const box = range.getBoundingClientRect();
      return box.left >= label.right && box.right <= frame.right;
    });
  expect(await revealed(quote)).toBe(false);
  await button("Find in paper").click();
  const search = page.locator(".reader-find input");
  await search.fill(quote);
  await expect.poll(() => revealed(quote)).toBe(true);
  // The first nonsticky cell can be behind the row label after a search to the right.
  await search.fill("Philadelphia");
  await expect.poll(() => revealed("Philadelphia")).toBe(true);
  await button("Close find").click();

  const offset = await table.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft;
  });
  await value.evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await button("Green highlight").click();
  await expect(table.locator("mark")).toHaveText(quote);
  expect(await table.evaluate((el) => el.scrollLeft)).toBeCloseTo(offset);
  await table.evaluate((el) => {
    el.scrollLeft = 0;
  });
  expect(await revealed(quote)).toBe(false);
  await button("Highlights and notes").click();
  await page.locator(".rail-entry .jump").click();
  await expect.poll(() => revealed(quote)).toBe(true);
  await expect(table.locator("mark")).toBeInViewport();
});
