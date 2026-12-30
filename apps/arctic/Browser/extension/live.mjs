// Run from the workbench root under the heavy lock. Uses a public article,
// a throwaway Chromium profile and a copy of the built extension.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { api, web, stack } from "./local.mjs";

const { folder, close } = await stack("https://go.dev/*");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: ["--disable-extensions-except=" + folder, "--load-extension=" + folder],
});
try {
  const site = context.pages()[0];
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const publisher = "https://go.dev/blog/slices-intro";
  const signup = await context.request.post(api + "/api/auth/sign-up/email", {
    headers: { Origin: web },
    data: {
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
      name: "Test reader",
    },
  });
  assert.equal(signup.status(), 200);
  const userId = (await signup.json()).user.id;
  await site.goto(web + "/shelf");
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["connect.js"] });
  });
  await site.getByText("Connected to Arctic").waitFor({ timeout: 12000 });
  const requests = [];
  context.on("request", (request) => {
    if (request.url().split("?")[0] === publisher) requests.push(request.resourceType());
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === "https://go.dev" ||
    route.request().url().startsWith("chrome-extension:")
      ? route.continue()
      : route.abort(),
  );
  site.on("pageerror", (e) => console.error(e.message));
  site.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 130));
  });
  await site.goto(publisher + "?utm_source=feed");
  // This sentence exists only in the rendered tab, never in the HTTP response.
  const sentinel = "This paragraph was added to the local tab after navigation.";
  await site.evaluate((text) => {
    const p = document.createElement("p");
    p.textContent = text;
    document.querySelector("article p, main p").after(p);
    // The Go diagrams normally have empty alt text. Give one a description
    // in this tab only and verify it survives without a second image load.
    document.querySelector('img[src$="slice-struct.png"]').alt =
      "A slice points to an underlying array.";
  }, sentinel);
  const activate = () =>
    worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page.js"] });
    });
  async function target(selector) {
    return worker.evaluate(async (s) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [s],
        func: (sel) => {
          const host = document.querySelector("arctic-tools");
          const el = host && chrome.dom.openOrClosedShadowRoot(host).querySelector(sel);
          return el?.getBoundingClientRect().toJSON();
        },
      });
      return r.result;
    }, selector);
  }
  async function expectTarget(selector) {
    for (let i = 0; i < 60; i++) {
      const rect = await target(selector);
      if (rect) return rect;
      await site.waitForTimeout(100);
    }
    throw Error("Missing " + selector);
  }
  async function click(selector) {
    const r = await expectTarget(selector);
    await site.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  }
  const records = () =>
    worker.evaluate(async (uid) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("arctic:" + uid);
        req.onsuccess = () => resolve(req.result);
        req.onerror = reject;
      });
      const tx = db.transaction(["records", "outbox"]);
      const rows = await Promise.all(
        ["records", "outbox"].map(
          (store) =>
            new Promise((resolve, reject) => {
              const req = tx.objectStore(store).getAll();
              req.onsuccess = () => resolve(req.result);
              req.onerror = reject;
            }),
        ),
      );
      db.close();
      const merged = new Map(rows.flat().map((row) => [row.ns + "/" + row.key, row]));
      return [...merged.values()].map(({ key, ns, value }) => ({
        key,
        ns,
        data: JSON.parse(value),
      }));
    }, userId);
  const badge = () =>
    worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return chrome.action.getBadgeText({ tabId: tab.id });
    });
  assert.equal(await badge(), "");
  await activate();
  await expectTarget(".badge");
  assert.equal(await badge(), "✓");
  await activate();
  assert(!(await target(".study-menu")));
  await click(".badge");
  await expectTarget('[aria-label="Arctic view"]');
  await site.waitForTimeout(200);

  await site.keyboard.press("Escape");
  assert(!(await target(".study-menu")));
  assert.equal((await records()).filter((r) => r.ns === "arctic-content").length, 1);
  await site.addStyleTag({
    content: "button {display:none !important} arctic-tools {display:none !important}",
  });
  const select = () =>
    site.evaluate(() => {
      const paragraph = [...document.querySelectorAll("main p,article p")].find((p) =>
        p.textContent.includes("An array variable denotes"),
      );
      paragraph.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
  await select();
  await click('[aria-label="Highlight yellow"]');
  await expectTarget(".arctic-stroke");
  await select();
  await click('[aria-label="Highlight sage"]');
  await site.waitForTimeout(1850);
  await site.mouse.move(190, 450);
  await site.waitForTimeout(3800);
  await click(".badge");
  await click('[aria-label="Highlights"]');
  await expectTarget(".decision-quote");

  await click(".decision-quote");
  await site.waitForTimeout(600);
  await click(".badge");
  const y = await site.evaluate(() => scrollY);
  await click('[aria-label="Arctic view"]');
  await site.waitForTimeout(1400);
  const reader = site.frames().find((f) => f.url().includes("reader.html#"));
  assert(reader);
  await reader.locator(".prose").waitFor({ timeout: 2500 });
  const check = async () =>
    reader.evaluate(() => {
      const paragraph = [...document.querySelectorAll(".prose p")].find((p) =>
        p.textContent.includes("An array variable denotes"),
      );
      return {
        scroll: scrollY,
        top: paragraph.getBoundingClientRect().top,
        strokes: document.querySelectorAll(".arctic-stroke").length,
      };
    });
  await reader.waitForTimeout(700);
  const prose = reader.locator(".study-sheet .prose");
  assert((await prose.innerText()).includes(sentinel));
  assert((await prose.innerText()).includes("A slice points to an underlying array."));
  assert.equal(await prose.locator("img").count(), 0);
  assert.equal(
    await reader.locator(".study-sheet > h1").innerText(),
    "Go Slices: usage and internals",
  );
  assert.equal(
    await prose
      .getByRole("heading", { name: "Go Slices: usage and internals", exact: true })
      .count(),
    0,
  );
  assert.equal(await prose.getByRole("heading", { name: "Introduction", exact: true }).count(), 1);
  assert.deepEqual(requests, ["document"]);
  const main = reader.locator(".type-study");
  assert.equal(await main.getAttribute("data-edition"), "Daily");
  assert.equal(
    await reader.locator(".prose").evaluate((p) => getComputedStyle(p).fontSize),
    "17px",
  );
  const opening = await check();
  assert(
    opening.scroll > 0 &&
      opening.top > 0 &&
      opening.top < site.viewportSize().height &&
      opening.strokes > 0,
    JSON.stringify(opening),
  );
  await reader.evaluate(() => scrollBy(0, -20));
  await site.waitForTimeout(350);
  await reader.getByRole("button", { name: "Typography" }).click({ timeout: 2600 });
  await reader.getByRole("button", { name: "Themes", exact: true }).click({ timeout: 2600 });
  await reader.locator(".theme-grid button").nth(3).click({ timeout: 2600 });
  assert.equal(await main.getAttribute("data-edition"), "Folio");
  assert.equal(
    await reader.locator(".prose").evaluate((p) => getComputedStyle(p).fontSize),
    "21px",
  );
  await site.keyboard.press("Escape");
  await reader.locator(".study-menu").waitFor({ state: "detached", timeout: 2600 });
  assert(!reader.isDetached());
  const themed = await check();
  assert(themed.top > 0 && themed.top < site.viewportSize().height && themed.strokes > 0);
  await reader.evaluate(() => scrollBy(0, 250));
  await site.waitForTimeout(430);
  await site.keyboard.press("Escape");
  await site.waitForTimeout(850);
  assert(reader.isDetached());
  assert.equal(await site.evaluate(() => scrollY), y);
  const rows = await records();
  const marks = rows.filter((item) => item.ns === "arctic-annotations");
  assert.equal(marks.length, 1);
  assert.equal(marks[0].data.articleURL, publisher);
  assert.equal(marks[0].data.colour, "sage");
  assert(rows.some((item) => item.key.startsWith("session/position/") && item.data.progress > 0));
  assert(rows.some((item) => item.ns === "arctic-reading" && item.data.seconds >= 1));

  await click(".badge");
  await click('[aria-label="Arctic view"]');
  const reopened = await site
    .waitForEvent("framenavigated", {
      predicate: (f) => f.url().includes("reader.html#"),
      timeout: 4000,
    })
    .catch(() => site.frames().find((f) => f.url().includes("reader.html#")));
  assert(reopened);
  await reopened.locator('.type-study[data-edition="Folio"] .prose').waitFor({ timeout: 3000 });
  await reopened.getByRole("button", { name: "Original", exact: true }).click({ timeout: 3000 });
  await site.waitForTimeout(500);
  assert(reopened.isDetached());
  assert.equal(await site.evaluate(() => scrollY), y);
  assert.deepEqual(requests, ["document"]);
  console.log("Live DOM marker retained. Publisher requests through two Study opens:", requests);
  await site.bringToFront();
  await site.goto(publisher);
  assert.equal(await badge(), "");
  await activate();
  await expectTarget(".arctic-stroke");
  console.log("Saved, recoloured, opened and restored", publisher, opening);
} finally {
  await context.close();
  await close();
}
