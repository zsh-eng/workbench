import { sampleAgent } from "./validate-agent.mjs";
// Agent metadata comes from the demo only. No provider receives a prompt.
const names = {
  default: "Default effort",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  persistent: "Persistent",
};
const setting = (id, name, value, options) => ({ id, category: id, name, value, options });
export const codexChoices = {
  model: setting("model", "Model", "astra", [
    { value: "astra", name: "GPT-6 Astra" },
    { value: "fast", name: "Small model" },
    { value: "other", name: "Experimental research model with a long title" },
  ]),
  effort: setting(
    "effort",
    "Effort",
    "medium",
    Object.entries(names).map(([value, name]) => ({ value, name })),
  ),
  efforts: {
    astra: ["low", "medium", "high", "xhigh", "persistent"],
    fast: ["low", "high"],
    other: [],
  },
};
const settle = (page) =>
  page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
function controls(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const model = page.locator('button[aria-label="Model"]');
  const search = page.getByLabel("Search models", { exact: true });
  const level = (name) => page.getByRole("radio", { name, exact: true });
  const close = async () => {
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
  };
  return { button, model, search, level, close };
}

export async function newModel({ page, check, origin }) {
  const { button, model, search, level, close } = controls(page);
  let gate = Promise.withResolvers();
  let source = codexChoices;
  let fail = false;
  const bodies = [];
  await page.route("**/api/agents/codex/choices", async (route) => {
    await gate.promise;
    await route.fulfill(
      fail ? { status: 503, json: { error: { message: "Unavailable" } } } : { json: source },
    );
  });
  await page.route("**/api/threads", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    bodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 409,
      json: { error: { code: "BUSY", message: "Draft retained" } },
    });
  });
  await button("New").click();
  const editor = page.getByRole("textbox", { name: "Task", exact: true });
  await editor.fill("Describe the station guide");
  await page.locator('select[aria-label="Agent"]').selectOption("codex");
  const start = button("Start thread");
  const layout = async () => {
    await settle(page);
    return JSON.stringify(
      await Promise.all(
        [editor, start, page.getByLabel("Where to work")].map((node) => node.boundingBox()),
      ),
    );
  };
  const before = await layout();
  gate.resolve();
  await model.waitFor();
  check("choices arrive without moving the task or the arrow", before === (await layout()));
  check(
    "the host supplies the model and effort",
    (await model.textContent()).includes("GPT-6 Astra") &&
      (await model.textContent()).includes("Medium"),
  );
  await model.click();
  await search.fill("small");
  await search.press("Enter");
  await model.filter({ hasText: "Small model" }).waitFor();
  await model.click();
  await search.waitFor();
  check(
    "a new model restricts levels immediately",
    (await level("High").isVisible()) &&
      !(await level("Persistent").count()) &&
      (await level("Default effort").getAttribute("aria-checked")) === "true",
  );
  await search.fill("astra");
  await search.press("Enter");
  await model.filter({ hasText: "Astra" }).waitFor();
  await model.click();
  await level("Extra high").click();
  await search.press("ArrowRight");
  check(
    "the empty search field steps to Persistent",
    (await level("Persistent").getAttribute("aria-checked")) === "true",
  );
  await close();
  check(
    "Escape closes only the picker",
    new URL(page.url()).pathname.startsWith("/new/") && (await editor.isVisible()),
  );
  fail = true;
  gate = Promise.withResolvers();
  await page.locator('select[aria-label="Agent"]').selectOption("claude");
  await page.locator('select[aria-label="Agent"]').selectOption("codex");
  await model.filter({ hasText: "Persistent" }).waitFor();
  await editor.press("Meta+Enter");
  check(
    "a warm choice is visible but cannot submit before revalidation",
    (await start.isDisabled()) && !bodies.length,
  );
  gate.resolve();
  await button("Retry models").waitFor();
  check("a failed refresh exposes retry even with a warm cache", await start.isDisabled());
  fail = false;
  await button("Retry models").click();
  await model.filter({ hasText: "Persistent" }).waitFor();
  await page.reload();
  await model.filter({ hasText: "Persistent" }).waitFor();
  check(
    "returning to the agent and reloading keep this draft's effort",
    (await model.textContent()).includes("Astra"),
  );
  for (const [width, height] of [
    [320, 568],
    [390, 780],
    [568, 320],
    [1000, 740],
  ]) {
    await page.setViewportSize({ width, height });
    await model.click();
    await search.waitFor();
    await settle(page);
    const fits = await page.getByRole("radiogroup").evaluate((node) =>
      [...node.querySelectorAll("button")].every((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return (
          left >= 0 &&
          top >= 0 &&
          right <= innerWidth &&
          bottom <= innerHeight &&
          el.scrollWidth <= el.clientWidth + 1
        );
      }),
    );
    check(`all effort targets fit at ${width} × ${height}`, fits);
    await close();
  }
  await editor.press("Meta+Enter");
  await page.getByText("Draft retained").waitFor();
  check(
    "only the chosen provider settings go to the first turn",
    bodies.length === 1 &&
      bodies[0].choices?.model === "astra" &&
      bodies[0].choices?.effort === "persistent" &&
      bodies[0].preset === "codex" &&
      !bodies[0].choices?.mode,
  );
  fail = true;
  await page.reload();
  await button("Retry models").waitFor();
  await editor.press("Meta+Enter");
  check(
    "a failed provider does not replace an explicit choice",
    (await start.isDisabled()) && bodies.length === 1,
  );
  fail = false;
  source = { ...codexChoices, efforts: { astra: ["low", "high"] } };
  await button("Retry models").click();
  await page.getByText(/saved choice.*unavailable/).waitFor();
  check("a missing level cannot silently downgrade the draft", await start.isDisabled());
  await button("Use default").click();
  check(
    "the user can explicitly return to the offered default",
    (await start.isEnabled()) && new URL(page.url()).origin === origin,
  );
}

