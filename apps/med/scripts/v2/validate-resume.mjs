import { randomUUID } from "node:crypto";
import { appendFile, mkdir, open, readFile, writeFile, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";

// An older Desktop transcript and a local CLI session, missing from Recent and never opened
// in Med. Everything here lives inside the disposable world.
export async function resumeThreads({ page, world, check, dialog, count, out, row }) {
  const source = world.sessions.glossary;
  const id = randomUUID();
  const path = join(dirname(source.path), id + ".jsonl");
  const title = "Check the autumn crossing";
  const copy = (await readFile(source.path, "utf8"))
    .replaceAll(source.id, id)
    .replace("Add a short glossary to the README", "Verify the autumn sailing window");
  await writeFile(
    path,
    copy +
      "\n" +
      JSON.stringify({ type: "custom-title", customTitle: title, sessionId: id }) +
      "\n",
  );
  const cli = randomUUID();
  await writeFile(
    join(dirname(source.path), cli + ".jsonl"),
    JSON.stringify({
      type: "user",
      entrypoint: "cli",
      sessionId: cli,
      cwd: world.repo,
      message: { role: "user", content: "Compare buoy measurements" },
    }) + "\n",
  );
  const then = new Date(Date.now() - 45 * 86_400_000);
  await utimes(path, then, then);
  const key = (name) => page.keyboard.press(name);
  const field = dialog.getByRole("combobox");
  const option = dialog.getByRole("option").filter({ hasText: title });
  // A single result sits against both bottom corners. Measure the actual
  // border boxes so a padding, border or theme change cannot break the fit.
  const checkCorners = async (size) => {
    await dialog.getByRole("option").nth(1).waitFor({ state: "hidden", timeout: 4000 });
    const aligned = await option.evaluate((row) => {
      const shell = row.closest('[role="dialog"]');
      const a = shell.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      const outer = getComputedStyle(shell);
      const inner = getComputedStyle(row);
      const left =
        parseFloat(outer.borderBottomLeftRadius) - parseFloat(inner.borderBottomLeftRadius);
      const right =
        parseFloat(outer.borderBottomRightRadius) - parseFloat(inner.borderBottomRightRadius);
      const near = (x, y) => Math.abs(x - y) < 0.1;
      return (
        near(b.left - a.left, left) &&
        near(a.right - b.right, right) &&
        near(a.bottom - b.bottom, left) &&
        near(a.bottom - b.bottom, right)
      );
    });
    check(`${size} result and palette share their bottom corner centers`, aligned);
  };
  const finds = () => count((r) => r.path === "/api/sessions/find");
  const adopts = () => count((r) => r.path === "/api/sessions/adopt");
  const enter = async () => {
    await key("Meta+k");
    await field.fill("resume thread");
    await key("Tab");
    await dialog.getByRole("combobox", { name: "Resume thread" }).waitFor({ timeout: 4000 });
  };
  check("the ordinary thread list doesn't scan all transcripts", finds() === 0);
  const start = Date.now();
  await enter();
  await dialog.getByRole("option").first().waitFor({ timeout: 8000 });
  const first = Date.now() - start;
  await option.waitFor({ timeout: 8000 });
  console.log("Resume from command, first option and older file (ms)", first, Date.now() - start);
  check(
    "an older session shows project, agent and activity",
    /Claude.*tide.*1 mo ago/s.test(await option.innerText()),
  );
  await field.fill("autumn");
  await checkCorners("Desktop");
  await page.screenshot({ path: join(out, "resume-desktop.png"), scale: "css" });
  await field.fill("buoy measurements");
  await dialog.getByText("No desktop threads match", { exact: false }).waitFor({ timeout: 4000 });
  await key("Tab");
  const other = dialog.getByRole("option").filter({ hasText: "Compare buoy measurements" });
  await other.waitFor({ timeout: 4000 });
  check(
    "Tab keeps the query and makes CLI history reachable",
    (await field.inputValue()) === "buoy measurements" &&
      !(await other.locator('[data-slot="session-origin"]').count()),
  );
  await dialog.getByRole("button", { name: "Search desktop apps only" }).click({ timeout: 2500 });
  await dialog.getByText("No desktop threads match", { exact: false }).waitFor({ timeout: 4000 });
  check(
    "switching back keeps input focus and removes the CLI result",
    (await field.evaluate((n) => n === document.activeElement)) && !(await other.count()),
  );
  await field.fill("nothing matches these words");
  await dialog.getByText("No desktop threads match", { exact: false }).waitFor({ timeout: 4000 });
  await field.fill("");
  await key("Backspace");
  check("Backspace returns to commands", (await field.getAttribute("aria-label")) === "Commands");
  await key("Escape");
  check("searching and dismissing never keeps a session", adopts() === 0);
  await enter();
  const queryStart = Date.now();
  await field.fill("claude tide autumn");
  await option.waitFor({ timeout: 4000 });
  const openStart = Date.now();
  await key("Enter");
  await page
    .getByRole("listbox", { name: "Threads" })
    .getByText(title)
    .first()
    .waitFor({ timeout: 6000 });
  const text = page.getByText("Verify the autumn sailing window", { exact: false }).first();
  await text.waitFor({ timeout: 5000 });
  console.log(
    "Typed search to option, Enter to conversation (ms)",
    openStart - queryStart,
    Date.now() - openStart,
  );
  check("Enter keeps the selected thread once", adopts() === 1);
  await row("Forgiving station search").click();
  await text.waitFor({ state: "hidden", timeout: 5000 });
  await page.setViewportSize({ width: 375, height: 740 });
  await enter();
  await field.fill("autumn");
  await option.waitFor({ timeout: 4000 });
  await checkCorners("Phone");
  await page.screenshot({ path: join(out, "resume-phone.png"), scale: "css" });
  check(
    "the phone palette fits",
    await dialog.evaluate((node) => node.getBoundingClientRect().right <= innerWidth),
  );
  await option.click();
  await dialog.waitFor({ state: "hidden" });
  await text.waitFor({ timeout: 6000 });
  check(
    "the phone reuses the same tab",
    adopts() === 1 && count((r) => r.path === "/api/threads/claude-" + id + "/open") === 1,
  );
  // This fixture uses the demo world's fake Claude, which never contacts a provider.
  await page.setViewportSize({ width: 1180, height: 800 });
  await row("Forgiving station search").click();
  await page.getByText("Accents still fail", { exact: false }).first().waitFor({ timeout: 5000 });
  const fork = page.getByRole("button", { name: "Fork from here" }).last();
  await fork.scrollIntoViewIfNeeded({ timeout: 4000 });
  await fork.hover();
  await page.screenshot({ path: join(out, "fork.png"), scale: "css" });
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/sessions/claude-" + world.sessions.search.id + "/fork",
      { timeout: 6000 },
    ),
    fork.click({ timeout: 4000 }),
  ]);
  check(
    "a saved Claude reply forks at its transcript message",
    response.ok() && Boolean(response.request().postDataJSON().at),
  );
  const forked = await response.json();
  await row(forked.title).waitFor({ timeout: 6000 });
  check(
    "the fork has a distinct tab",
    forked.id !== "claude-" + world.sessions.search.id &&
      (await row("Forgiving station search").isVisible()),
  );
  // Stream a real local Codex transcript. Hold a synthetic writer lock in
  // this process so the test never needs a live Desktop session.
  const feet = world.sessions.feet;
  const folder = join(world.home, ".codex/thread-writer-locks");
  await mkdir(folder, { recursive: true });
  const lock = await open(join(folder, feet.id + ".lock"), "w");
  const append = async (items) => {
    const lines = items.map((payload) =>
      JSON.stringify({ type: "response_item", timestamp: new Date().toISOString(), payload }),
    );
    await appendFile(feet.path, "\n" + lines.join("\n") + "\n");
  };
  const script = (i) => [
    { type: "custom_tool_call", name: "exec", input: "text(" + i + ")", call_id: "sample" + i },
    { type: "custom_tool_call_output", call_id: "sample" + i, output: "Gauge " + i + " verified" },
  ];
  const input = page.getByLabel("Prompt input with tokens");
  const send = page.locator('[data-slot="send-btn"]');
  const group = page.locator('[data-slot="command-group"]').last();
  try {
    await append([
      {
        type: "message",
        role: "assistant",
        content: [
          { type: "output_text", text: "I’ll check the conversion against the harbour gauges." },
        ],
      },
      ...script(1),
    ]);
    await enter();
    await field.fill(feet.id);
    await dialog.getByRole("option").first().click({ timeout: 5000 });
    const step = page.getByRole("button", { name: "Ran a script", exact: true });
    await step.waitFor({ timeout: 6000 });
    await step.focus();
    await key("Enter");
    const output = page.getByText("Gauge 1 verified", { exact: false }).first();
    await output.waitFor({ timeout: 4000 });
    await append(Array.from({ length: 13 }, (_, i) => script(i + 2)).flat());
    await group.waitFor({ timeout: 6000 });
    check(
      "streaming more scripts keeps the first detail and focus",
      (await output.isVisible()) &&
        (await group.evaluate((node) => node === document.activeElement)),
    );
    await group.click();
    check(
      "14 scripts collapse to one line",
      (await group.innerText()).includes("14 scripts") && !(await output.isVisible()),
    );
    await page.getByText("Close it there to send", { exact: false }).waitFor({ timeout: 5000 });
    await input.fill("Keep the default in metres.");
    check("the active writer permits drafts but disables Send", await send.isDisabled());
    const hide = page.getByRole("button", { name: "Hide right panel" });
    if (await hide.isVisible()) await hide.click();
    await page.mouse.move(12, 450);
    await page.waitForTimeout(320);
    await page.screenshot({ path: join(out, "commands.png"), scale: "css" });
    await key("Meta+f");
    await page.getByRole("textbox", { name: "Find from newest" }).fill("Gauge 12 verified");
    await page
      .locator('[data-slot="tool-detail"]')
      .filter({ hasText: "Gauge 12 verified" })
      .waitFor({ timeout: 4000 });
    check(
      "Find opens nested script output",
      (await group.getAttribute("aria-expanded")) === "true",
    );
    await key("Escape");
    await group.click();
    await page.setViewportSize({ width: 375, height: 740 });
    await page.waitForTimeout(320);
    await page.screenshot({ path: join(out, "commands-phone.png"), scale: "css" });
  } finally {
    await lock.close();
  }
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.locator('[data-slot="send-btn"]:enabled').waitFor({ timeout: 6500 });
  check(
    "release restores Send and preserves the draft",
    (await input.inputValue()) === "Keep the default in metres.",
  );
  // A late Desktop page can move a keyboard selection, even beyond
  // the visible result limit. It must never retarget Enter by index.
  const now = new Date().toISOString();
  const results = Array.from({ length: 52 }, (_, index) => ({
    agent: "codex",
    application: "chatgpt",
    id: "mock-session-" + index,
    title: "Sailing " + index,
    createdAt: now,
    updatedAt: now,
  }));
  const middle = Promise.withResolvers();
  const last = Promise.withResolvers();
  await page.route("**/api/sessions/find", async (route) => {
    const { stage } = route.request().postDataJSON();
    if (stage === "recent")
      return route.fulfill({ json: { sessions: results.slice(2), more: "local" } });
    if (stage === "local") {
      await middle.promise;
      return route.fulfill({ json: { sessions: results.slice(1), more: "full" } });
    }
    await last.promise;
    return route.fulfill({ json: { sessions: results } });
  });
  try {
    await page.setViewportSize({ width: 1180, height: 800 });
    await enter();
    const selected = dialog.locator('[role="option"][aria-selected="true"]');
    await selected.waitFor({ timeout: 4000 });
    await key("ArrowDown");
    middle.resolve();
    await dialog
      .getByRole("option")
      .first()
      .filter({ hasText: "Sailing 1" })
      .waitFor({ timeout: 4000 });
    check(
      "selection follows a session across refreshes",
      (await selected.innerText()).includes("Sailing 3"),
    );
    await key("End");
    last.resolve();
    await dialog
      .getByRole("option")
      .first()
      .filter({ hasText: "Sailing 0" })
      .waitFor({ timeout: 4000 });
    await key("Enter");
    check(
      "Enter cannot adopt a replacement for a displaced result",
      (await selected.count()) === 0 && (await dialog.isVisible()),
    );
    await key("Escape");
  } finally {
    middle.resolve();
    last.resolve();
  }
  check(
    "resuming and forking never send a message",
    count((r) => r.method === "POST" && r.path.endsWith("/messages")) === 0,
  );
}
