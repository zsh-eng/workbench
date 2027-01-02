import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test, type Page } from "@playwright/test";
import { button, editor, field, key, open, run } from "./steps";

async function connect(page: Page) {
  await run(page, "New vault");
  await page.getByRole("textbox", { name: "New vault" }).fill("Sandbox");
  await Promise.all([page.waitForURL("**/?vault=*"), key(page, "Enter")]);
  // Navigation may commit before the new workspace has installed its keys.
  await button(page, "Vault menu").click();
  await page.getByRole("menuitem", { name: "Sync and agents", exact: true }).click();
  await button(page, "Check connection").click();
  await expect(page.getByText(/Connecting sends all 0 files/)).toBeVisible();
  await button(page, "Connect this vault").click();
  await expect(button(page, "Sync now")).toBeEnabled();
}

async function start(args: string[], port = "0") {
  const child = spawn("bun", [...args, "serve", "--port", port], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited;
  }
  try {
    const nextLine = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const [line] = await Promise.race([
      once(nextLine, "line"),
      exited.then(() => {
        throw Error("Hub failed to start");
      }),
    ]);
    nextLine.close();
    const { url } = JSON.parse(line) as { url: string };
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/?$/);
    return { url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// The editor always shows the latest keystrokes. Read the committed row,
// pending upload and crash journal to distinguish the two durable states.
function saved(page: Page, name?: string) {
  return page.evaluate(async (name) => {
    const key = localStorage.getItem("damai.v1.current");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("damai.v1." + key);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(["drafts", "entries", "pending"]);
      function read<T>(req: IDBRequest<T>) {
        return new Promise<T>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      const [drafts, entries, pending] = await Promise.all([
        read(tx.objectStore("drafts").getAll()),
        read(tx.objectStore("entries").getAll()),
        read(tx.objectStore("pending").count()),
      ]);
      const row = name ? entries.find((r) => r.entry.path === name) : entries[0];
      return { draft: drafts[0]?.text ?? null, text: row?.entry.text, pending };
    } finally {
      db.close();
    }
  }, name);
}

async function evictWasm(page: Page) {
  const count = await page.evaluate(async () => {
    let removed = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys())
        if (new URL(request.url).pathname.endsWith(".wasm") && (await cache.delete(request)))
          removed++;
    }
    return removed;
  });
  expect(count).toBeGreaterThan(0);
}

// A stopped server tests real service worker handling. WebKit's simulated
// offline mode can also block worker requests before they reach the cache.
for (const outage of ["stopped hub", "offline browser", "evicted WASM"]) {
  test(
    "merge concurrent CLI edits after a cold first edit with " + outage,
    async ({ page, context }) => {
      const home = await mkdtemp(join(tmpdir(), "damai-browser-"));
      const args = ["scripts/cli.ts", "--home", home];
      let hub: Awaited<ReturnType<typeof start>> | undefined;
      try {
        hub = await start(args);
        const { url } = hub;
        function agent(...input: string[]) {
          const out = spawnSync("bun", [...args, ...input], { encoding: "utf8" });
          if (out.status !== 0) throw Error(out.stderr || "Agent exited unexpectedly");
          return JSON.parse(out.stdout) as { text?: string; revision: string; items?: unknown[] };
        }
        const path = "Lighthouse.md";
        const first = agent("new", path, "--text", "The lamp is lit.");
        await page.goto(url);
        await expect(editor(page)).toBeVisible();
        // Finish installing the offline bundle before disconnecting. No edit
        // has run in this profile yet, so the Loro writer must load from cache.
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        await connect(page);
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        const version = agent("config", "read");
        agent(
          "config",
          "set",
          "--if-revision",
          String(version.revision),
          "--json",
          JSON.stringify({ fontSize: 19 }),
        );
        await button(page, "Review hub settings").click();
        await button(page, "Use hub settings").click();
        await key(page, "Escape");
        await key(page, "Mod+o");
        await field(page).fill("Lighthouse");
        await expect(page.getByRole("option").first()).toContainText("Lighthouse");
        await key(page, "Enter");
        await expect(editor(page)).toHaveCSS("font-size", "19px");
        await expect(editor(page)).toContainText("The lamp is lit.");
        await expect(editor(page)).toBeFocused();

        if (outage === "stopped hub") await hub.stop();
        else {
          if (outage === "evicted WASM") await evictWasm(page);
          await context.setOffline(true);
        }
        await key(page, "Control+Home");
        await page.keyboard.insertText("After sunset. ");
        await key(page, "Mod+s");
        const local = "After sunset. The lamp is lit.";
        await expect(editor(page)).toHaveText(local);
        if (outage === "evicted WASM") {
          await expect(page.getByText(/editing engine couldn’t load/)).toBeVisible();
          await expect
            .poll(() => saved(page))
            .toEqual({ draft: local, text: "The lamp is lit.", pending: 0 });
        } else {
          await expect.poll(() => saved(page)).toEqual({ draft: null, text: local, pending: 1 });
        }
        expect(agent("read", path).text).toBe("The lamp is lit.");
        agent("append", path, "--if-revision", first.revision, "--text", " The fog clears.");
        const merged = "After sunset. The lamp is lit. The fog clears.";
        if (outage === "stopped hub") hub = await start(args, new URL(url).port);
        else await context.setOffline(false);
        await expect.poll(() => agent("read", path).text, { timeout: 15000 }).toBe(merged);
        await expect(editor(page)).toHaveText(merged);
        await expect.poll(() => saved(page)).toEqual({ draft: null, text: merged, pending: 0 });
        if (outage !== "stopped hub") return;
        const stale = spawnSync(
          "bun",
          [...args, "append", path, "--text", "stale", "--if-revision", first.revision],
          { encoding: "utf8" },
        );
        expect(stale.status).not.toBe(0);
        expect(JSON.parse(stale.stderr).status).toBe(409);
        expect(agent("search", '"After sunset"').items).toHaveLength(1);
        await run(page, "Sync and agents");
        await button(page, "Disconnect").click();
        await expect(button(page, "Check connection")).toBeVisible();
        await key(page, "Escape");
        await page.reload();
        await expect(editor(page)).toHaveText(merged);
        await run(page, "Sync and agents");
        await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
        await key(page, "Escape");
        await expect(page.locator("dialog")).toHaveCount(0);
        await editor(page).click();
        await expect(editor(page)).toBeFocused();
        await page.keyboard.insertText("local");
        await expect(editor(page)).toContainText("local");
        await key(page, "Mod+s");
        await page.reload();
        await expect(editor(page)).toContainText("local");
        expect(agent("read", path).text).toBe(merged);
      } finally {
        await hub?.stop();
        await rm(home, { recursive: true, force: true });
      }
    },
  );
}

