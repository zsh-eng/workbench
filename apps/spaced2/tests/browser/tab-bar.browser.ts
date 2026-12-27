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
    ["./node_modules/.bin/vp", "dev", "--host", "127.0.0.1", "--port", `${port}`, "--strictPort"],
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
    locale: "en-US",
    isMobile: true,
    hasTouch: true,
  });
  await context.route("**/api/**", (route) => route.fulfill({ status: 401, json: {} }));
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
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return tab.contains(top) ? [] : [tab.getAttribute("aria-label")];
    }),
  );
}

test("Stats reads daily rows on reopen and follows a live undo without scanning history", async () => {
  const page = await phone();
  try {
    const workers: string[] = [];
    page.on("worker", (w) => workers.push(w.url()));
    await page.goto(origin + "/debug/elements/frame/stats");
    const { id, total } = await page.evaluate(async () => {
      const { rawDb } = await import("/src/lib/db/persistence.ts");
      const { toStoredOperation } = await import("/src/lib/sync/records.ts");
      const { reviewLogToReviewLogOperation } = await import("/src/lib/review/review.ts");
      const { sampleReviewLogs } = await import("/src/elements/stats-fixture.ts");
      const logs = sampleReviewLogs(730).map((log) =>
        reviewLogToReviewLogOperation(log, crypto.randomUUID(), log.duration),
      );
      await rawDb.reviewLogOperations.bulkPut(logs.map(toStoredOperation));
      return { id: logs[0].payload.id, total: logs.length };
    });
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        const request = original.apply(this, args);
        if (this.name === "reviewStats" || this.name === "reviewLogOperations") {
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
        .getByText(n.toLocaleString("en-US"), { exact: true })
        .waitFor({ timeout: 10000 });
    const reads = () =>
      page.evaluate(() =>
        performance
          .getEntriesByType("measure")
          .filter((entry) => ["reviewLogOperations", "reviewStats"].includes(entry.name))
          .map((entry) => [entry.name, (entry as PerformanceMeasure).detail, entry.duration]),
      );
    await page.goto(origin + "/stats");
    await shown(total);
    const cold = await reads();
    expect(cold.some(([name]) => name === "reviewLogOperations")).toBe(false);
    expect(workers.some((url) => url.includes("stats.worker"))).toBe(true);
    await page.reload();
    await shown(total);
    // Stop the worker at the network boundary so the previous snapshot
    // must remain visible while the undo is pending.
    const released = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    await page.context().route("**/stats.worker.ts*", async (route) => {
      requested.resolve();
      await released.promise;
      await route.continue();
    });
    await page.locator(".st-switch").getByText("Month", { exact: true }).tap();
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
    await requested.promise;
    try {
      await shown(total);
      expect(await page.locator("main [data-restore-frame],main .animate-spin").count()).toBe(0);
    } finally {
      released.resolve();
    }
    await shown(total - 1);
    expect(await page.locator(".st-switch [aria-pressed=true]").textContent()).toBe("Month");
    const warm = await reads();
    console.info("Stats getAll [store, rows, ms]", JSON.stringify({ cold, warm }));
    expect(warm.some(([name, count]) => name === "reviewStats" && count < total)).toBe(true);
    expect(warm.some(([name]) => name === "reviewLogOperations")).toBe(false);
    // Warm the data on Profile in a new document, before Stats has ever mounted.
    await page.goto(origin + "/profile");
    await page.waitForFunction(
      () => performance.getEntriesByName("reviewStats", "measure").length > 0,
    );
    await page.route("**/components/stats/history.tsx*", (route) => route.abort());
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector("main [data-restore-frame], main .animate-spin"))
          performance.mark("stats-placeholder");
      });
      observer.observe(document.body, { subtree: true, childList: true });
      document.addEventListener(
        "click",
        () => {
          performance.mark("open-stats");
          function checkFrame() {
            if (document.querySelector(".st-total strong")) {
              performance.mark("stats-ready");
              return;
            }
            if (!document.querySelector('main a[href="/stats"]'))
              performance.mark("stats-placeholder");
            requestAnimationFrame(checkFrame);
          }
          requestAnimationFrame(checkFrame);
        },
        { once: true, capture: true },
      );
    });
    await page.getByRole("link", { name: "Stats", exact: true }).tap();
    await shown(total - 1);
    await page.waitForFunction(() => performance.getEntriesByName("stats-ready").length > 0);
    const measure = await page.evaluate(() => ({
      placeholders: performance.getEntriesByName("stats-placeholder").length,
      elapsed: performance.measure("visible-stats", "open-stats", "stats-ready").duration,
    }));
    console.info("Profile click to first Stats frame", measure);
    expect(measure.placeholders).toBe(0);
    await page.getByText("Couldn’t load the detailed charts.").waitFor({ timeout: 5000 });
    await page.setViewportSize({ width: 768, height: 1024 });
    expect((await page.locator(".st-head").boundingBox())!.x).toBeGreaterThan(80);
    await page.getByRole("link", { name: "Profile" }).tap();
    await page.waitForURL(origin + "/profile");
    expect((await reads()).some(([name]) => name === "reviewLogOperations")).toBe(false);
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
    const { reviewLogToReviewLogOperation } = await import("/src/lib/review/review.ts");
    const { sampleReviewLogs } = await import("/src/elements/stats-fixture.ts");
    await rawDb.reviewLogOperations.bulkPut(
      sampleReviewLogs(90).map((log) =>
        toStoredOperation(reviewLogToReviewLogOperation(log, crypto.randomUUID(), log.duration)),
      ),
    );
  });
  await page.goto(`${origin}/stats`);
  await page.getByText("Review Activity", { exact: true }).waitFor();

  const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  expect(end).toBeGreaterThan(0);
  for (let y = 0; y <= end + 100; y += 100) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    expect({ y, covered: await coveredTabs(page) }).toEqual({ y, covered: [] });
  }

  // Scrolled to the end, the last card ends above the bar.
  const bar = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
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
    expect(await page.locator("html").getAttribute("data-empty-shown")).toBeNull();
    await first.tap();
    const viewer = page.getByRole("dialog");
    await viewer.waitFor({ timeout: 3000 });
    const original = await viewer.locator("img").getAttribute("src");
    expect(original).toStartWith("blob:");
    expect(original).not.toEqual(url);
    await viewer.getByRole("button", { name: "Zoom in", exact: true }).tap();
    expect(await viewer.textContent()).toContain("150%");
    await download(page, 3);
    await page.getByAltText("Sample 3").waitFor();
    expect(await viewer.locator("img").getAttribute("src")).toBe(original);
    expect(await viewer.textContent()).toContain("150%");
    await viewer.getByRole("button", { name: "Close", exact: true }).tap();
    await viewer.waitFor({ state: "detached" });
    await page.getByPlaceholder("Search images...").fill("unmatched");
    await page.getByText("No matching images").waitFor();
  } finally {
    await page.context().close();
  }
}, 20_000);

