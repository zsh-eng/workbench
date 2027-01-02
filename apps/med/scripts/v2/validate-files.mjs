import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
// The CLI serves a temporary checkout and vault. Open real files and read the
// text rendered by Pierre, not a mocked list or a shortcut dispatch log.
export async function files({ page, world, origin, check, panel, dialog, count }) {
  page.setDefaultTimeout(5000);
  const key = (key) => page.keyboard.press(key);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const find = page.getByRole("combobox", { name: "Find file" });
  const content = page.getByRole("combobox", { name: "Search file contents" });
  const task = page.getByRole("textbox", { name: "Task" });
  const reader = page.locator('[data-slot="file-reader"]');
  const list = page.getByRole("listbox", { name: "Files" });
  const option = list.getByRole("option");
  const active = (loc) => loc.evaluate((el) => el === document.activeElement);
  const reset = async () => {
    await key("Escape");
    await page.waitForFunction(() => document.activeElement?.matches('[data-slot="task-editor"]'));
  };
  const path = () => new URL(page.url()).pathname;
  const selected = page.locator('[data-slot="sidebar-row"][aria-selected=true]');
  await selected.focus();
  await key("Alt+1");
  check("Option 1 opens Review", await panel("Review").isActive());
  await key("Alt+2");
  check("Option 2 opens Changes", await panel("Changes").isActive());
  await button("New").click();
  await task.fill("Confirm the departure time before sending.");
  await task.evaluate((el) => el.setSelectionRange(8, 21));
  const draft = path();
  const verifyDraft = async () => {
    await task.waitFor();
    await page
      .waitForFunction((el) => el === document.activeElement, await task.elementHandle(), {
        timeout: 1000,
      })
      .catch(() => {});
    return (
      (await task.evaluate(
        (el) =>
          el.value === "Confirm the departure time before sending." &&
          el.selectionStart === 8 &&
          el.selectionEnd === 21 &&
          el === document.activeElement,
      )) && path() === draft
    );
  };
  const files = async (query) => {
    await find.fill(query);
    await option.first().waitFor();
  };
  await key("Meta+Shift+k");
  // No wait for the palette. Even the first letter belongs in Find file.
  await page.keyboard.type("stations.ts");
  const preview = page.locator('[data-file-pane="preview"]');
  const previewLine = preview.locator('[data-line="6"]');
  await previewLine.waitFor();
  const shown = await previewLine.elementHandle();
  await page.keyboard.type(":");
  check(
    "typing the line separator keeps the file preview in place",
    (await option.count()) > 0 && (await shown.evaluate((row) => row.isConnected)),
  );
  await page.keyboard.type("6");
  await find.waitFor();
  check("Command Shift K opens Find file", await active(find));
  check("the first keystrokes go to Find file", (await find.inputValue()) === "stations.ts:6");
  await previewLine.waitFor();
  check(
    "preview loads the checkout's file",
    (await preview.locator('[data-line="6"]').textContent()).includes("Mean tidal range"),
  );
  await key("Enter");
  const pane = reader.locator('[data-file-pane="main"]');
  await pane.locator('[data-line="6"]').waitFor();
  check(
    "Enter opens the complete file",
    (await pane.locator('[data-line="6"]').textContent()).includes("Mean tidal range"),
  );
  const stationFile = join(world.repo, "src/stations.ts");
  const text = await readFile(stationFile, "utf8");
  await writeFile(stationFile, text.replace("Mean tidal range", "Daily tidal range"));
  await key("Meta+Shift+k");
  await files("stations.ts:6");
  await preview.locator('[data-line="6"]').filter({ hasText: "Daily tidal range" }).waitFor();
  await key("Enter");
  await find.waitFor({ state: "hidden" });
  const changed = pane.locator('[data-line="6"]').filter({ hasText: "Daily tidal range" });
  check(
    "reopening a changed file reads the same revision as its new preview",
    await changed.waitFor({ timeout: 2000 }).then(
      () => true,
      () => false,
    ),
  );
  await key("Meta+f");
  const search = reader.getByRole("textbox", { name: "Search in file" });
  await search.fill("brest");
  await key("Escape");
  check("file search consumes Escape", !(await search.isVisible()) && (await reader.isVisible()));
  await reset();
  check("closing the file restores the selected draft text", await verifyDraft());
  await key("Meta+o");
  await files("README.md");
  await key("Enter");
  await reader.locator(".med-live-note .cm-content").waitFor();
  await key("Meta+f");
  await reader.locator(".cm-search input").first().waitFor();
  await key("Escape");
  check("Command O opens Markdown with its own Find", await reader.isVisible());
  await key("Meta+k");
  const searchKeys = dialog.getByRole("combobox");
  await searchKeys.fill("keyboard shortcuts");
  await key("Enter");
  await searchKeys.fill("save note");
  check(
    "the guide includes the Markdown shortcut here",
    await dialog.getByRole("option", { name: "Save note" }).isVisible(),
  );
  await key("Escape");
  await key("Meta+s");
  check("Markdown stays in the live editor", await reader.locator(".med-live-note").isVisible());
  await button("Close file").click();
  await task.waitFor();
  check("a second file also gives the draft back", await verifyDraft());
  await key("Meta+k");
  const query = dialog.getByRole("combobox");
  await query.fill("cmd shift k");
  const selectedOption = dialog.locator('[role="option"][aria-selected="true"]');
  check(
    "searching for the chord names exactly Find file",
    (await selectedOption.innerText()).includes("Find file"),
    await selectedOption.innerText(),
  );
  await key("Enter");
  await find.waitFor();
  await reset();
  check("palette to picker and back preserves the selection", await verifyDraft());
  // Universal Ctags is an optional host dependency. Even on a machine
  // without it, the project picker and its setup hint must be reachable.
  const project = page.getByRole("combobox", { name: "Find symbol in project" });
  const symbol = page.getByRole("combobox", { name: "Find symbol in file" });
  const symbols = page.getByRole("listbox", { name: "Symbols" });
  const tagSetup = page.getByText("Install Universal Ctags", { exact: false });
  await key("Meta+Shift+o");
  await project.fill("predict");
  const predict = symbols.getByRole("option").filter({ hasText: "src/tides.ts" }).first();
  await predict.or(tagSetup).first().waitFor();
  if (await tagSetup.isVisible()) {
    check("missing Ctags gives installation instructions", true);
    await reset();
  } else {
    await key("Enter");
    const original = pane.locator('[data-line="17"][data-selected-line]');
    const destination = pane.locator('[data-line="13"][data-selected-line]');
    await original.waitFor();
    check(
      "project symbols open the declaration",
      (await reader.getAttribute("aria-label")) === "src/tides.ts" &&
        (await original.textContent()).includes("function predict"),
    );
    await key("Meta+Shift+o");
    await symbol.fill("EPOCH");
    await destination.waitFor();
    check("previewing a symbol moves the file behind it", await symbol.isVisible());
    await key("Escape");
    await original.waitFor();
    check("Escape restores the previous line", !(await symbol.isVisible()));
    await key("Meta+Shift+o");
    await symbol.fill("EPOCH");
    await destination.waitFor();
    await key("Enter");
    await symbol.waitFor({ state: "hidden" });
    check("Enter keeps the previewed declaration", await destination.isVisible());
    await key("Meta+Shift+o");
    await symbol.waitFor();
    await page.setViewportSize({ width: 320, height: 460 });
    const close = button("Close symbol picker");
    await close.waitFor();
    const requests = [];
    const track = (r) => {
      if (new URL(r.url()).pathname === "/api/browse/read") requests.push(r.url());
    };
    page.on("request", track);
    await button("Project").click();
    await project.fill("Station");
    await symbols.getByRole("option").filter({ hasText: "src/stations.ts" }).first().waitFor();
    const size = await close.boundingBox();
    check(
      "phone symbol search has a fixed close control and skips hidden previews",
      size.width >= 40 &&
        size.height >= 40 &&
        size.x + size.width <= 320 &&
        (await page.locator('[aria-label="Symbol preview"]').count()) === 0 &&
        requests.length === 0,
    );
    page.off("request", track);
    await close.click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await reset();
    check("symbols return to the same draft selection", await verifyDraft());
  }
  // The working checkout is the disposable demo repository.
  await appendFile(join(world.repo, "src/stations.ts"), "\n// Narrow harbour channel\n");
  await key("Meta+Shift+f");
  await content.fill("Narrow harbour channel");
  await option.first().waitFor();
  check(
    "search identifies an uncommitted working edit",
    (await option.first().innerText()).includes("Narrow harbour channel") &&
      (await page.getByText("Working files", { exact: false }).first().isVisible()),
  );
  await content.fill("Atlantic");
  await option.nth(1).waitFor();
  await option.first().waitFor();
  await key("ArrowDown");
  await key("Enter");
  await pane.locator('[data-line="12"]').waitFor();
  check(
    "content search opens the selected match",
    (await pane.locator('[data-line="12"]').textContent()).includes("Atlantic"),
  );
  await key("Alt+r");
  await content.waitFor();
  check("Option R returns to content search", (await content.inputValue()) === "Atlantic");
  await option.first().waitFor();
  await key("Escape");
  await pane.locator('[data-line="12"]').waitFor();
  await key("Meta+[");
  await page.waitForFunction(() => document.activeElement?.matches('[data-slot="task-editor"]'));
  check("Back returns to the draft before traversing thread history", await verifyDraft());
  // Vault notes load independently. Enter must do exactly what a click on
  // the enabled row does, even if the checkout takes another few seconds.
  const pending = Promise.withResolvers();
  const listing = "**/api/browse/list";
  await page.route(listing, (route) => pending.resolve(route), { times: 1 });
  await Promise.all([page.waitForRequest(listing), key("Meta+Shift+k")]);
  const route = await pending.promise;
  try {
    await find.fill("Harbour list");
    await option.filter({ hasText: "Harbour list.md" }).waitFor();
    await key("Enter");
    await reader.locator(".med-live-note").waitFor();
  } finally {
    await route.continue();
  }
  check(
    "a vault note opens in the same reader",
    (await reader.getAttribute("aria-label")) === "Harbour list.md",
    await reader.getAttribute("aria-label"),
  );
  await key("Alt+w");
  await page.waitForFunction(() => document.activeElement?.matches('[data-slot="task-editor"]'));
  check("Option W closes the file and returns to the draft", await verifyDraft());
  await key("Meta+Shift+k");
  await files("tides.ts");
  await page.setViewportSize({ width: 320, height: 460 });
  await button("Close file picker").waitFor();
  check(
    "the query survives a narrow split",
    (await find.inputValue()) === "tides.ts" && (await active(find)),
  );
  check(
    "a narrow picker reserves space for the query and drops the preview",
    (await find.boundingBox()).width >= 165 && !(await preview.count()),
  );
  await option.first().click();
  await pane.locator('[data-line="1"]').waitFor();
  check(
    "the phone reader fits the screen",
    await reader.evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
  );
  await button("Close file").click();
  await task.waitFor();
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  check(
    "closing on a phone restores the draft",
    await verifyDraft(),
    await task.evaluate((el) =>
      [document.activeElement?.tagName, el.selectionStart, el.selectionEnd].join(" "),
    ),
  );
  await key("Meta+Shift+k");
  await files("tides.ts");
  await option.first().click();
  await pane.locator('[data-line="1"]').waitFor();
  await page.locator('[data-slot="sidebar-toggle"]:visible').click();
  await button("Back").waitFor();
  await key("Meta+f");
  check(
    "a covered reader leaves Find alone",
    (await reader.locator('[aria-label="Search in file"]').count()) === 0,
  );
  await button("Back").click();
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  check(
    "Back from the phone list uncovers the original draft",
    (await task.isVisible()) && (await verifyDraft()),
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await button("Back to thread").click();
  const session = world.glossarySession;
  const view = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  const links = view.locator('[data-slot="thread-file"]');
  const listRequest = (r) => r.path === "/api/browse/list";
  const opened = await page.request.post(origin + "/api/threads/claude-" + session.id + "/open", {
    data: {},
  });
  const { thread } = await opened.json();
  const since = Date.now();
  await page.locator(`[data-sidebar-row="${thread.id}"]`).click();
  const message = page.getByLabel("Prompt input with tokens");
  await message.fill("Keep this question.");
  const reads = (r) => r.path === "/api/browse/read";
  const mark = String.fromCharCode(96);
  const line = mark + "src/tides.ts:13-15" + mark;
  const named = "[Station offset](src/stations.ts#L12)";
  const outside = mark + "../src/tides.ts" + mark;
  const missing = mark + "src/not-here.ts" + mark;
  const url = "[" + mark + "src/tides.ts" + mark + "](https://example.org/docs)";
  // Keep the last citation below the virtual window's overscan. The
  // original link should still own focus after the reader uncovers it.
  for (let i = 1; i <= 35; i++) {
    const at = Date.now() - 11000 + i * 250;
    session.user(at, "Check the harbour entry for station " + i + ".");
    session.assistant(
      at + 100,
      [{ type: "text", text: "The local time for station " + i + " is unchanged." }],
      "end_turn",
    );
  }
  const listGate = Promise.withResolvers();
  await page.route(
    listing,
    async (route) => {
      await listGate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  session.user(Date.now() - 500, "Which lines are important?");
  session.assistant(
    Date.now() - 100,
    [
      {
        type: "text",
        text:
          "Compare " +
          line +
          " and " +
          named +
          ". Skip " +
          outside +
          " and " +
          missing +
          ". See " +
          url +
          ".",
      },
    ],
    "end_turn",
  );
  await session.save();
  try {
    // The long session can arrive while the reader is on the old last
    // reply. Only an explicit jump may follow it.
    const plain = view.locator("code").filter({ hasText: "src/tides.ts:13-15" });
    const bottom = page.locator('[data-slot="jump-to-latest"]');
    await plain.or(bottom).first().waitFor({ timeout: 10000 });
    if (await bottom.isVisible()) await bottom.click();
    await plain.waitFor();
    await plain.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.waitForFunction(() => getSelection()?.toString() === "src/tides.ts:13-15");
    await page.evaluate(() => new Promise(requestAnimationFrame));
  } finally {
    listGate.resolve();
  }
  const source = links.filter({ hasText: "src/tides.ts:13-15" });
  await source.waitFor({ timeout: 10000 });
  check(
    "late file links preserve a passage selected for quoting",
    (await page.evaluate(() => getSelection()?.toString())) === "src/tides.ts:13-15",
  );
  await page.evaluate(() => getSelection()?.removeAllRanges());
  check(
    "the citation is beyond the overscan",
    (await source.boundingBox()).y - (await view.boundingBox()).y > 360,
  );
  check(
    "only confirmed checkout paths are actions",
    (await links.count()) === 2 &&
      (await view.locator('a[href="https://example.org/docs"] button').count()) === 0,
  );
  check(
    "one list for the references, no automatic file reads",
    count(listRequest, since) === 1 && count(reads, since) === 0,
  );
  await source.focus();
  const top = (await source.boundingBox()).y;
  await key("Enter");
  await pane.locator('[data-line="13"][data-selected-line]').waitFor();
  check(
    "a keyboard-opened reference marks its range",
    (await pane.locator('[data-line="15"][data-selected-line]').count()) === 1 &&
      (await pane.locator('[data-line="16"][data-selected-line]').count()) === 0,
  );
  await key("Escape");
  await source.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches('[data-slot="thread-file"]'));
  check(
    "the link keeps its place and the composer keeps its text",
    Math.abs(top - (await source.boundingBox()).y) <= 1 &&
      (await message.inputValue()) === "Keep this question.",
  );
  await key("Meta+f");
  const inThread = page.getByRole("textbox", { name: "Find from newest" });
  await inThread.fill("tides.ts:13");
  check(
    "Find highlights a file reference inside its button",
    await source.evaluate((link) =>
      [...(CSS.highlights.get("med-v2-find-on") ?? [])].some(
        (range) => link.contains(range.startContainer) && range.toString() === "tides.ts:13",
      ),
    ),
  );
  await key("Escape");
  const readGate = Promise.withResolvers();
  const readPath = "**/api/browse/read";
  await page.route(
    readPath,
    async (route) => {
      await readGate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await Promise.all([
      page.waitForRequest(readPath),
      links.filter({ hasText: "Station offset" }).click(),
    ]);
    await key("Meta+k");
    await query.fill("Hide");
  } finally {
    readGate.resolve();
  }
  await pane.locator('[data-line="12"][data-selected-line]').waitFor();
  await page.keyboard.type(" threads");
  check(
    "a delayed file cannot steal focus from a palette",
    (await active(query)) && (await query.inputValue()) === "Hide threads",
  );
  await key("Escape");
  check(
    "a named Markdown link reads the same worktree",
    (await reader.getAttribute("aria-label")) === "src/stations.ts",
  );
  await button("Close stations.ts").click();
  await source.waitFor();
  // The fixture's agent creates a new file after the checkout was listed.
  await writeFile(join(world.sessions.glossary.cwd, "src/flags.ts"), "export const safe = true;\n");
  session.user(Date.now(), "What changed?");
  session.assistant(
    Date.now() + 10,
    [{ type: "text", text: "See " + mark + "src/flags.ts" + mark + " for the flag." }],
    "end_turn",
  );
  await session.save();
  const flag = links.filter({ hasText: "src/flags.ts" });
  await flag.waitFor({ timeout: 10000 });
  check(
    "a new reply can cite a newly created file",
    (await flag.count()) === 1 && count(listRequest, since) === 2,
  );
  check(
    "no file writes or thread submissions",
    count(
      (r) =>
        r.method === "POST" && /\/(threads|messages|write|send|start|new|rename)$/.test(r.path),
    ) === 0,
  );
}
