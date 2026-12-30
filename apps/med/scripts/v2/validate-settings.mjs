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
  const gate = Promise.withResolvers();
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
  await page.locator('select[aria-label="Agent"]').selectOption("claude");
  await page.locator('select[aria-label="Agent"]').selectOption("codex");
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
  const { actions, publish } = await sampleAgent(
    page,
    { settings: offered },
    async (action, state) => {
      if (action.value === "persistent") await gate.promise;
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
  await mode.filter({ hasText: "Full access" }).waitFor();
  check(
    "a confirmed selection enters only the chosen mode",
    actions.at(-1)?.value === "full" && actions.length === 2,
  );
  await editor.press("Shift+Tab");
  await mode.filter({ hasText: "Auto" }).waitFor();
  await model.click();
  await level("Persistent").click();
  await page.waitForFunction(() => document.querySelector('[data-slot="send-btn"]:disabled'));
  check(
    "a pending choice cannot race a reply or claim success",
    (await send.isDisabled()) && !(await model.textContent()).includes("Persistent"),
  );
  gate.resolve();
  await model.filter({ hasText: "Persistent · Live" }).waitFor();
  check(
    "Codex can change effort during this turn",
    (await level("Persistent").getAttribute("aria-checked")) === "true" &&
      (await page.getByText("Applies to this turn and future turns.").isVisible()) &&
      (await send.isEnabled()),
  );
  await level("High").click();
  await model.filter({ hasText: "High · Next turn" }).waitFor();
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
  publish({ settings: [codexChoices.model, { ...codexChoices.effort, idleOnly: true }, modes] });
  await model.filter({ hasText: "Astra" }).waitFor();
  await model.click();
  check("effort waits where a provider needs an idle turn", await level("High").isDisabled());
  await close();
  publish({ settings: offered });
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
    const fits = await dock.evaluate((node) =>
      [...node.querySelectorAll("button")]
        .filter((element) => element.checkVisibility())
        .every((button) => {
          const { left, top, bottom, right } = button.getBoundingClientRect();
          return left >= 0 && top >= 0 && bottom <= innerHeight + 1 && right <= innerWidth + 1;
        }),
    );
    check(`the dock fits ${width} × ${height}`, fits);
  }
}
