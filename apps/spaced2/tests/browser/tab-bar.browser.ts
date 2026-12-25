// Layering needs real layout, so these tests drive the dev server in Chromium.
// Run with `bun run test:browser`; `bun run test` does not include them.
import { download } from "./kit/images";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";

const port = Number(process.env.SPACED_BROWSER_PORT ?? 5249);
const origin = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn>;
let browser: Browser;

beforeAll(async () => {
  server = Bun.spawn(
    [
      "./node_modules/.bin/vite",
      "--host",
      "127.0.0.1",
      "--port",
      `${port}`,
      "--strictPort",
    ],
    { cwd: `${import.meta.dir}/../..`, stdout: "ignore", stderr: "inherit" },
  );
  for (let tries = 0; ; tries++) {
    if (
      await fetch(origin).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (tries > 100) throw new Error(`No dev server on ${origin}`);
    await Bun.sleep(100);
  }
  browser = await chromium.launch();
}, 30_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
});

/** An iPhone-sized page, signed out, with the home indicator's inset. */
async function phone(): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await context.route("**/api/**", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const side = { top: 0, left: 0, right: 0, bottom: 34 };
  await cdp
    .send("Emulation.setSafeAreaInsetsOverride", {
      insets: {
        ...side,
        topMax: side.top,
        leftMax: side.left,
        rightMax: side.right,
        bottomMax: side.bottom,
      },
    })
    // Older Chromium has no inset override; env() is then 0.
    .catch(() => {});
  return page;
}

/** Tab centres that a tap would not reach, because something else is on top. */
function coveredTabs(page: Page) {
  // A CSS selector: an open dialog hides the bar from the accessibility tree.
  return page.locator('nav[aria-label="Main"]').evaluate((nav) =>
    [...nav.querySelectorAll("a")].flatMap((tab) => {
      const box = tab.getBoundingClientRect();
      const top = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return tab.contains(top) ? [] : [tab.getAttribute("aria-label")];
    }),
  );
}

test("Stats reads daily rows on reopen and follows a live undo without scanning history", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/profile");
    const { id, total } = await page.evaluate(async () => {
      const { rawDb } = await import("/src/lib/db/persistence.ts");
      const { toStoredOperation } = await import("/src/lib/sync/records.ts");
      const { reviewLogToReviewLogOperation } =
        await import("/src/lib/review/review.ts");
      const { sampleReviewLogs } =
        await import("/src/elements/stats-fixture.ts");
      const logs = sampleReviewLogs(730).map((log: { duration: number }) =>
        reviewLogToReviewLogOperation(log, crypto.randomUUID(), log.duration),
      );
      await rawDb.reviewLogOperations.bulkPut(logs.map(toStoredOperation));
      return { id: logs[0].payload.id, total: logs.length };
    });
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        const request = original.apply(this, args);
        if (
          this.name === "reviewStats" ||
          this.name === "reviewLogOperations"
        ) {
          const start = performance.now();
          request.addEventListener("success", () =>
            performance.measure(this.name, {
              start,
              detail: request.result.length,
            }),
          );
        }
        return request;
      };
    });
    const shown = (n: number) =>
      page
        .getByText("Total Reviews", { exact: true })
        .locator("..")
        .getByText(String(n), { exact: true })
        .waitFor({ timeout: 10000 });
    const reads = () =>
      page.evaluate(() =>
        performance
          .getEntriesByType("measure")
          .filter((entry) =>
            ["reviewLogOperations", "reviewStats"].includes(entry.name),
          )
          .map((entry) => [
            entry.name,
            (entry as PerformanceMeasure).detail,
            entry.duration,
          ]),
      );
    await page.goto(origin + "/stats");
    await shown(total);
    const cold = await reads();
    expect(
      cold.some(
        ([name, count]) => name === "reviewLogOperations" && count === total,
      ),
    ).toBe(true);
    await page.reload();
    await shown(total);
    await page.evaluate(async (reviewLogId) => {
      const { rawDb } = await import("/src/lib/db/persistence.ts");
      const { toStoredOperation } = await import("/src/lib/sync/records.ts");
      await rawDb.reviewLogOperations.put(
        toStoredOperation({
          type: "reviewLogDeleted",
          payload: { reviewLogId, deleted: true },
          timestamp: Date.now(),
        }),
      );
    }, id);
    await shown(total - 1);
    const warm = await reads();
    console.info(
      "Stats getAll [store, rows, ms]",
      JSON.stringify({ cold, warm }),
    );
    expect(
      warm.some(([name, count]) => name === "reviewStats" && count < total),
    ).toBe(true);
    expect(warm.some(([name]) => name === "reviewLogOperations")).toBe(false);
  } finally {
    await page.context().close();
  }
}, 45000);