export const modes = {
  ...setting("mode", "Mode", "auto", [
    { value: "auto", name: "Auto", description: "Ask before leaving the checkout" },
    { value: "read-only", name: "Read only", description: "Ask before changes" },
    {
      value: "full",
      name: "Full access",
      description: "Allow all commands",
      confirm: "This example can run any command.",
    },
  ]),
  cycle: ["auto", "read-only", "full"],
};
export const offered = [codexChoices.model, codexChoices.effort, modes];

export async function agentSettings({ page, check, row }) {
  const gate = Promise.withResolvers();
  const slow = Promise.withResolvers();
  const modeChange = Promise.withResolvers();
  const stalled = Promise.withResolvers();
  let hold = false;
  const { actions, publish, holdStream } = await sampleAgent(
    page,
    { settings: offered },
    async (action, state) => {
      if (action.value === "full") await modeChange.promise;
      if (action.value === "persistent") await gate.promise;
      if (hold) await stalled.promise;
      if (action.value === "xhigh") await slow.promise;
      if (action.value === "low") return { error: "Cannot change to Low" };
      return {
        settings: state.settings.map((entry) =>
          entry.id !== action.id
            ? entry
            : {
                ...entry,
                value: action.value,
                ...(action.id === "effort"
                  ? {
                      applies: action.value === "high" ? "next" : "live",
                      notice: action.value === "high" ? "Change deferred." : undefined,
                    }
                  : {}),
              },
        ),
      };
    },
  );
  await row("Daylight saving times").click();
  const { button, model, search, close, level } = controls(page);
  const editor = page.getByLabel("Prompt input with tokens");
  const mode = page.locator('button[aria-label="Mode"]:visible');
  const send = page.locator('[data-slot="send-btn"]');
  const focused = (el) => el.evaluate((el) => el === document.activeElement);
  const label = await page.locator('[data-slot="token-input"]').getAttribute("aria-label");
  await editor.fill("Keep my draft");
  await mode.waitFor();
  // The visual gap includes both triggers' padding, not just the flex gap.
  const [access, picker, chevron, name] = await Promise.all([
    mode.boundingBox(),
    model.boundingBox(),
    mode.locator("svg").last().boundingBox(),
    model.locator("[data-choice-value]").boundingBox(),
  ]);
  const gap = name.x - chevron.x - chevron.width;
  check(
    "permissions and model sit together on the same baseline",
    gap >= 8 &&
      gap <= 20 &&
      Math.abs(access.y + access.height / 2 - picker.y - picker.height / 2) < 1,
    JSON.stringify({ access, picker, gap }),
  );
  await mode.focus();
  await page.keyboard.press("Tab");
  check("Tab follows the visible order from permissions to the model", await focused(model));
  await editor.focus();
  await editor.dispatchEvent("keydown", { key: "Tab", shiftKey: true, isComposing: true });
  await editor.press("Shift+Tab");
  await mode.filter({ hasText: "Read only" }).waitFor();
  check(
    "Shift Tab cycles only from the editor and ignores composition",
    actions.length === 1 && actions[0].value === "read-only" && (await focused(editor)),
  );
  const confirm = page.getByRole("dialog", { name: "Use Full access?" });
  await editor.press("Shift+Tab");
  await confirm.waitFor();
  check(
    "the mode shortcut stops at an explicit warning",
    actions.length === 1 &&
      (await confirm.textContent()).includes("any command") &&
      (await focused(button("Cancel"))),
  );
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  check("Escape cancels and returns to the draft", actions.length === 1 && (await focused(editor)));
  await mode.click();
  await page.getByRole("option", { name: /Full access/ }).click();
  await confirm.waitFor();
  await button("Use Full access").click();
  await page.locator('[data-slot="send-btn"]:disabled').waitFor();
  await row("Forgiving station search").click();
  await editor.fill("Elsewhere");
  check("an outstanding setting belongs only to its own conversation", await send.isEnabled());
  await row("Daylight saving times").click();
  await mode.waitFor();
  check(
    "a permission change stays pending when you switch away and back",
    (await send.isDisabled()) && (await editor.inputValue()) === "Keep my draft",
  );
  const opened = Promise.withResolvers();
  holdStream(opened.promise);
  modeChange.resolve();
  await mode.waitFor({ state: "hidden" });
  check("an old receipt cannot re-enable Send under an unverified mode", await send.isDisabled());
  opened.resolve();
  await mode.filter({ hasText: "Full access" }).waitFor();
  check(
    "a confirmed selection enters only the chosen mode",
    actions.at(-1)?.value === "full" && actions.length === 2,
  );
  await editor.press("Shift+Tab");
  await mode.filter({ hasText: "Auto" }).waitFor();
  await model.click();
  await level("Persistent").waitFor();
  await settle(page);
  // Sample the open menu, after its entrance transform has finished.
  const effortRow = () =>
    level("Persistent").evaluate(async (el) => {
      const transitions = [];
      for (let box = el; box; box = box.parentElement) {
        for (const animation of box.getAnimations()) {
          if (Number.isFinite(animation.effect?.getComputedTiming().endTime))
            transitions.push(animation.finished);
        }
      }
      await Promise.allSettled(transitions);
      return el.getBoundingClientRect().top;
    });
  const toolbar = () =>
    Promise.all([mode, model, send].map(async (control) => (await control.boundingBox()).x));
  const beforeEffort = await effortRow();
  const beforeX = await toolbar();
  await level("Persistent").click();
  await page.waitForFunction(() => document.querySelector('[data-slot="send-btn"]:disabled'));
  check(
    "a pending choice cannot race a reply or claim success",
    (await send.isDisabled()) && !(await model.textContent()).includes("Persistent"),
  );
  check(
    "choices visibly wait for the current change",
    (await level("Low").isDisabled()) && (await mode.isDisabled()) && (await search.isVisible()),
  );
  gate.resolve();
  await model.filter({ hasText: "Persistent · Live" }).waitFor();
  check(
    "Codex can change effort during this turn",
    (await level("Persistent").getAttribute("aria-checked")) === "true" &&
      (await page.getByText("Applies to this turn and future turns.").isVisible()) &&
      (await send.isEnabled()),
  );
  await settle(page);
  const liveEffort = await effortRow();
  const liveX = await toolbar();
  await level("High").click();
  await model.filter({ hasText: "High · Next turn" }).waitFor();
  await settle(page);
  const nextEffort = await effortRow();
  const nextX = await toolbar();
  check(
    "effort notices leave permissions, model and Send in place",
    beforeX.every((x, i) => Math.abs(x - liveX[i]) < 1 && Math.abs(x - nextX[i]) < 1),
    JSON.stringify([beforeX, liveX, nextX]),
  );
  check(
    "live and deferred notices leave the effort buttons under the pointer",
    Math.abs(beforeEffort - liveEffort) < 1 && Math.abs(liveEffort - nextEffort) < 1,
    JSON.stringify([beforeEffort, liveEffort, nextEffort]),
  );
  check(
    "the provider explains deferred effort",
    await page.getByText("Change deferred. Applies next turn.").isVisible(),
  );
  await level("Low").click();
  await page.getByText("Cannot change to Low").waitFor();
  check(
    "a rejected effort leaves the accepted choice checked",
    (await level("High").getAttribute("aria-checked")) === "true",
  );
  await close();
  await button("Dismiss setting error").click();
  await model.click();
  await search.fill("small");
  await search.press("Enter");
  await model.filter({ hasText: "Small model" }).waitFor();
  check(
    "choosing a model by keyboard sends its ID, not the label",
    actions.at(-1)?.id === "model" && actions.at(-1)?.value === "fast",
  );
  check(
    "settings changes preserve the message",
    (await editor.inputValue()) === "Keep my draft" && label === "Prompt composer",
  );
  await model.click();
  await level("Extra high").click();
  await page.locator('[data-slot="send-btn"]:disabled').waitFor();
  publish({
    settings: [
      codexChoices.model,
      { ...codexChoices.effort, value: "xhigh" },
      { ...modes, value: "read-only" },
    ],
  });
  await mode.filter({ hasText: "Read only" }).waitFor();
  slow.resolve();
  await page.locator('[data-slot="send-btn"]:enabled').waitFor();
  check(
    "a delayed POST cannot erase a newer mode selected in another window",
    (await mode.textContent()).includes("Read only"),
  );
  await close();
  publish({ settings: [codexChoices.model, { ...codexChoices.effort, idleOnly: true }, modes] });
  await model.filter({ hasText: "Astra" }).waitFor();
  await model.click();
  check("effort waits where a provider needs an idle turn", await level("High").isDisabled());
  await close();
  publish({ settings: offered });
  await page.evaluate(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => timeout(ms === 25000 ? 300 : ms);
  });
  await model.click();
  hold = true;
  await level("Persistent").click();
  await page.getByText(/Change unconfirmed/).waitFor({ timeout: 4500 });
  hold = false;
  stalled.resolve();
  check(
    "a silent request keeps the choice unconfirmed and restores sending",
    (await send.isEnabled()) && (await level("Medium").isEnabled()),
  );
  await close();
  await button("Dismiss setting error").click();
  const dock = page.locator('[data-slot="reply-dock"]');
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await settle(page);
    const compact = button("Agent settings");
    if (await compact.isVisible()) await compact.click();
    const visible = page.locator('button[aria-label="Model"]:visible');
    await visible.click();
    await level("Persistent").waitFor();
    check(
      `${width} × ${height} keeps the model menu reachable`,
      (await level("Persistent").isEnabled()) && (await send.isVisible()),
    );
    await close();
    if ((await compact.isVisible()) && (await compact.getAttribute("aria-expanded")) === "true")
      await page.keyboard.press("Escape");
    await settle(page);
    if (width === 320) {
      await compact.click();
      const arrowX = async (field) => (await field.locator("svg").last().boundingBox()).x;
      check(
        "both choices in the phone menu end on the same line",
        Math.abs((await arrowX(mode)) - (await arrowX(visible))) < 1,
      );
      await mode.click();
      await page.getByRole("option", { name: /Full access/ }).click();
      await confirm.waitFor();
      await page.keyboard.press("Escape");
      await settle(page);
      check(
        "one Escape dismisses the permission warning and restores focus on a phone",
        !(await confirm.isVisible()) &&
          !(await mode.isVisible()) &&
          ((await focused(editor)) || (await focused(compact))),
      );
    }
    const fits = await dock.evaluate((node) =>
      [...node.querySelectorAll("button")]
        .filter((element) => element.checkVisibility())
        .every((button) => {
          const { left, top, bottom, right } = button.getBoundingClientRect();
          return left >= 0 && top >= 0 && bottom <= innerHeight + 1 && right <= innerWidth + 1;
        }),
    );
    check(`the dock fits ${width} × ${height}`, fits);
    const layout = await page
      .locator('[data-slot="thread-scroll-viewport"]:visible')
      .evaluate((viewport) => {
        const card = document.querySelector('[data-slot="token-input"]');
        const body = viewport.firstElementChild;
        const pane = viewport.getBoundingClientRect(),
          box = card.getBoundingClientRect();
        const text =
          body.getBoundingClientRect().left + parseFloat(getComputedStyle(body).paddingLeft);
        return {
          center: Math.abs(pane.left + pane.right - box.left - box.right),
          inset: Math.abs(card.querySelector("textarea").getBoundingClientRect().left - text),
          overflow: viewport.scrollWidth - viewport.clientWidth,
        };
      });
    check(
      `transcript and reply line up at ${width}px`,
      layout.center <= 1 && layout.inset <= 1 && layout.overflow <= 1,
      JSON.stringify(layout),
    );
  }
  await page.setViewportSize({ width: 320, height: 640 });
  const compact = button("Agent settings");
  const live = { ...codexChoices.effort, value: "persistent", applies: "live" };
  const normal = {
    ...modes,
    value: "default",
    options: [{ value: "default", name: "Default permissions" }, ...modes.options],
  };
  publish({ settings: [codexChoices.model, live, normal] });
  await compact.filter({ hasText: "GPT-6 Astra" }).waitFor();
  check(
    "compact controls show the model and active effort by default",
    (await compact.textContent()).includes("Persistent · Live"),
  );
  publish({ settings: [codexChoices.model, live, { ...modes, value: "full" }] });
  await compact.filter({ hasText: "Full access" }).waitFor();
  const readable = () =>
    compact.evaluate((button) =>
      [...button.querySelectorAll("span")].every(
        (label) => !label.clientWidth || label.scrollWidth <= label.clientWidth + 1,
      ),
    );
  check(
    "full access and live effort stay legible at phone width",
    (await compact.textContent()).includes("Persistent · Live") && (await readable()),
  );
  publish({ settings: [codexChoices.model, { ...live, applies: "next" }, normal] });
  await compact.filter({ hasText: "Next turn" }).waitFor();
  check(
    "deferred effort stays legible at phone width",
    (await compact.textContent()).includes("Persistent · Next") && (await readable()),
  );

  // Both the sheet and its picker are in portals. Neither may outlive
  // the button that opened it when the composer changes width.
  await compact.press("Enter");
  await model.press("Enter");
  await search.waitFor();
  await page.setViewportSize({ width: 1460, height: 840 });
  await search.waitFor({ state: "hidden", timeout: 3000 });
  await settle(page);
  check(
    "opening out of the phone layout closes both menus and keeps keyboard focus on settings",
    (await focused(mode)) || (await focused(model)),
  );
  await model.press("Enter");
  await search.waitFor();
  await page.setViewportSize({ width: 390, height: 820 });
  await compact.waitFor();
  await settle(page);
  check(
    "a narrow composer takes focus from a disappearing picker without losing the draft",
    !(await search.isVisible()) &&
      (await focused(compact)) &&
      (await editor.inputValue()) === "Keep my draft",
  );
  await editor.focus();
  await page.setViewportSize({ width: 1460, height: 840 });
  await mode.waitFor();
  check("resizing around a draft leaves focus in the message box", await focused(editor));

  // Phone and desktop remember their own panels. A resize can put the
  // entire composer behind the phone's review while a menu is still open.
  const phone = { width: 390, height: 820 };
  const desktop = { width: 1900, height: 840 };
  const covered = async () => {
    await page.setViewportSize(phone);
    await editor.waitFor({ state: "hidden" });
    await settle(page);
  };
  await page.setViewportSize(phone);
  await page.locator('button[aria-label="Review"][aria-pressed]').click();
  await editor.waitFor({ state: "hidden" });
  const documentView = page.locator('[data-slot="review-file"] [data-slot="document-scroller"]');
  await documentView.waitFor();
  await page.setViewportSize(desktop);
  await model.press("Enter");
  await search.waitFor();
  await covered();
  check(
    "the phone review takes keyboard focus as the model menu closes",
    !(await search.isVisible()) && (await focused(documentView)),
  );
  await page.setViewportSize(desktop);
  const beforeCover = actions.length;
  await mode.click();
  await page.getByRole("option", { name: /Full access/ }).click();
  await confirm.waitFor();
  await covered();
  check(
    "a covered permission dialog cannot block the review",
    (await page.locator("dialog:modal").count()) === 0,
  );
  await page.setViewportSize(desktop);
  await mode.waitFor();
  check(
    "covering a warning cancels the choice and preserves the draft",
    !(await confirm.isVisible()) &&
      actions.length === beforeCover &&
      (await mode.textContent()).includes("Default permissions") &&
      (await editor.inputValue()) === "Keep my draft",
  );
}
