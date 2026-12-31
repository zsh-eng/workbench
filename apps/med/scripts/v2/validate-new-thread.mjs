// This runs only on the validator's temporary, generated demo world. The
// success path is in focus. Here even the delayed start never leaves the page.
export async function newThread({ page, check, dialog, origin, count }) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Task", exact: true });
  const drafts = page.locator('[data-slot="thread-draft"]');
  const route = () => new URL(page.url()).pathname;
  const focused = (el) => el.evaluate((node) => node === document.activeElement);
  const settle = () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  // Native selects hide their text overflow. Measure one with only the
  // default worktree label, without a long branch affecting its width.
  const worktreeFits = () =>
    page.getByLabel("Where to work").evaluate(async (select) => {
      await document.fonts.ready;
      const sample = select.cloneNode(false);
      sample.append(select.querySelector('option[value="new"]').cloneNode(true));
      Object.assign(sample.style, {
        position: "fixed",
        visibility: "hidden",
        width: "max-content",
      });
      select.after(sample);
      const fits = sample.offsetWidth <= select.clientWidth;
      sample.remove();
      return fits;
    });
  const first = "Read the station guide.\n  Keep the local crossing times.  ";
  await page.locator('[data-slot="bar-repo"]').click();
  await page.getByRole("menuitem", { name: /New thread in/ }).click();
  await editor.waitFor();
  await settle();
  check(
    "repository menu opens a page with focus",
    route() === "/new" && (await focused(editor)) && (await dialog.count()) === 0,
  );
  await editor.press("Escape");
  await settle();
  check(
    "Escape restores the repository trigger",
    await focused(page.locator('[data-slot="bar-repo"]')),
  );
  await button("New").click();
  check("New worktree fits in the desktop row", await worktreeFits());
  await page.getByLabel("Where to work").selectOption("local");
  await editor.click();
  await editor.evaluate((el) => (window.originalTask = el));
  await editor.pressSequentially("Read");
  check(
    "first character keeps the same editor, selection and focus",
    await editor.evaluate(
      (el) =>
        el === window.originalTask && document.activeElement === el && el.selectionStart === 4,
    ),
  );
  await editor.fill("");
  await settle();
  check(
    "erasing the last character keeps Back and the same editor",
    (await button("Back").isEnabled()) &&
      (await editor.evaluate((el) => el === window.originalTask)),
  );
  await editor.fill(first);
  await settle();
  const path = route();
  check(
    "an opaque address and one local draft",
    /^\/new\/[a-z0-9-]+$/.test(path) &&
      (await drafts.count()) === 1 &&
      (await drafts.innerText()) === "Read the station guide",
  );
  await editor.evaluate((el) => el.setSelectionRange(5, 8));
  await button("Back").click();
  await settle();
  check("Back returns to the thread", route() === "/" && (await editor.count()) === 0);
  await button("Forward").click();
  await editor.waitFor();
  await settle();
  check(
    "Forward returns to the same draft and selection",
    route() === path &&
      (await editor.evaluate((el) => el.selectionStart === 5 && el.selectionEnd === 8)),
  );
  await button("New").click();
  await editor.fill("Check daylight saving");
  await settle();
  const second = route();
  check(
    "a second task has a separate row and address",
    second !== path && (await drafts.count()) === 2,
  );
  await button("Usage").click();
  await page.waitForURL(origin + "/usage");
  await page.goBack();
  await editor.waitFor();
  check(
    "browser Back resumes the draft",
    route() === second && (await editor.inputValue()) === "Check daylight saving",
  );
  await drafts.filter({ hasText: "Read the station guide" }).click();
  await page.waitForURL(origin + path);
  // Hold a real preset response across paint, then make its labels wider
  // than any picker. Check the same targets on either side of the response.
  const gate = Promise.withResolvers();
  const presets = "**/api/agents";
  await page.route(presets, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    for (const agent of data.agents) agent.name += " for seasonal station and tide analysis";
    await gate.promise;
    await route.fulfill({ response, json: data });
  });
  const bounds = async () => {
    await settle();
    const boxes = [];
    for (const target of [editor, page.getByLabel("Where to work"), button("Start thread")])
      boxes.push(await target.boundingBox());
    return JSON.stringify(boxes);
  };
  await page.setViewportSize({ width: 320, height: 720 });
  await page.reload();
  await editor.waitFor();
  const status = page.getByText("Loading agents…");
  await status.waitFor({ state: "attached" });
  check(
    "no flash on fast lookup, feedback on slow lookup",
    await status.evaluate((node) => {
      // Sample the actual animation at both times, independent of machine speed.
      const sample = node.cloneNode(true);
      node.after(sample);
      const [animation] = sample.getAnimations();
      if (!animation) {
        sample.remove();
        return false;
      }
      animation.pause();
      animation.currentTime = 200;
      const hidden = getComputedStyle(sample).visibility === "hidden";
      animation.currentTime = 500;
      const visible = getComputedStyle(sample).visibility === "visible";
      sample.remove();
      return hidden && visible;
    }),
  );
  const initial = await bounds();
  check("New worktree fits at 320px", await worktreeFits());
  gate.resolve();
  await status.waitFor({ state: "detached" });
  check(
    "a long agent name leaves the 320px task and start arrow in place",
    initial === (await bounds()) &&
      (await focused(editor)) &&
      (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
  );
  await page.unroute(presets);
  await page.setViewportSize({ width: 1230, height: 770 });
  await drafts.first().waitFor();
  const where = page.getByLabel("Where to work");
  check(
    "reload restores the exact prompt and checkout choice",
    (await editor.inputValue()) === first &&
      (await where.inputValue()) === "local" &&
      (await drafts.count()) === 2,
  );
  check(
    "editing never started an agent",
    count((r) => r.method === "POST" && r.path === "/api/threads") === 0,
  );
  await page.setViewportSize({ width: 390, height: 720 });
  await button("Show sidebar").click();
  await drafts.filter({ hasText: "Check daylight" }).click();
  await settle();
  check(
    "narrow draft selection closes the list and focuses the editor",
    (await focused(editor)) && (await editor.inputValue()) === "Check daylight saving",
  );
  await button("Discard draft").click();
  check("Keep is the safe default", await focused(button("Keep")));
  await page.keyboard.press("Escape");
  check("Escape cancels only the confirmation", (await focused(editor)) && route() === second);
  await button("Discard draft").click();
  await button("Discard").click();
  await page.waitForURL(origin + "/new");
  check(
    "discard resets only this draft",
    (await editor.inputValue()) === "" && (await focused(editor)),
  );
  await page.setViewportSize({ width: 1230, height: 770 });
  await drafts.first().waitFor();
  check(
    "other draft survives",
    (await drafts.count()) === 1 && (await drafts.innerText()) === "Read the station guide",
  );
  await drafts.click();
  await page.waitForURL(origin + path);
  // Hold a success until we navigate away or edit from another window.
  // No POST leaves the demo page.
  let finish;
  await page.route("**/api/threads", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((done) => {
      finish = done;
    });
    await route.fulfill({ status: 200, json: { thread: "held-demo-response" } });
  });
  async function submit() {
    await page.waitForFunction(() => document.querySelector('[aria-label="Start thread"]:enabled'));
    const request = page.waitForRequest(
      (r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/threads",
      { timeout: 5000 },
    );
    await editor.press("Control+Enter");
    const sent = await request;
    return sent.postDataJSON();
  }
  const data = await submit();
  check("start uses the saved choices", data.worktree === false && data.prompt === first.trim());
  await button("Usage").click();
  await page.waitForURL(origin + "/usage");
  finish();
  await drafts.waitFor({ state: "detached" });
  check("a late success removes the sent draft without stealing focus", route() === "/usage");
  await button("New").click();
  await editor.fill("Check the sign convention");
  await submit();
  // A second window has written. Its storage event is still queued.
  await page.evaluate(() => {
    const key = "med:v2:thread-draft:" + location.pathname.slice(1);
    const draft = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(
      key,
      JSON.stringify({ ...draft, prompt: "Also review the chart", updatedAt: draft.updatedAt + 1 }),
    );
  });
  finish();
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Task"]')?.value === "Also review the chart",
  );
  await page.reload();
  await editor.waitFor();
  check(
    "late success preserves another window’s newer text on disk",
    (await editor.inputValue()) === "Also review the chart",
  );

  // A bad answer or unavailable browser storage must leave the task usable.
  await page.unroute("**/api/threads");
  await page.route("**/api/threads", (r) =>
    r.request().method() === "POST" ? r.fulfill({ json: {} }) : r.continue(),
  );
  await submit();
  await page.getByRole("main", { name: "New thread" }).getByRole("alert").waitFor();
  check(
    "failed start keeps task and focus for retry",
    (await focused(editor)) &&
      (await editor.inputValue()) === "Also review the chart" &&
      (await button("Start thread").isEnabled()),
  );
  await button("New").click();
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("med:v2:thread-draft:"))
        throw new DOMException("Storage is full", "QuotaExceededError");
      save.call(this, key, value);
    };
  });
  await editor.fill("Keep this in the window");
  await page.getByText(/Draft kept in this window/).waitFor();
  await editor.press("Escape");
  await drafts.filter({ hasText: "Keep this in the window" }).click();
  check(
    "an unsaved draft is honest and resumable in this window",
    (await editor.inputValue()) === "Keep this in the window" &&
      (await page.getByText(/Draft kept in this window/).isVisible()),
  );
}