test("study week supports taps, scrubbing, keyboard dismissal and week navigation", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/debug/elements/frame/stats");
    await page.getByText("Review counts", { exact: true }).tap();
    const bars = page.getByRole("group", { name: "Reviews by day" }).getByRole("button");
    await bars.last().tap();
    expect(await bars.last().getAttribute("aria-pressed")).toBe("true");
    await page.getByText("Today", { exact: true }).waitFor();
    await bars.last().tap();
    await page.getByText("Last 7 days", { exact: true }).waitFor();
    const start = (await bars.first().boundingBox())!;
    const end = (await bars.nth(4).boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    for (const [type, x] of [
      ["touchStart", start.x + 10],
      ["touchMove", start.x + 24],
      ["touchMove", end.x + 10],
      ["touchEnd", 0],
    ] as const) {
      await cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y: start.y + 45 }],
      });
    }
    expect(await bars.nth(4).getAttribute("aria-pressed")).toBe("true");
    await bars.nth(4).press("Escape");
    expect(await bars.nth(4).getAttribute("aria-pressed")).toBe("false");
    const last = await bars.last().getAttribute("aria-label");
    await page
      .getByRole("region", { name: "Study activity" })
      .getByRole("button", { name: "Previous week" })
      .tap();
    expect(await bars.last().getAttribute("aria-label")).not.toBe(last);
    await page
      .getByRole("region", { name: "Study activity" })
      .getByRole("button", { name: "Next week" })
      .tap();
    expect(await bars.last().getAttribute("aria-label")).toBe(last);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await page.context().close();
  }
}, 30000);

test("review dots align with the menu and follow taps, keyboard and grading", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/debug/elements/frame/review");
    const sides = page.getByRole("group", { name: "Card side" });
    const question = sides.getByRole("button", { name: "Question" });
    const answer = sides.getByRole("button", { name: "Answer" });
    const selected = (name: string) => sides.getByRole("button", { name, pressed: true });
    await selected("Question").waitFor();
    const menu = await page.getByRole("button", { name: "Card actions" }).boundingBox();
    for (const button of [question, answer]) {
      const target = await button.boundingBox();
      const dot = await button.locator("span").boundingBox();
      expect(target!.width).toBeGreaterThanOrEqual(44);
      expect(target!.height).toBeGreaterThanOrEqual(44);
      expect(dot!.width).toBe(8);
      expect(dot!.y + dot!.height / 2).toBe(menu!.y + menu!.height / 2);
    }
    await answer.tap();
    await selected("Answer").waitFor({ timeout: 4000 });
    await question.tap();
    expect(await question.getAttribute("aria-pressed")).toBe("true");
    await question.blur();
    await page.keyboard.press("Space");
    expect(await answer.getAttribute("aria-pressed")).toBe("true");
    await page.keyboard.press("3");
    await selected("Question").waitFor({ timeout: 4000 });
  } finally {
    await page.context().close();
  }
}, 30000);

