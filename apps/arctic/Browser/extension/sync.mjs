// Real extension, isolated browser and API, synthetic publisher and accounts.
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { api, web, stack } from "./local.mjs";
const { folder, close } = await stack("http://news.localhost/*");
const article = "http://news.localhost:49173/on-the-ice";
const profile = mkdtempSync(join(tmpdir(), "arctic-sync-"));
const dir = process.env.ARCTIC_CAPTURE;
let ctx,
  sw,
  page,
  docs = 0;
const launch = async () => {
  ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: null,
    // The real window also needs to contain the emulated viewport. Chromium
    // routes clicks outside its surface to the parent of a cross-origin iframe.
    args: [
      "--window-size=1400,1000",
      "--disable-extensions-except=" + folder,
      "--load-extension=" + folder,
    ],
    ...(dir ? { recordVideo: { dir, size: { width: 1232, height: 796 } } } : {}),
  });
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));

  page = ctx.pages()[0];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => console.log("pageerror", e.message.slice(0, 100)));
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === web || u.origin === api || u.protocol === "chrome-extension:")
      return route.continue();
    if (u.hostname !== "news.localhost" || route.request().resourceType() !== "document")
      return route.abort();
    ++docs;
    if (u.pathname === "/empty")
      return route.fulfill({ contentType: "text/html", body: "<title>Index</title><body></body>" });
    return route.fulfill({
      contentType: "text/html",
      path: fileURLToPath(new URL("./article.html", import.meta.url)),
    });
  });
};
const wait = (ms) => page.waitForTimeout(ms);
const poll = async (fn, hint) => {
  for (let i = 0; i < 90; i++) {
    const v = await fn();
    if (v) return v;
    await wait(150);
  }
  throw Error("timeout " + hint);
};
const activate = async (file = "page.js") =>
  sw.evaluate(async (file) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
  }, file);
const rect = (sel) =>
  sw.evaluate(async (sel) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (s) => {
        const host = document.querySelector("arctic-tools");
        const root = host && chrome.dom.openOrClosedShadowRoot(host);
        return (
          root?.querySelector(s)?.getBoundingClientRect().toJSON() ||
          root?.querySelector(".save-error")?.innerText
        );
      },
      args: [sel],
    });
    return r.result;
  }, sel);
const target = (sel) =>
  poll(async () => {
    const r = await rect(sel);
    if (typeof r === "string") throw Error(r);
    return r;
  }, sel);
const click = async (sel) => {
  const r = await target(sel);
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
};
const badgeText = () =>
  sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return chrome.action.getBadgeText({ tabId: tab.id });
  });
const removed = async () => {
  await poll(async () => !(await rect(".badge")) && (await badgeText()) === "", "badge cleared");
  assert(!(await rect(".arctic-stroke")));
};
const headers = { Origin: web };
async function auth(user) {
  const res = await ctx.request.post(api + "/api/auth/" + (user ? "sign-up/email" : "sign-out"), {
    headers,
    data: user
      ? {
          name: "Test reader",
          email: crypto.randomUUID() + "@example.test",
          password: crypto.randomUUID(),
        }
      : {},
  });
  assert.equal(res.status(), 200);
  if (user) return (await res.json()).user.id;
}
async function connect() {
  await page.goto(web + "/shelf");
  await page.locator(".shelf-main").waitFor();
  await activate("connect.js");
  const status = page
    .locator("[data-arctic-connect] .toast")
    .filter({ hasText: "Connected to Arctic" });
  await status.waitFor({ timeout: 12000 });
  const message = await status.innerText();
  console.log("handshake:", message);
  assert.equal(message, "Connected to Arctic");
}
async function open(slug = "") {
  await page.goto(article + slug + "?utm_source=demo");
  await page.evaluate(() => {
    document.querySelector("article p:nth-of-type(2)").innerText =
      "By Friday a ribbon of water ran the length of the valley. Ice that had held all winter began to move.";
  });
  if (!dir && !slug) {
    await page.evaluate(() => {
      const article = document.querySelector("article");
      article.insertAdjacentHTML(
        "beforeend",
        `<p>By the time we reached <button type="button" value="Unsent value">North Cape</button>, it was dark and we were out of film.</p>
        <p>We kept the camp marked in <a href="/atlas">the coastal atlas</a>.</p>
        <section contenteditable><p><em>Unsent comment</em></p></section>
        <p contenteditable="plaintext-only">Unsent memo</p>
        <p role="textbox">Unsent reply</p>
        <p role="textbox searchbox">Unsent mirrored draft</p>
        <p role=" SEARCHBOX ">Unsent query</p>
        <label for="memo">Unsent label</label>
        <input value="Unsent value"><textarea id="memo">Unsent message</textarea>`,
      );
    });
    await page.locator("article em").last().click();
    await page.keyboard.type("Private draft ");
    await page.evaluate(() => scrollTo(0, 0));
  }
  await wait(550);
  await activate();
  await target(".badge");
}
const scope = async (ns) =>
  JSON.stringify(
    await (await ctx.request.get(api + "/api/apps/" + ns + "/sync/v3/state", { headers })).json(),
  );