test("agent cursors track actual edits across splits without stealing focus or local undo", async ({
  page,
}, info) => {
  const home = await mkdtemp(join(tmpdir(), "agent-"));
  const args = ["scripts/cli.ts", "--home", home];
  const hub = await start(args);
  const issues: string[] = [];
  page.on("pageerror", (e) => issues.push(e.message));
  try {
    const { port } = new URL(hub.url);
    const name = "At the waterline.md";
    const agent = (...input: string[]) => {
      const out = spawnSync("bun", [...args, ...input], { encoding: "utf8" });
      if (out.status !== 0) throw Error(out.stderr || "Agent command failed");
      return JSON.parse(out.stdout) as {
        revision: string;
        session: string;
        presence?: string;
        text?: string;
      };
    };
    const phrase = "a thread of silver";
    const source =
      "Field notes\n\nAt low tide a thread of silver ran across the middle pool.\n\nAt the edge of the reef, a thread of silver disappeared into the sand.\n\nThe current had turned by six.";
    const base = agent("new", name, "--text", source);
    await page.goto(hub.url);
    await expect(editor(page)).toBeVisible();
    await connect(page);
    await key(page, "Escape");
    await key(page, "Mod+o");
    await field(page).fill("waterline");
    await expect(page.getByRole("option").first()).toContainText("waterline");
    await key(page, "Enter");
    await expect(editor(page)).toBeFocused();
    await key(page, "Mod+Backslash");
    const editors = page.locator(".cm-content");
    await expect(editors).toHaveCount(2);
    const at = source.lastIndexOf(phrase);
    const select = (start: number, end: number, session?: string) =>
      agent(
        "cursor",
        name,
        "--if-revision",
        base.revision,
        "--port",
        port,
        "--agent",
        "Rowan",
        "--anchor",
        String(start),
        "--head",
        String(end),
        ...(session ? ["--session", session] : []),
      );
    const agent1 = select(at, at + phrase.length);
    expect(agent1.presence).toBe("published");
    const pointers = page.locator(".dm-agent-caret");
    const ranges = page.locator(".dm-agent-span");
    await expect(pointers).toHaveText(["Rowan", "Rowan"]);
    await expect(ranges).toHaveCount(2);
    await expect(editor(page)).toBeFocused();
    // Compare both edges of every rectangle, including a backward selection.
    async function tracks(line: number, words: string, backward = false) {
      await expect
        .poll(() =>
          page.evaluate(
            ({ line, words, backward }) => {
              const views = Array.from(document.querySelectorAll(".cm-editor"));
              if (views.length !== 2) return 999;
              return Math.max(
                ...views.map((el) => {
                  const node = el.querySelectorAll(".cm-line")[line]?.firstChild;
                  const start = node?.textContent?.indexOf(words) ?? -1;
                  const caret = el.querySelector(".dm-agent-caret")?.getBoundingClientRect();
                  if (start < 0 || !node || !caret) return 999;
                  const run = document.createRange();
                  run.setStart(node, start);
                  run.setEnd(node, start + words.length);
                  const text = Array.from(run.getClientRects());
                  const spans = Array.from(el.querySelectorAll(".dm-agent-span"), (s) =>
                    s.getBoundingClientRect(),
                  );
                  if (!text.length || text.length !== spans.length) return 999;
                  const head = backward ? text[0]! : text.at(-1)!;
                  const errors = text.flatMap((rect, i) => {
                    const box = spans[i]!;
                    return [
                      Math.abs(box.left - rect.left),
                      Math.abs(box.right - rect.right),
                      Math.abs((box.top + box.bottom - rect.top - rect.bottom) / 2),
                    ];
                  });
                  return Math.max(
                    ...errors,
                    Math.abs(caret.left - (backward ? head.left : head.right)),
                    Math.abs((caret.top + caret.bottom - head.top - head.bottom) / 2),
                  );
                }),
              );
            },
            { line, words, backward },
          ),
        )
        .toBeLessThan(3);
    }
    await tracks(4, phrase);
    const screenshot = await page.screenshot({ path: info.outputPath("split-cursors.png") });
    await info.attach("split-cursors", { body: screenshot, contentType: "image/png" });
    const firstAt = source.indexOf(phrase);
    expect(select(firstAt + phrase.length, firstAt, agent1.session).presence).toBe("published");
    await tracks(2, phrase, true);
    expect(select(at, at + phrase.length, agent1.session).presence).toBe("published");
    await tracks(4, phrase);
    const old = await pointers.first().boundingBox();
    await key(page, "Control+Home");
    await page.keyboard.insertText("On the coast\n\n");
    await expect(editors).toContainText(["On the coast", "On the coast"]);
    await expect
      .poll(async () => (await pointers.first().boundingBox())?.y ?? 0)
      .toBeGreaterThan(old!.y + 20);
    await key(page, "Mod+s");
    await expect.poll(() => agent("read", name).text).toBe("On the coast\n\n" + source);
    const before = agent("read", name);
    const patched = agent(
      "patch",
      name,
      "--if-revision",
      before.revision,
      "--agent",
      "Rowan",
      "--session",
      agent1.session,
      "--port",
      port,
      "--find",
      "by six",
      "--replace",
      "before dawn",
    );
    expect(patched.presence).toBe("published");
    await expect(editors).toContainText(["before dawn", "before dawn"]);
    await expect(pointers).toHaveCount(2);
    await tracks(8, "before dawn");
    await expect(editor(page)).toBeFocused();
    await key(page, "Mod+z");
    await expect(editors).not.toContainText(["On the coast", "On the coast"]);
    await expect(editors).toContainText(["before dawn", "before dawn"]);
    await key(page, "Mod+s");
    const merged = source.replace("by six", "before dawn");
    await expect.poll(() => agent("read", name).text).toBe(merged);
    await tracks(6, "before dawn");
    await run(page, "Sync and agents");
    await button(page, "Disconnect").click();
    await expect(button(page, "Check connection")).toBeVisible();
    await key(page, "Escape");
    await expect(pointers).toHaveCount(0);
    await expect(ranges).toHaveCount(0);
    await expect.poll(() => saved(page)).toEqual({ draft: null, text: merged, pending: 0 });
    expect(issues).toEqual([]);
  } finally {
    await hub.stop();
    await rm(home, { recursive: true, force: true });
  }
});

