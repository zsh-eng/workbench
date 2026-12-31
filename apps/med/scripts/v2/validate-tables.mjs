// The same measurements in an answer, a review file and its guide.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const pipe = [
  "| Tier | P95 | Result |",
  "| --- | --- | --- |",
  "| Cold | 18.4 ms | Miss |",
  "| Warm | 5.3 ms | Hit |",
  "",
  "| Service | Region | Calls | P50 | P95 | P99 | Change | Observation |",
  "| --- | :---: | --- | --- | --- | --- | --- | --- |",
  "| Gateway | Singapore | 481,039 | 12 ms | 35 ms | 57 ms | +21 / −3 | A steady baseline |",
  "| Edge cache | Tokyo | 145,457 | 9 ms | 54 ms | 144 ms | +97 / −45 | A cold replica came back online |",
  "| Index | Seoul | 9,113 | 5 ms | 9 ms | 24 ms | +14 / −5 | A new index |",
].join("\n");

const html = [
  "Press <kbd>Esc</kbd> to close a review. Times are in milliseconds.",
  "",
  '<table style="display:none" data-example="source-only">',
  "<caption>Cache latency</caption>",
  '<thead><tr><th rowspan="2" scope="col">Location</th><th colspan="2" scope="colgroup" align="center">Time</th></tr>',
  '<tr><th align="right">Cold</th><th align="right">Warm</th></tr></thead>',
  '<tbody><tr><th scope="row">East<br>Coast</th><td align="right">28</td><td align="right"><b>12</b></td></tr>',
  '<tr><th scope="row">West</th><td align="right">33</td><td align="right">19</td></tr></tbody>',
  "</table>",
].join("\n");
const tables = pipe + "\n\n" + html;