test("a native tab and a previous-protocol tab see each other's committed outbox changes", async () => {
  const page = await phone();
  const old = await page.context().newPage();
  try {
    await page.goto(origin + "/profile");
    await old.goto(origin + "/profile");
    const name = "mixed:" + origin + "/offline";
    await old.evaluate(async (name) => {
      const { SpacedDatabase } = await import("/src/lib/db/persistence.ts");
      const db = new SpacedDatabase(name);
      const connection = await db.open();
      const channel = new BroadcastChannel("x-storagemutated-1");
      const path = "idb://" + name + "/_sync_outbox/";
      const count = async () => {
        document.documentElement.dataset.pending = String(await db._sync_outbox.count());
      };
      channel.onmessage = ({ data }) => {
        if (data[path]) void count();
      };
      function put(key: string) {
        const tx = connection.transaction("_sync_outbox", "readwrite");
        tx.objectStore("_sync_outbox").put({ key });
        tx.oncomplete = () => {
          channel.postMessage({ [path]: { d: 1, from: key, to: key } });
          void count();
        };
      }
      put("before");
      document.addEventListener("legacy-edit", () => put("legacy"));
    }, name);
    await old.waitForFunction(() => document.documentElement.dataset.pending === "1");
    await page.evaluate(async (name) => {
      const { SpacedDatabase } = await import("/src/lib/db/persistence.ts");
      const { toStoredOperation } = await import("/src/lib/sync/records.ts");
      const db = new SpacedDatabase(name, () => [{ wallTimeMs: 100, counter: 0 }]);
      db.subscribe("_sync_outbox", async () => {
        document.documentElement.dataset.pending = String(await db._sync_outbox.count());
      });
      await db.save([
        toStoredOperation({
          type: "cardContent",
          payload: { cardId: "one", front: "A", back: "B" },
          timestamp: 100,
        }),
      ]);
    }, name);
    await old.waitForFunction(() => document.documentElement.dataset.pending === "2", undefined, {
      timeout: 5000,
    });
    await old.evaluate(() => document.dispatchEvent(new Event("legacy-edit")));
    await page.waitForFunction(() => document.documentElement.dataset.pending === "3", undefined, {
      timeout: 5000,
    });
    expect(await page.locator("html").getAttribute("data-pending")).toBe("3");
  } finally {
    await page.context().close();
  }
}, 20000);