test("undo in a parked tab preserves both sides of a whole-note agent edit", async ({ page }) => {
  const home = await mkdtemp(join(tmpdir(), "damai-buffer-"));
  const args = ["scripts/cli.ts", "--home", home];
  const hub = await start(args);
  const name = "Soundings.md";
  const agent = (...input: string[]) => {
    const out = spawnSync("bun", [...args, ...input], { encoding: "utf8" });
    if (out.status !== 0) throw Error(out.stderr || "Agent command failed");
    return JSON.parse(out.stdout) as { text?: string; revision: string };
  };
  try {
    agent("new", name, "--text", "XabcY");
    agent("new", "Beach.md", "--text", "At low tide");
    await page.goto(hub.url);
    await expect(editor(page)).toBeVisible();
    await connect(page);
    await key(page, "Escape");
    await open(page, "Soundings");
    await expect(editor(page)).toBeFocused();
    await key(page, "Mod+a");
    await key(page, "ArrowLeft");
    for (let i = 0; i < 3; i++) await key(page, "ArrowRight");
    await page.keyboard.insertText("!");
    await key(page, "Mod+s");
    await expect.poll(() => agent("read", name).text).toBe("Xab!cY");
    await open(page, "Beach");
    await expect(editor(page)).toHaveText("At low tide");
    agent("patch", name, "--if-revision", agent("read", name).revision, "--text", "Zab!cW");
    await expect.poll(async () => (await saved(page, name)).text).toBe("Zab!cW");
    await open(page, "Soundings");
    await expect(editor(page)).toBeFocused();
    await expect(editor(page)).toHaveText("Zab!cW");
    await key(page, "Mod+z");
    await expect(editor(page)).toHaveText("ZabcW");
    await key(page, "Mod+Shift+z");
    await expect(editor(page)).toHaveText("Zab!cW");
    await page.keyboard.insertText("?");
    await expect(editor(page)).toHaveText("Zab!?cW");
    await key(page, "Mod+s");
    await expect.poll(() => agent("read", name).text).toBe("Zab!?cW");
  } finally {
    await hub.stop();
    await rm(home, { recursive: true, force: true });
  }
});