async function rows(ns) {
  const res = await ctx.request.get(
    api + "/api/apps/" + ns + "/sync/v3/pull?cursor=0&excludeOwnDevice=false&limit=500",
    { headers: { ...headers, "X-Sync-Scope": await scope(ns), "X-Device-ID": "qa" } },
  );
  assert.equal(res.status(), 200);
  return (await res.json()).records.filter((r) => !r.isDeleted);
}
const wake = () => sw.evaluate(() => chrome.runtime.sendMessage({ target: "store", op: "wake" }));
try {
  await launch();
  const user = await auth(true);
  if (!dir) {
    await page.goto(article);
    await activate();
    const next = ctx.waitForEvent("page");
    await click(".connect-action");
    const shelf = await next;
    await shelf
      .getByText("Connected. Return to the article and click Arctic to save.")
      .waitFor({ timeout: 12000 });
    await shelf.close();
    await page.bringToFront();
    assert.equal((await rows("arctic")).length, 0);
    await page.goto("http://news.localhost:49173/empty");
    await activate();
    await target(".save-error");
    assert.equal((await rows("arctic")).length, 0);
    assert.equal((await rows("arctic-content")).length, 0);
    docs = 0;
  } else {
    await connect();
    await wait(1900);
  }
  await open();
  if (!dir) {
    await wait(450);
    await click(".wb-toast-action");
    await removed();
    await wake();
    assert.equal((await rows("arctic")).length, 0);
    assert.equal((await rows("arctic-content")).length, 0);
    // The toolbar can save again on this same page, without reloading it.
    const accepted = await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return chrome.tabs.sendMessage(tab.id, { target: "arctic-view" }, { frameId: 0 });
    });
    assert.equal(accepted, false);
    await activate();
    await target(".badge");
    assert.equal(await badgeText(), "✓");
    console.log("New save undone and saved again in the same tab");
  }
  await wait(650);
  await page
    .locator("article p")
    .nth(1)
    .evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
  await wait(570);
  assert(!(await rect('[aria-label="Note"]')));
  await click('[aria-label="Highlight yellow"]');
  await target(".arctic-stroke");
  await wait(1000);
  if (!dir) {
    // A late publisher update can invalidate a selection after the bar opens.
    await page
      .locator("article p")
      .first()
      .evaluate((p) => getSelection().selectAllChildren(p));
    await target('[aria-label="Highlight yellow"]');
    await page.evaluate(() =>
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })),
    );
    assert(await page.evaluate(() => !getSelection().isCollapsed));
    const late = "The ice report arrived after publication.";
    await page.evaluate((text) => {
      const node = document.createElement("p");
      node.textContent = text;
      document.querySelector("article p").after(node);
      getSelection().selectAllChildren(node);
    }, late);
    await page.keyboard.press("h");
    await target(".passage-row [role=status]");
    assert(!(await rect('[aria-label="Highlight yellow"]')));
    assert(!(await rect('[aria-label="Note"]')));
    await target('[aria-label="Copy"]');
    assert.equal(await page.evaluate(() => getSelection().toString()), late);
    await page.keyboard.press("h");
    assert.equal(await page.evaluate(() => getSelection().toString()), late);
    await page.evaluate(() => getSelection().removeAllRanges());
    assert.match(await page.locator("article [contenteditable] em").innerText(), /Private draft/);
    await page
      .locator("article [contenteditable]")
      .first()
      .evaluate((node) => {
        node.insertAdjacentHTML("afterend", '<div style="height:100vh"></div>');
        node.scrollIntoView();
        scrollBy(0, -60);
      });
    await poll(async () => {
      const positions = (await rows("arctic-reading")).filter((r) =>
        r.key.startsWith("session/position/"),
      );
      return positions.some((r) => {
        const position = JSON.parse(r.value);
        return position.progress > 0 && !position.anchor;
      });
    }, "fractional checkpoint without the draft");
    await page.evaluate(() => scrollTo(0, 0));
    await wait(400);
  }
  await page.mouse.wheel(0, 274);
  await wait(600);
  await click(".badge");
  await wait(620);
  await click('[aria-label="Arctic view"]');
  const frame = await poll(
    () => page.frames().find((f) => f.url().includes("reader.html#")),
    "frame",
  );
  const prose = frame.locator(".study-sheet .prose");
  await prose.waitFor();
  assert((await prose.innerText()).includes("Ice that had held all winter"));
  if (!dir) {
    const position = () =>
      sw.evaluate(
        async (url) =>
          (await chrome.runtime.sendMessage({ target: "store", url, request: { op: "read" } }))
            .value.position,
        article,
      );
    const beforeFind = await position();
    await frame.getByRole("button", { name: "Find in article" }).click();
    const input = frame.getByRole("searchbox", { name: "Find in article" });
    await input.fill("logbook");
    await frame.locator(".article-find").getByText("1 / 1").waitFor();
    await wait(450);
    assert.deepEqual(await position(), beforeFind);
    await input.press("Escape");
    await input.waitFor({ state: "hidden" });
    await prose.waitFor();
  }
  if (!dir) {
    const menu = frame.getByRole("button", { name: "Article actions" });
    const action = (name) => frame.getByRole("button", { name, exact: true });
    const decision = async (status) =>
      poll(async () => {
        const state = (await rows("arctic-reading")).find((r) =>
          r.key.startsWith("session/decision/"),
        );
        const link = (await rows("arctic")).find((r) => r.key.startsWith("library/"));
        return (
          link &&
          !!JSON.parse(link.value).archived === !!status &&
          (state && JSON.parse(state.value).outcome) === status
        );
      }, "decision " + status);
    const queued = () =>
      rows("arctic-reading").then((rs) => rs.find((r) => r.key.startsWith("session/queue/")));
    await frame.evaluate(() => scrollTo(0, 0));
    await page.mouse.move(560, 20);
    await menu.click();
    await action("Add to queue").click();
    const previous = await poll(queued, "queued");
    await action("Favourite").click();
    await poll(
      async () =>
        (await rows("arctic")).some(
          (r) => r.key.startsWith("library/") && JSON.parse(r.value).favourite,
        ),
      "favourite",
    );
    await action("Didn’t finish").click();
    await decision("dnf");
    assert(!(await queued()));
    await action("Undo").click();
    await decision(undefined);
    assert.equal((await poll(queued, "undo restores original queue slot")).value, previous.value);
    await action("Finish").click();
    await decision("finished");
    assert(!(await queued()));
    await action("Undo").click();
    await decision(undefined);
    await frame.evaluate(() => scrollTo(0, 330));
    console.log("Queue, favourite, DNF, Finish and Undo reached the server");
  }
  await wait(1200);
  await page.keyboard.press("Escape");
  await wait(450);
  if (!dir) {
    await poll(() => Promise.resolve(frame.isDetached()), "original");
    // The second invocation takes the extension's already-active tab path.
    const accepted = await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return chrome.tabs.sendMessage(tab.id, { target: "arctic-view" }, { frameId: 0 });
    });
    assert.equal(accepted, true);
    const study = await poll(
      () => page.frames().find((f) => f.url().includes("reader.html#")),
      "second press",
    );
    await study.locator(".study-sheet .prose").waitFor();
    await wait(400);
    await study.getByRole("button", { name: "Article actions" }).click();
    await study.getByRole("button", { name: "Remove from library" }).click();
    await poll(() => Promise.resolve(study.isDetached()), "back after removal");
    await removed();
    await wait(450);
    await click(".wb-toast-action");
    await target(".arctic-stroke");
    assert.equal(await badgeText(), "✓");
    console.log("Arctic view removal returned to the original and Undo restored highlights");
    console.log("Repeat press opened Arctic view without a second save");
  }
  assert.equal(docs, 1);
  const copies = await poll(async () => {
    const r = await rows("arctic-content");
    return r.length && r;
  }, "file");
  assert.equal(copies.length, 1);
  const { file } = JSON.parse(copies[0].value);
  const fileScope = await scope("arctic-content");
  const read = await ctx.request.get(api + "/api/apps/arctic-content/files/" + file, {
    headers: { ...headers, "X-Sync-Scope": fileScope },
  });
  const saved = await read.text();
  assert(saved.includes("Ice that had held all winter"));
  if (!dir) {
    assert.doesNotMatch(saved, /Unsent|Private draft|after publication/);
    assert(saved.includes("/atlas"));
    assert(saved.includes("By the time we reached North Cape, it was dark"));
    assert.doesNotMatch(JSON.stringify(await rows("arctic-annotations")), /Unsent|Private draft/);
  }
  await poll(async () => (await rows("arctic-annotations")).length === 1, "saved mark");
  await poll(
    async () => (await rows("arctic-reading")).some((r) => r.key.startsWith("session/position/")),
    "position",
  );
  const labels = await (
    await ctx.request.get(api + "/api/apps/arctic/devices", { headers })
  ).json();
  assert(labels.devices.some((d) => d.deviceName === "Chrome extension"));
  console.log(
    "sync: one document, loaded DOM in remote file, extension device, highlight and position",
  );
  await page.goto(web + "/shelf");
  await page.locator(".shelf-resume").first().waitFor();
  await wait(850);
  await page.locator(".shelf-resume").first().click();
  const synced = page.locator(".study-sheet .prose");
  await synced.waitFor();
  assert((await synced.innerText()).includes("Ice that had held all winter"));
  await page.locator(".passage-ink .arctic-ink").first().waitFor({ state: "visible" });
  await wait(1100);
  if (dir) await page.screenshot({ path: dir + "/library.png" });
  if (dir) console.log("video", await page.video().path());
  if (!dir) {
    await page.goto(web + "/shelf");
    await page.locator(".shelf-find input").fill('"Ice that had held all winter"');
    await page.getByRole("button", { name: "Search inside all articles" }).click();
    await page.locator(".shelf-row mark").first().waitFor();
    console.log("web full-text search found the extension-only sentence");
    await open();
    await target(".arctic-stroke");
    await wake();
    const before = await rows("arctic");
    assert.equal(before.filter((r) => r.key.startsWith("library/")).length, 1);
    assert(!(await rect(".wb-toast-action")), "No Save Undo for an existing article");
    await click(".badge");
    await click(".remove-article");
    await removed();
    await wake();
    assert.equal((await rows("arctic")).length, 0);
    assert.equal((await rows("arctic-content")).length, 0);
    const [annotation] = await rows("arctic-annotations");
    // A second tab joined before removal and flushes its draft afterwards.
    await sw.evaluate(
      async ({ url, id }) => {
        const send = (request, lease) =>
          chrome.runtime.sendMessage({ target: "store", url, request, lease });
        const { lease } = await send({ op: "read" });
        const reply = await send(
          { op: "edit", id, previousNote: "", fields: { note: "Unfinished draft" } },
          lease,
        );
        if (reply.error) throw Error(reply.error);
      },
      { url: article, id: annotation.key.slice("annotation/".length) },
    );
    await wait(450);
    await click(".wb-toast-action");
    await target(".arctic-stroke");
    await wake();
    const restored = await sw.evaluate(
      async (url) =>
        (
          await chrome.runtime.sendMessage({
            target: "store",
            url,
            request: { op: "read" },
          })
        ).value,
      article,
    );
    assert.equal(restored.shelf.kept, true);
    assert.equal(restored.shelf.queuePosition, 1);
    assert.equal(restored.marks.length, 1);
    assert.equal(restored.marks[0].note, "Unfinished draft");
    assert.equal((await rows("arctic-content")).length, 1);
    assert.deepEqual(
      (await rows("arctic")).map((r) => r.value).sort(),
      before.map((r) => r.value).sort(),
    );
    console.log(
      "Existing save had no Save Undo. Remove and Undo synced the queue, favourite, content and highlights.",
    );
    await sw.evaluate(async (url) => {
      const message = (request, lease) =>
        chrome.runtime.sendMessage({ target: "store", url, request, lease });
      const { lease, value } = await message({ op: "read" });
      const id = value.marks[0].id;
      const edit = (previousNote, fields) =>
        message({ op: "edit", id, previousNote, fields }, lease);
      const updates = await Promise.all([
        edit("Unfinished draft", { note: "draft" }),
        edit("draft", { note: "finished" }),
        edit("", { colour: "sage" }),
      ]);
      if (updates.some((r) => r.error) || updates[2].value.marks[0].note !== "finished")
        throw Error("A queued edit erased the note");
      if (!(await edit("", { note: "stale" })).error)
        throw Error("A stale editor overwrote the note");
      if (!(await edit("", { deletedAt: Date.now() })).error)
        throw Error("A stale delete removed the note");
    }, article);
    // Deliver competing tab updates to the same serialized extension store.
    const checkpoints = await sw.evaluate(async (url) => {
      const send = (request, lease) =>
        chrome.runtime.sendMessage({ target: "store", url, request, lease });
      const { lease, value } = await send({ op: "read" });
      const savedAt = Math.max(value.position.savedAt, Date.now()) + 60_000;
      const observed = [];
      for (const change of [
        { savedAt, progress: 0.8 },
        { savedAt, progress: 0.1 },
        { savedAt: savedAt - 1, progress: 0.4 },
        { savedAt: undefined },
        { savedAt: savedAt + 0.5 },
        { savedAt: savedAt + 1, progress: 2 },
        { savedAt: Date.now() + 60 * 60_000 },
        { savedAt: savedAt + 2, progress: 0.2 },
      ]) {
        const position = { ...value.position, ...change };
        const reply = await send({ op: "position", position }, lease);
        if (reply.error) throw Error(reply.error);
        observed.push((await send({ op: "read" })).value.position?.progress);
      }
      return observed;
    }, article);
    assert.deepEqual(checkpoints, [0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.2]);
    console.log("position ties, stale and invalid writes ignored; newer backward move accepted");
    const checkpoint = async () => {
      const row = (await rows("arctic-reading")).find((r) => r.key.startsWith("session/position/"));
      return row && JSON.parse(row.value);
    };
    const skewed = await poll(async () => {
      const current = await checkpoint();
      return current?.progress === 0.2 && current.savedAt > Date.now() && current;
    }, "one-minute clock drift");
    await open();
    await wait(550);
    assert.deepEqual(await checkpoint(), skewed);
    await page.mouse.wheel(0, 96);
    await poll(async () => (await checkpoint())?.savedAt > skewed.savedAt, "scroll after restore");
    console.log("restoring left the future checkpoint alone; a new scroll superseded it");
    await ctx.setOffline(true);
    await open("-offline");
    await wait(850);
    await open("-offline");
    await wait(650);
    const local = await sw.evaluate(async (uid) => {
      const db = await new Promise((ok, err) => {
        const req = indexedDB.open("arctic:" + uid);
        req.onsuccess = () => ok(req.result);
        req.onerror = err;
      });
      const result = await new Promise((ok, err) => {
        const req = db.transaction("outbox").objectStore("outbox").getAll();
        req.onsuccess = () => ok(req.result);
        req.onerror = err;
      });
      db.close();
      return result.map((r) => r.key.split("/")[0]);
    }, user);
    console.log("offline outbox", local);
    assert.equal(local.filter((x) => x === "library").length, 1);
    assert.equal(local.filter((x) => x === "content").length, 1);
    await ctx.close();
    await launch();
    await poll(
      async () => (await rows("arctic-content")).length === 2,
      "offline copy upload after restart",
    );
    await open("-offline");
    console.log("restarted with queued copy, uploaded without a publisher tab");
    const stale = await sw.evaluate(
      async (url) => chrome.runtime.sendMessage({ target: "store", url, request: { op: "read" } }),
      article,
    );
    const old = await scope("arctic");
    await click(".badge");
    await click('[aria-label="Arctic view"]');
    await poll(
      () => page.frames().find((f) => f.url().includes("reader.html#")),
      "reader before logout",
    );
    const former = page;
    page = await ctx.newPage();
    await page.goto(web + "/shelf");
    await page.getByRole("button", { name: "Settings" }).first().click();
    await page.getByText("Sign out", { exact: true }).last().click();
    await former.locator("arctic-tools").waitFor({ state: "detached", timeout: 3000 });
    assert.equal(former.frames().length, 1);
    await page.waitForURL(web + "/");

    console.log("sign out removed controls");
    const b = await auth(true);
    assert.notEqual(b, user);
    const scoped = await ctx.request.get(api + "/api/apps/arctic-content/files/" + file, {
      headers: { ...headers, "X-Sync-Scope": fileScope },
    });
    assert.equal(scoped.status(), 409);
    const push = await ctx.request.post(api + "/api/apps/arctic/sync/v3/push", {
      headers: { ...headers, "X-Sync-Scope": old },
      data: { changes: [] },
    });
    assert.equal(push.status(), 409);
    await page.evaluate(() => localStorage.clear());
    await connect();
    const blocked = await sw.evaluate(
      async ({ url, lease }) =>
        chrome.runtime.sendMessage({ target: "store", lease, url, request: { op: "read" } }),
      { url: article, lease: stale.lease },
    );
    assert(blocked.error);
    assert.equal((await rows("arctic")).length, 0);
    await open();
    assert(!(await rect(".arctic-stroke")));
    await poll(async () => (await rows("arctic-content")).length === 1, "B save");
    assert.equal((await rows("arctic-annotations")).length, 0);
    // Seed a link-only article archived by another device. Adding a copy
    // cannot replace its title, tags or library state with publisher defaults.
    const url = article + "-archived";
    const id = createHash("sha256").update(url).digest("hex");
    const archived = [
      {
        key: "article/" + id,
        value: JSON.stringify({ url, title: "Saved on another device", subtitle: "" }),
      },
      {
        key: "library/" + id,
        value: JSON.stringify({
          url,
          archived: true,
          read: true,
          saved: true,
          savedAt: (Date.now() - 978307200000) / 1000,
        }),
      },
    ];
    const visited = article + "-visited";
    const historyKey = "library/" + createHash("sha256").update(visited).digest("hex");
    const history = {
      key: historyKey,
      value: JSON.stringify({ url: visited, saved: false, read: true, lastVisitedAt: 700000000 }),
    };
    const visitedMetadata = {
      key: historyKey.replace("library/", "article/"),
      value: JSON.stringify({ url: visited, title: "On the phone", subtitle: "" }),
    };
    // Other Chrome installs also save never-before-seen items at clock zero.
    const peerURL = article + "-peer";
    const peer = archived.map((row) => ({
      key: row.key.replace(id, createHash("sha256").update(peerURL).digest("hex")),
      value: row.value.replace(url, peerURL),
    }));
    const favouriteURL = article + "-favourite";
    const unseen = archived.map((row) => ({
      key: row.key.replace(id, createHash("sha256").update(favouriteURL).digest("hex")),
      value: row.value.replace(url, favouriteURL),
    }));
    const seed = await ctx.request.post(api + "/api/apps/arctic/sync/v3/push", {
      headers: { ...headers, "X-Device-ID": "iphone", "X-Sync-Scope": await scope("arctic") },
      data: {
        changes: [...archived, history, visitedMetadata, ...peer, ...unseen].map((row) => ({
          ...row,
          schemaVersion: 1,
          isDeleted: false,
          hlc: { wallTimeMs: peer.includes(row) ? 0 : Date.now(), counter: 0 },
        })),
      },
    });
    assert.equal(seed.status(), 200);
    // The extension missed the phone save and encounters the URL offline.
    await ctx.setOffline(true);
    await open("-archived");
    await wait(450);
    await click(".wb-toast-action");
    await removed();
    await open("-peer");
    await wait(480);
    await click(".wb-toast-action");
    await removed();
    await open("-favourite");
    await sw.evaluate(async (url) => {
      const send = (request, lease) =>
        chrome.runtime.sendMessage({ target: "store", url, request, lease });
      const { lease } = await send({ op: "read" });
      const edited = await send({ op: "favourite", kept: true }, lease);
      if (!edited.value?.shelf.kept) throw Error("Offline favourite failed");
    }, favouriteURL);
    await open("-visited");
    await ctx.setOffline(false);
    await wake();
    await poll(
      async () => (await rows("arctic-content")).length === 3,
      "offline cancellation left the remote archive intact",
    );
    await wake();
    const all = await rows("arctic");
    for (const row of [...archived, ...peer])
      assert.equal(all.find((item) => item.key === row.key)?.value, row.value);
    const merged = JSON.parse(all.find((r) => r.key === unseen[1].key).value);
    assert(merged.favourite && merged.favouritedAt);
    const { favourite, favouritedAt, ...preserved } = merged;
    assert.deepEqual(preserved, JSON.parse(unseen[1].value));
    console.log("Offline favourite preserved the phone archive, visit and original save date");
    const savedVisit = JSON.parse(all.find((row) => row.key === historyKey).value);
    assert(savedVisit.saved && savedVisit.read && savedVisit.savedAt);
    assert.equal(savedVisit.lastVisitedAt, 700000000);
    await click(".wb-toast-action");
    await removed();
    await wake();
    const undoneHistory = await rows("arctic");
    assert.equal(JSON.parse(undoneHistory.find((r) => r.key === historyKey).value).saved, false);
    assert.equal(
      undoneHistory.find((r) => r.key === visitedMetadata.key).value,
      visitedMetadata.value,
    );
    await open("-archived");
    assert(!(await rect(".wb-toast-action")), "Filling a missing copy must not offer Save Undo");
    await wake();
    assert.equal((await rows("arctic-content")).length, 4);
    console.log("Offline Undo preserved remote archive, history save preserved previous visit");
    const names = await sw.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));
    assert(names.includes("arctic:" + user) && names.includes("arctic:" + b));
    await auth(false);
    await wake();
    await poll(async () => !(await rect(".badge")), "session ended");
    console.log(
      "two separate IndexedDB profiles; stale lease blocked; scope mismatch 409 for files and sync; B has no marks",
    );
  }
} finally {
  if (ctx) await ctx.close();
  rmSync(profile, { recursive: true, force: true });
  await close();
}