test("pause survives a reload and resume restores due cards", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/profile");
    const id = await page.evaluate(async () => {
      const { rawDb } = await import("/src/lib/db/persistence.ts");
      const { toStoredOperation } = await import("/src/lib/sync/records.ts");
      const timestamp = Date.now();
      const id = "wb-ai-v1-" + crypto.randomUUID();
      const cardId = "wb-ai-v1-" + crypto.randomUUID();
      // Use the same permanent IDs as the Workbench CLI.
      const records = [
        {
          type: "deck",
          payload: { id, name: "AI / Storage", description: "Database internals", deleted: false },
        },
        {
          type: "card",
          payload: {
            id: cardId,
            createdAt: timestamp,
            due: new Date(timestamp),
            stability: 0,
            difficulty: 0,
            elapsed_days: 0,
            scheduled_days: 0,
            learning_steps: 0,
            reps: 0,
            lapses: 0,
            state: "New",
            last_review: null,
          },
        },
        {
          type: "cardContent",
          payload: { cardId, front: "What is a page?", back: "A storage unit" },
        },
        { type: "updateDeckCard", payload: { cardId, deckId: id, present: true } },
      ] as const;
      await rawDb.operations.bulkPut(
        records.map((record) => toStoredOperation({ ...record, timestamp })),
      );
      return id;
    });
    await page.goto(origin + "/decks/" + id);
    await page.getByRole("button", { name: "Pause reviews" }).tap();
    await page.getByText(/Reviews paused/).waitFor();
    await page.goto(origin + "/");
    await page.getByText(/done for now/).waitFor();
    await page.goto(origin + "/decks");
    await page.getByRole("link", { name: /AI \/ Storage.*Paused/ }).tap();
    await page.getByText(/AI-generated deck/).waitFor();
    await page.getByText("AI-generated", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Resume reviews" }).tap();
    await page.getByRole("button", { name: "Pause reviews" }).waitFor();
    await page.goto(origin + "/");
    await page.getByText("What is a page?").first().waitFor();
  } finally {
    await page.context().close();
  }
}, 30000);
test("year drill-down opens the right month and days, without horizontal overflow", async () => {
  const page = await phone();
  try {
    await page.goto(origin + "/debug/elements/frame/stats");
    await page.getByText("Review counts", { exact: true }).tap();
    const activity = page.getByRole("region", { name: "Study activity" });
    const button = (name: string) => activity.getByRole("button", { name, exact: true });
    await button("Year").tap();
    const months = activity.getByRole("group", { name: "Reviews by month" }).getByRole("button");
    expect(await months.count()).toBe(12);
    const previous = await page.evaluate(async () => {
      const { studyDayKey, addStudyMonths } = await import("/src/lib/study-day.ts");
      return addStudyMonths(studyDayKey(Date.now()).slice(0, 7) + "-01", -1);
    });
    if (previous.endsWith("-12-01")) await button("Previous year").tap();
    const active = months.nth(Number(previous.slice(5, 7)) - 1);
    const label = await active.getAttribute("aria-label");
    await active.tap();
    await button("View month").tap();
    expect(await button("Month").getAttribute("aria-pressed")).toBe("true");
    const days = activity.getByRole("group", { name: "Reviews by day" }).getByRole("button");
    expect(await days.count()).toBeGreaterThanOrEqual(28);
    expect(await days.first().getAttribute("aria-label")).toEndWith(previous);
    const sum = await days.evaluateAll((nodes) =>
      nodes.reduce((n, b) => n + parseInt(b.getAttribute("aria-label")!, 10), 0),
    );
    expect(sum).toBe(parseInt(label!, 10));
    await button("Next month").tap();
    await activity.locator('[aria-label="Reviews by day"] button:enabled').last().tap();
    await activity.getByText("Today", { exact: true }).waitFor();
    await button("Show month").tap();
    await button("Previous month").tap();
    await button("Next month").tap();
    expect(await button("Next month").isDisabled()).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await page.context().close();
  }
}, 30000);

test("study time scrubs, drills into months and respects reduced motion", async () => {
  const page = await phone();
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(origin + "/debug/elements/frame/stats?state=year");
    const btn = (name: string) => page.getByRole("button", { name, exact: true });
    const bars = page.getByRole("group", { name: "Time by day" }).getByRole("button");
    const total = () => page.locator(".st-total strong").textContent();
    await bars.first().waitFor();
    expect(await total()).toBe("2h14m");
    await bars.first().tap();
    expect(await total()).toBe("18m");
    await bars.first().press("ArrowRight");
    expect(await total()).toBe("22m");
    await bars.nth(1).press("Escape");
    expect(await total()).toBe("2h14m");
    const cdp = await page.context().newCDPSession(page);
    const a = (await bars.first().boundingBox())!;
    const b = (await bars.nth(3).boundingBox())!;
    for (const [type, x] of [
      ["touchStart", a.x + 10],
      ["touchMove", a.x + 25],
      ["touchMove", b.x + 10],
      ["touchEnd", 0],
    ] as const) {
      await cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y: a.y + 50 }],
      });
    }
    expect(await total()).toBe("34m");
    await btn("Year").tap();
    const previous = await page.evaluate(async () => {
      const { studyDayKey, addStudyMonths } = await import("/src/lib/study-day.ts");
      return addStudyMonths(studyDayKey(Date.now()).slice(0, 7) + "-01", -1);
    });
    if (previous.endsWith("-12-01")) await btn("Previous year").tap();
    await page
      .locator(".st-Year button")
      .nth(Number(previous.slice(5, 7)) - 1)
      .tap();
    const priorTime = await total();
    await btn("Explore month").tap();
    expect(await total()).toBe(priorTime);
    const priorDate = new Date(previous + "T12:00:00");
    expect(await page.locator(".st-nav").textContent()).toContain(
      priorDate.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    );
    expect(await btn("Month").getAttribute("aria-pressed")).toBe("true");
    await page.locator(".st-tile").last().tap();
    await page.getByText(/seeing cards for the first time/).waitFor();
    expect(
      await page
        .locator(".st-icon .st-play")
        .first()
        .evaluate((e) => getComputedStyle(e).animationName),
    ).toBe("none");
    await page.setViewportSize({ width: 320, height: 680 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await page.context().close();
  }
}, 25000);
