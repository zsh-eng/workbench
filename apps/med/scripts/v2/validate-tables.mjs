// The same measurements in an answer, a review file and its guide.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const tables = [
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
      await page.waitForTimeout(180);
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
      plain === tables.slice(tables.indexOf("| Service")) &&
        rich.includes("<table>") &&
        rich.includes("481,039") &&
        !/data-|style=|class=/.test(rich),
      plain.slice(0, 60),
    );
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
