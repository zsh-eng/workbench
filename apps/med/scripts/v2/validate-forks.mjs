import { buildWorld } from "../explorations/world.mjs";
import { startHost } from "../explorations/stage.mjs";
import { chromium } from "playwright";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";

// Only the executable search path, browser cache and temp directory are
// needed. Never pass provider keys or personal CLI configuration to the host.
for (const key of Object.keys(process.env))
  if (!["PATH", "PLAYWRIGHT_BROWSERS_PATH", "TMPDIR", "art"].includes(key)) delete process.env[key];
const root = await mkdtemp(join(tmpdir(), "med-branch-"));
process.env.HOME = root;
const out = resolve(process.env.art ?? ".test-artifacts/fork", "shots");
await mkdir(out, { recursive: true });
const started = {};
let browser, page;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function save(path, entries) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
async function seed(world) {
  const cwd = world.repo;
  const dir = join(world.home, ".desktop");
  Object.assign(world.env, {
    CODEX_HOME: dir,
    PI_CODING_AGENT_DIR: join(world.home, ".pi/agent"),
    MED_SHELL_ENVIRONMENT: "0",
  });
  const sid = randomUUID(),
    turns = Array.from({ length: 21 }, () => randomUUID());
  const dt = new Date(Date.now() - 16 * 86400000);
  const date = () => dt.toISOString();
  const file = join(
    dir,
    "sessions",
    ...date().slice(0, 10).split("-"),
    "rollout-" + date().slice(0, 19).replaceAll(":", "-") + "-" + sid + ".jsonl",
  );
  const history = [];
  function row(type, payload) {
    history.push({ type, timestamp: date(), payload });
    dt.setSeconds(dt.getSeconds() + 2);
  }
  row("session_meta", {
    id: sid,
    timestamp: date(),
    cwd,
    originator: "codex_cli_rs",
    cli_version: "0.180.0",
    source: "cli",
    model_provider: "openai",
  });
  for (const [i, [user, reply]] of [
    [
      "Plan the morning crossing",
      "**Take the 08:10 ferry.** You’ll reach the island before the first walking tour.\n\n| Leave | Arrive | Duration |\n| --- | --- | --- |\n| 08:10 | 08:45 | 35 min |\n| 09:30 | 10:15 | 45 min |",
    ],
    // Push the first answer onto a separate page of native Codex history.
    ...Array.from({ length: turns.length - 2 }, (_, i) => [
      `Check stop ${i + 1}`,
      `Stop ${i + 1} is open.`,
    ]),
    [
      "What about the return trip?",
      "The **17:20** sailing gives you time for dinner on the mainland. The last boat leaves at 19:40.",
    ],
  ].entries()) {
    const turn_id = turns[i];
    row("event_msg", { type: "task_started", turn_id });
    row("turn_context", {
      turn_id,
      cwd,
      approval_policy: "never",
      sandbox_policy: { type: "read-only" },
      model: "gpt-5",
      summary: "auto",
    });
    for (const [role, text] of [
      ["user", user],
      ["assistant", reply],
    ]) {
      row("response_item", {
        type: "message",
        role,
        content: [{ type: role === "user" ? "input_text" : "output_text", text }],
      });
      row("event_msg", {
        type: role === "user" ? "user_message" : "agent_message",
        message: text,
        images: [],
        local_images: [],
        text_elements: [],
      });
    }
    row("event_msg", { type: "task_complete", turn_id, last_agent_message: reply });
  }
  await save(file, history);
  const pi = randomUUID(),
    timestamp = date();
  const path = join(
    world.env.PI_CODING_AGENT_DIR,
    "sessions",
    "--" + cwd.slice(1).replaceAll("/", "-") + "--",
    timestamp.replace(/[:.]/g, "-") + "_" + pi + ".jsonl",
  );
  const entries = [{ type: "session", version: 3, id: pi, timestamp, cwd }];
  for (const [i, text] of [
    "Write the pier signs",
    "Keep each sign to one line. Start with the destination, then the departure time.",
    "Add a note about bicycles.",
    "Bicycles board last. Please walk yours down the ramp.",
  ].entries()) {
    const role = i % 2 ? "assistant" : "user";
    entries.push({
      type: "message",
      id: "abc0000" + i,
      parentId: i ? "abc0000" + (i - 1) : null,
      timestamp: date(),
      message: {
        role,
        content: [{ type: "text", text }],
        timestamp: dt.getTime(),
        ...(role === "assistant"
          ? {
              api: "anthropic-messages",
              provider: "anthropic",
              model: "claude-sonnet-4",
              usage: {
                input: 1,
                output: 1,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 2,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: "stop",
            }
          : {}),
      },
    });
    dt.setSeconds(dt.getSeconds() + 2);
  }
  await save(path, entries);
  const record = join(world.home, ".claude/sessions", process.pid + ".json");
  await mkdir(dirname(record), { recursive: true });
  const procStart = execFileSync("ps", ["-o", "lstart=", "-p", String(process.pid)], {
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    encoding: "utf8",
  }).trim();
  await writeFile(
    record,
    JSON.stringify({
      sessionId: world.sessions.search.id,
      entrypoint: "cli",
      procStart,
      cwd: world.sessions.search.cwd,
    }),
  );
  return { sid, turns, pi, path, file };
}
try {
  const world = await buildWorld(root);
  const { sid, turns, pi, path, file } = await seed(world);
  const original = await Promise.all([path, file].map((f) => readFile(f, "utf8")));
  const { launch } = await startHost({ world, port: 6873 }, started);
  browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1240, height: 790 },
    deviceScaleFactor: 1.5,
    hasTouch: true,
    colorScheme: "dark",
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const errors = [],
    messages = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const forkPoints = [];
  page.on("response", async (r) => {
    const p = new URL(r.url()).pathname;
    if (p.endsWith("/messages") && r.request().method() === "POST") messages.push(p);
    if (p.endsWith("/fork")) forkPoints.push(r.request().postDataJSON().at);
  });
  await page.goto(launch);
  const shot = async (name) => {
    await wait(430);
    await page.screenshot({ path: join(out, name + ".png"), scale: "css" });
  };
  const threads = page.getByRole("listbox", { name: "Threads" });
  const row = (t) => threads.getByText(t, { exact: true }).first();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = (t) => page.getByText(t, { exact: false }).last();
  const input = page.getByLabel("Prompt input with tokens").last();
  const key = (k) => page.keyboard.press(k);
  const click = async (locator) => locator.click();
  const draft = async () => input.evaluate((e) => e.value ?? e.innerText);
  async function resume(query) {
    await key("Meta+k");
    const field = page.getByRole("combobox").last();
    await field.fill("resume thread");
    await key("Tab");
    await page.getByRole("combobox", { name: "Resume thread" }).fill(query);
    const option = page.getByRole("option").filter({ hasText: query }).last();
    await option.waitFor();
    await shot("resume-" + query.slice(0, 3));
    await key("Enter");
    await page.getByRole("combobox", { name: "Resume thread" }).waitFor({ state: "hidden" });
  }
  async function fork(locator) {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/fork"), {
      timeout: 16000,
    });
    if (page.viewportSize().width < 600) await locator.tap();
    else await click(locator);
    const r = await response;
    assert.ok(r.ok(), await r.text());
    const result = await r.json();
    if (page.viewportSize().width > 600) await row(result.title).waitFor();
    return result;
  }
  await threads.waitFor();
  await row("Forgiving station search").click();
  if (await button("Hide right panel").isVisible()) await button("Hide right panel").click();
  const whole = button("Fork in Med");
  await whole.waitFor();
  await key("Meta+k");
  await page.getByRole("combobox").last().fill("fork in med");
  await page.getByRole("option").filter({ hasText: "Fork in Med" }).first().waitFor();
  await key("Escape");
  await shot("claude");
  await fork(whole);
  await shot("claude-fork");
  await resume("morning crossing");
  await text("last boat").waitFor();
  const earlier = button("Load earlier messages");
  await earlier.click();
  await text("first walking tour").waitFor();
  await earlier.waitFor({ state: "hidden" });
  const first = button("Fork from here").first();
  await first.hover();
  await shot("codex");
  const branch = await fork(first);
  assert.notEqual(branch.id, "codex-" + sid);
  await text("first walking tour").waitFor();
  await shot("codex-fork");
  assert.equal(await text("last boat").isVisible(), false);
  assert.equal(await text("Stop 1 is open").isVisible(), false);
  assert.equal(await earlier.count(), 0);
  await row("Plan the morning crossing").click();
  // The original can reopen at the earlier reading position. A virtualized
  // thread mounts its last answer only after we travel to the end.
  const latest = page.locator('[data-slot="jump-to-latest"]');
  await latest.or(text("last boat")).first().waitFor();
  if (await latest.isVisible()) await latest.click();
  await text("last boat").waitFor();
  await resume("pier signs");
  await text("Bicycles board last").waitFor();
  const edit = button("Edit in new thread").last();
  await edit.hover();
  await shot("pi");
  const edited = await fork(edit);
  assert.notEqual(edited.id, "pi-" + pi);
  assert.equal(edited.draft, "Add a note about bicycles.");
  await text("Keep each sign").waitFor();
  await shot("pi-fork");
  assert.equal(await draft(), edited.draft);
  assert.ok(await input.evaluate((e) => document.activeElement === e), "new composer is focused");
  await input.fill("Include a line for cyclists and families.");
  await page.reload();
  await input.waitFor();
  await wait(550);
  assert.equal(await draft(), "Include a line for cyclists and families.");
  assert.deepEqual(await Promise.all([path, file].map((f) => readFile(f, "utf8"))), original);
  await row("Write the pier signs").click();
  await text("Bicycles board last").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(350);
  await shot("mobile");
  const action = button("Edit in new thread").first();
  assert.ok(
    await action.evaluate(
      (el) =>
        getComputedStyle(el.parentElement).opacity === "1" &&
        el.getBoundingClientRect().height >= 40,
    ),
    "touch action is visible without hover",
  );
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await fork(button("Edit in new thread").first());
  await wait(600);
  assert.equal(await draft(), "Write the pier signs");
  await shot("first");
  assert.deepEqual(await Promise.all([path, file].map((f) => readFile(f, "utf8"))), original);
  assert.deepEqual(forkPoints, [undefined, turns[0], "abc00002", "abc00000"]);
  assert.deepEqual(messages, []);
  assert.deepEqual(errors, []);
  console.log("PASS");
} catch (e) {
  if (page) {
    await page.screenshot({ path: join(out, "error.png") }).catch(() => {});
    console.log((await page.locator("body").innerText()).slice(-560));
  }
  throw e;
} finally {
  await browser?.close();
  const host = started.host;
  if (host && host.exitCode === null && host.signalCode === null) {
    const done = once(host, "exit");
    host.kill("SIGTERM");
    const timer = setTimeout(() => host.kill("SIGKILL"), 3000);
    await done;
    clearTimeout(timer);
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
