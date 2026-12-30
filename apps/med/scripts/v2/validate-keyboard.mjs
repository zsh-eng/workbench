// Only the fixture host and its own agent run here. The keyboard checks do not
// start a thread, send a message, or confirm a destructive command.
export async function keyboard({ page, check, dialog, panel, count }) {
  const press = (key) => page.keyboard.press(key);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = page.locator('[data-slot="token-input"] input');
  const editor = page.getByRole("textbox", { name: "Task", exact: true });
  const row = page.locator('[data-slot="sidebar-row"][aria-selected="true"]');
  const toggle = page.locator('[data-slot="sidebar-toggle"]');
  const query = dialog.getByRole("combobox");
  const options = dialog.getByRole("option");
  const isActive = (locator) => locator.evaluate((node) => document.activeElement === node);
  const frame = () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  const composingKey = (locator, key, modifiers = {}) =>
    locator.evaluate(
      (node, init) =>
        node.dispatchEvent(
          new KeyboardEvent("keydown", {
            bubbles: true,
            cancelable: true,
            isComposing: true,
            ...init,
          }),
        ),
      { key, ...modifiers },
    );
  const path = () => new URL(page.url()).pathname;
  const selectedOption = () => dialog.locator('[role="option"][aria-selected="true"]');
  const chosen = () => selectedOption().getAttribute("id");
  await row.waitFor();
  await row.focus();
  await press("Shift+Slash");
  await query.waitFor();
  check(
    "question mark opens the shortcut guide outside the editor",
    (await isActive(query)) && (await dialog.getAttribute("aria-label")) === "Keyboard shortcuts",
  );
  const findFile = options.filter({ hasText: "Find file" });
  check(
    "one Find file action lists both shortcuts",
    (await findFile.count()) === 1 && (await findFile.locator("kbd").count()) === 5,
  );
  await query.fill("cmd o");
  check(
    "both shortcuts are searchable",
    (await selectedOption().innerText()).includes("Find file"),
  );
  await query.fill("");
  await press("End");
  check(
    "End selects the last result",
    (await chosen()) === (await options.last().getAttribute("id")),
  );
  await press("Home");
  check(
    "Home returns to the first result",
    (await chosen()) === (await options.first().getAttribute("id")),
  );
  await query.fill("send message");
  await press("Enter");
  check(
    "looking up Send is safe",
    (await dialog.isVisible()) && (await selectedOption().getAttribute("aria-disabled")) === "true",
  );
  await query.fill("hide threads");
  check(
    "the guide shows a separate keycap for each key",
    (await selectedOption().locator("kbd").count()) === 2,
  );
  await press("Escape");
  check("the guide gives focus back to the selected row", await isActive(row));
  const name = await row.getAttribute("data-sidebar-row");
  await press("Shift+F10");
  const menu = page.locator('[data-slot="session-menu"]');
  await menu.waitFor();
  const actions = menu.getByRole("menuitem");
  await press("ArrowUp");
  check("Shift+F10 opens row actions and Up wraps", await isActive(actions.last()));
  await press("Home");
  await press("ArrowDown");
  check("Home then Down focuses the second action", await isActive(actions.nth(1)));
  await press("r");
  const renaming = page.getByRole("textbox", { name: /Rename / });
  await renaming.fill("Cancel this rename");
  await press("Escape");
  await frame();
  check(
    "cancel returns focus without renaming",
    (await isActive(row)) && !(await row.innerText()).includes("Cancel this rename"),
  );
  await press("/");
  const filter = page.getByRole("textbox", { name: "Filter threads" });
  await filter.fill("Daylight saving times");
  await press("Enter");
  await frame();
  check(
    "Enter takes the first filter match and returns to the list",
    (await isActive(row)) &&
      (await row.innerText()).includes("Daylight saving times") &&
      !(await filter.count()),
  );
  await press("Home");
  await press("End");
  const last = page.locator('[data-slot="sidebar-row"]').last();
  check(
    "End selects and focuses the last visible thread",
    (await isActive(last)) && (await last.getAttribute("aria-selected")) === "true",
  );
  await press("Home");
  check("Home returns to the first thread", (await row.getAttribute("data-sidebar-row")) === name);

  await toggle.focus();
  await press("Enter");
  await frame();
  check(
    "the sidebar toggle stays a tab stop after closing",
    (await isActive(toggle)) && (await toggle.getAttribute("aria-pressed")) === "false",
  );
  await press("Meta+b");
  await frame();
  check(
    "Command B brings the sidebar and focus back",
    (await isActive(toggle)) && (await toggle.getAttribute("aria-pressed")) === "true",
  );
  const repo = page.locator('[data-slot="bar-repo"]');
  await repo.focus();
  await press("Enter");
  await press("End");
  check(
    "the repository menu uses the same navigation",
    await isActive(page.getByRole("menuitem").last()),
  );
  await press("Escape");
  check("Escape returns to the repository", await isActive(repo));
  const side = page.locator('[data-slot="v2-right-sidebar"]');
  if (await side.isVisible()) await press("Meta+Shift+b");
  check("Command Shift B can close a panel", !(await side.isVisible()));
  await press("Meta+Shift+b");
  check("Command Shift B can reopen it", await side.isVisible());
  await panel("Review").click();
  await input.fill("An unsent reply");
  await input.evaluate((node) => node.setSelectionRange(3, 9));
  await press("Meta+k");
  await query.waitFor();
  await query.fill("New thread");
  const imeEnter = await composingKey(query, "Enter");
  check("composition in search cannot invoke a command", imeEnter && (await query.isVisible()));
  await press("Escape");
  check(
    "palette restores the reply selection",
    await input.evaluate(
      (node) =>
        node === document.activeElement && node.selectionStart === 3 && node.selectionEnd === 9,
    ),
  );
  await press("Meta+k");
  await query.fill("New thread");
  if (await page.evaluate(() => /mac/i.test(navigator.platform))) {
    await press("Control+k");
    check("Control K remains a text editing key on macOS", await isActive(query));
  }
  await press("Enter");
  await editor.waitFor();
  await press("Escape");
  await frame();
  check(
    "New from the palette restores the reply selection",
    await input.evaluate(
      (node) =>
        node === document.activeElement && node.selectionStart === 3 && node.selectionEnd === 9,
    ),
  );
  const fullscreen = await input.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "f",
        code: "KeyF",
        ctrlKey: true,
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  check(
    "macOS fullscreen does not open Find",
    fullscreen && !(await page.locator('[data-slot="thread-find-bar"]').count()),
  );
  const sent = await composingKey(input, "Enter");
  await press("Shift+Slash");
  await press("Alt+n");
  check(
    "composition, question mark and Option N belong to the writer",
    sent && path() === "/" && !(await dialog.count()) && (await input.inputValue()).includes("?"),
  );
  await row.focus();
  await press("Alt+n");
  await editor.waitFor();
  const task = "Measure the ebb at Port Townsend";
  await editor.fill(task);
  await page.waitForURL(/\/new\/[^/]+$/);
  const address = path();
  const composeStart = await composingKey(editor, "Enter", { metaKey: true });
  const composeExit = await composingKey(editor, "Escape");
  check(
    "draft composition cannot start or dismiss a task",
    composeStart && composeExit && (await isActive(editor)),
  );
  await editor.evaluate((node) => node.setSelectionRange(8, 15));
  await press("Meta+[");
  await input.waitFor();
  check("Back returns to the reply", path() === "/" && (await input.inputValue()).includes("?"));
  await press("Meta+]");
  await editor.waitFor();
  await frame();
  check(
    "Forward restores the draft, caret and focus",
    path() === address &&
      (await editor.evaluate(
        (node) =>
          document.activeElement === node && node.selectionStart === 8 && node.selectionEnd === 15,
      )),
  );
  await press("Meta+k");
  await query.fill("Daylight saving times");
  await press("Enter");
  await input.waitFor();
  check(
    "the command palette switches directly by thread title",
    (await row.innerText()).includes("Daylight saving times"),
  );
  await press("Meta+k");
  await query.fill("Port Townsend");
  await press("Enter");
  await editor.waitFor();
  check(
    "the same search resumes a draft by title",
    path() === address && (await editor.inputValue()) === task && (await isActive(editor)),
  );

  const cdp = await page.context().newCDPSession(page);
  await editor.evaluate((node) => {
    node.setSelectionRange(node.value.length, node.value.length);
    window.composingTask = node;
  });
  await cdp.send("Input.imeSetComposition", { text: "海潮", selectionStart: 2, selectionEnd: 2 });
  await page.setViewportSize({ width: 390, height: 700 });
  await frame();
  await cdp.send("Input.insertText", { text: "海潮" });
  check(
    "an input method survives a split to phone width",
    await editor.evaluate(
      (node) =>
        node === window.composingTask &&
        node === document.activeElement &&
        node.value.endsWith("海潮"),
    ),
  );
  await cdp.detach();
  await press("Meta+k");
  await query.fill("keyboard shortcuts");
  await press("Tab");
  await query.fill("start thread");
  await press("Enter");
  check(
    "the guide describes Start without sending",
    (await query.isVisible()) && (await selectedOption().getAttribute("aria-disabled")) === "true",
  );
  await press("Escape");
  await frame();
  check("closing keyboard help preserves narrow editor focus", await isActive(editor));
  await press("Meta+b");
  await frame();
  const list = page.getByRole("listbox", { name: "Threads" });
  await list.focus();
  await press("ArrowDown");
  check(
    "at phone width, arrow keys browse without replacing the task",
    path() === address && (await isActive(page.locator('[data-slot="sidebar-row"]').first())),
  );
  await press("Enter");
  await input.waitFor();
  check("Enter opens a thread on a phone", path() === "/" && !(await list.count()));
  await press("Meta+b");
  await button("Settings").click();
  await page.waitForURL(/\/settings/);
  await press("Meta+b");
  await button("New").click();
  await editor.fill("Inspect the local settings");
  await press("Meta+b");
  await button("Back").click();
  await frame();
  check(
    "Back from a draft reveals the covered page even with a compact list",
    path() === "/settings" &&
      !(await list.count()) &&
      (await page.getByRole("main", { name: "Settings" }).isVisible()),
  );
  check(
    "no create, send or rename requests",
    count(
      (req) => req.method === "POST" && /\/threads$|\/(messages|send|rename)$/.test(req.path),
    ) === 0,
  );
}