export async function tableChecks({ page, origin, cli, world, check, out }) {
  const size = page.viewportSize();
  const guide = join(world.root, "measurement-guide.json");
  await writeFile(
    guide,
    JSON.stringify({
      summary: tables,
      segments: [{ title: "Search changes", files: ["**/*"] }],
    }),
  );
  cli(["review", "update", "--key", "station-search", "--guide", guide]);
  const { threads } = await (await page.request.get(origin + "/api/threads")).json();
  const review = threads.find((t) => t.title === "Forgiving station search").reviews[0];
  await page.goto(origin + "/r/" + Buffer.from(review.id.slice(2), "hex").toString("base64url"));
  const measure = async (what, where) => {
    const grid = page.locator(where).locator("table").filter({ hasText: "Gateway" }).first();
    await grid.waitFor({ timeout: 7000 });
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1540, 390, 320]) {
      await page.setViewportSize({ width, height: 820 });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await page.screenshot({
        scale: "css",
        path: join(out, "tables-" + what + "-" + width + ".png"),
      });
      const r = await grid.evaluate((table) => {
        const wrap = table.parentElement,
          row = table.tBodies[0].rows[0],
          cells = [...row.cells];
        const widths = cells.slice(3, 6).map((el) => el.getBoundingClientRect().width);
        const first = cells[0];
        const start = first.getBoundingClientRect().x;
        wrap.scrollLeft = wrap.scrollWidth;
        const pinned = Math.abs(start - first.getBoundingClientRect().x) < 1;
        const scroll = wrap.scrollLeft;
        wrap.scrollLeft = 0;
        const copy = wrap.nextElementSibling.getBoundingClientRect();
        const report = {
          clearance: copy.left - wrap.getBoundingClientRect().right,
          onScreen: copy.right <= innerWidth && copy.width >= 26,
          pinned,
          scroll,
          nowrap: getComputedStyle(cells[3]).whiteSpace === "nowrap",
          width: wrap.clientWidth,
          total: wrap.scrollWidth,
          align: cells.map((el) => getComputedStyle(el).textAlign),
          min: Math.min(...widths),
          max: Math.max(...widths),
          line: cells[3].offsetHeight,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
        return report;
      });
      check(
        what + " at " + width + " px aligns comparable values and honours the centred column",
        r.align[1] === "center" &&
          r.align[3] === "right" &&
          r.max - r.min < 2 &&
          r.overflow === 0 &&
          r.clearance >= 0 &&
          r.onScreen &&
          r.nowrap &&
          (width === 1540 ? r.scroll === 0 : r.scroll > 0 && r.pinned),
        JSON.stringify(r),
      );
    }
    const region = grid.locator("..");
    if ((await region.getAttribute("tabindex")) === "0") {
      await region.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction((scroll) => scroll.scrollLeft > 0, await region.elementHandle(), {
        timeout: 2000,
      });
    }
    check(
      what + " scrolls the table with the keyboard on a phone",
      await region.evaluate((node) => node === document.activeElement && node.scrollLeft > 0),
    );
    // The clipboard belongs to this tab. No text leaves the fixture.
    await page.evaluate(() => {
      window.pasted = null;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          write: async ([item]) => {
            window.pasted = {
              plain: await (await item.getType("text/plain")).text(),
              rich: await (await item.getType("text/html")).text(),
            };
          },
        },
      });
    });
    const frame = grid.locator("../..");
    const button = frame.getByRole("button", { name: "Copy table" });
    await button.press("Enter");
    await page.waitForFunction(() => window.pasted, undefined, { timeout: 3000 });
    const { plain, rich } = await page.evaluate(() => window.pasted);
    check(
      what + " copies original Markdown and clean rich cells from the keyboard",
      plain === pipe.slice(pipe.indexOf("| Service")) &&
        rich.includes("<table>") &&
        rich.includes("481,039") &&
        !/data-|style=|class=/.test(rich),
      plain.slice(0, 60),
    );
    const scope = page.locator(where);
    const htmlTable = scope.locator("table").filter({ hasText: "Cache latency" }).first();
    const keys = scope.locator("kbd").filter({ hasText: "Esc" }).first();
    await htmlTable.scrollIntoViewIfNeeded({ timeout: 3000 });
    const result = await htmlTable.evaluate((table) => ({
      rows: table.rows.length,
      row: table.rows[0].cells[0].rowSpan,
      col: table.rows[0].cells[1].colSpan,
      right: getComputedStyle(table.rows[1].cells[0]).textAlign,
      injected: table.hasAttribute("data-example") || table.style.display === "none",
      overflow: document.documentElement.scrollWidth - innerWidth,
    }));
    check(
      what + " keeps the caption, keyboard label and grouped headers on a phone",
      (await keys.isVisible()) &&
        result.rows === 4 &&
        result.row === 2 &&
        result.col === 2 &&
        result.right === "right" &&
        !result.injected &&
        result.overflow === 0,
      JSON.stringify(result),
    );
    await page.evaluate(() => (window.pasted = null));
    await htmlTable.locator("../..").getByRole("button", { name: "Copy table" }).press("Enter");
    await page.waitForFunction(() => window.pasted, undefined, { timeout: 3000 });
    const copied = await page.evaluate(() => window.pasted);
    check(
      what + " copies the visible HTML cells with line boundaries, no raw tags",
      copied.plain === "Location\tTime\t\n\tCold\tWarm\nEast Coast\t28\t12\nWest\t33\t19" &&
        !copied.plain.includes("<") &&
        copied.rich.includes("<strong>12</strong>") &&
        copied.rich.includes('colspan="2"') &&
        !/data-|style=|class=|source-only/.test(copied.rich),
      copied.plain,
    );
    for (const width of [390, 1540]) {
      await page.setViewportSize({ width, height: 820 });
      await htmlTable.scrollIntoViewIfNeeded();
      const size = await htmlTable.evaluate((table) => {
        const box = table.parentElement.getBoundingClientRect();
        const container = getComputedStyle(table.parentElement).containerType;
        const frame = table.closest("[data-slot=markdown-table]").getBoundingClientRect();
        return {
          container,
          width: box.width,
          inset: box.left - frame.left,
          clipping: box.right > innerWidth,
        };
      });
      check(
        what + " gives a grouped table its natural width at " + width + " px",
        size.width > 120 && size.width < 365 && Math.abs(size.inset) < 1 && !size.clipping,
        JSON.stringify(size),
      );
      await page.screenshot({
        scale: "css",
        path: join(out, "tables-html-" + what + "-" + width + ".png"),
      });
    }
  };
  await measure("file", '[data-slot="review-file"]');
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await measure("guide", '[data-slot="guided-review"]');
  const session = world.glossarySession;
  session.user(Date.now() - 1400, "How did the request times compare?");
  session.assistant(Date.now() - 1000, [
    { type: "text", text: "Here are the results by region.\n\n" + tables },
  ]);
  await session.save();
  const resp = await page.request.post(origin + "/api/threads/claude-" + session.id + "/open", {
    data: {},
  });
  if (!resp.ok()) throw Error("Could not open the table fixture.");
  const { thread } = await resp.json();
  await page.goto(origin + "/review/" + thread.id);
  await measure("reply", '[data-slot="thread-scroll-viewport"]');
  await page.setViewportSize(size);
}