test("stats content scrolls under the tab bar, never over it, and clears it at the end", async () => {
  const page = await phone();
  await page.goto(`${origin}/profile`);
  await page.evaluate(async () => {
    const { rawDb } = await import("/src/lib/db/persistence.ts");
    const { toStoredOperation } = await import("/src/lib/sync/records.ts");
    const { reviewLogToReviewLogOperation } =
      await import("/src/lib/review/review.ts");
    const { sampleReviewLogs } = await import("/src/elements/stats-fixture.ts");
    await rawDb.reviewLogOperations.bulkPut(
      sampleReviewLogs(90).map((log: { duration: number }) =>
        toStoredOperation(
          reviewLogToReviewLogOperation(log, crypto.randomUUID(), log.duration),
        ),
      ),
    );
  });
  await page.goto(`${origin}/stats`);
  await page.getByText("Review Activity", { exact: true }).waitFor();

  const end = await page.evaluate(
    () => document.documentElement.scrollHeight - innerHeight,
  );
  expect(end).toBeGreaterThan(0);
  for (let y = 0; y <= end + 100; y += 100) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    expect({ y, covered: await coveredTabs(page) }).toEqual({ y, covered: [] });
  }

  // Scrolled to the end, the last card ends above the bar.
  const bar = (await page
    .getByRole("navigation", { name: "Main" })
    .boundingBox())!;
  const contentEnd = await page
    .locator("main > *")
    .last()
    .evaluate((route) => {
      const box = route.getBoundingClientRect();
      return box.bottom - parseFloat(getComputedStyle(route).paddingBottom);
    });
  expect(contentEnd).toBeLessThanOrEqual(bar.y);

  await page.getByRole("link", { name: "Profile" }).tap();
  await page.waitForURL(`${origin}/profile`);
  await page.context().close();
}, 60_000);

test("a dialog covers the tab bar", async () => {
  const page = await phone();
  await page.goto(`${origin}/profile`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("dialog").waitFor();
  expect(await coveredTabs(page)).toHaveLength(5);
  await page.context().close();
}, 30_000);

test("Images keeps existing thumbnails as new downloads arrive and never flashes empty", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/images");
    await page.getByText("No images available offline").waitFor();
    await download(page, 1);
    const first = page.getByAltText("Sample 1");
    await first.waitFor();
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.body?.textContent?.includes("No images available offline"))
          document.documentElement.dataset.emptyShown = "true";
      }).observe(document, { subtree: true, childList: true });
    });
    await page.reload();
    await first.evaluate((img) => (img as HTMLImageElement).decode());
    const url = await first.getAttribute("src");
    await download(page, 2);
    await page.getByAltText("Sample 2").waitFor();
    expect(await first.getAttribute("src")).toBe(url);
    expect(
      await page.locator("html").getAttribute("data-empty-shown"),
    ).toBeNull();
    await first.tap();
    const viewer = page.getByRole("dialog");
    await viewer.waitFor({ timeout: 3000 });
    const original = await viewer.locator("img").getAttribute("src");
    expect(original).toStartWith("blob:");
    expect(original).not.toEqual(url);
    await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
    expect(await viewer.textContent()).toContain("150%");
    await viewer.getByRole("button", { name: "Close", exact: true }).tap();
    await viewer.waitFor({ state: "detached" });
    await page.getByPlaceholder("Search images...").fill("unmatched");
    await page.getByText("No matching images").waitFor();
  } finally {
    await page.context().close();
  }
}, 20_000);
