import { putPicture } from "./validate-pictures.mjs";

// Keep real session and transcript events. Only the owned state and the
// user's actions on the simulated agent terminate at the browser.
export async function sampleAgent(page, initial, handle) {
  let state = {
    preset: "codex",
    name: "Codex",
    sessionId: "sample",
    status: "working",
    commands: [],
    turns: 2,
    settings: [],
    images: true,
    ...initial,
  };
  const actions = [];
  let socket;
  let key;
  let delay;
  const publish = (patch) => {
    state = { ...state, ...patch };
    socket.send(`event: ${key}:state\ndata: ${JSON.stringify(state)}\n\n`);
  };
  await page.routeWebSocket("**/api/live", (route) => {
    socket = route;
    route.connectToServer();
  });
  await page.route("**/api/live/*", async (route) => {
    const item = route.request().postDataJSON()?.open?.[0];
    if (!item?.path?.endsWith("/owned/events")) return route.continue();
    await delay;
    key = item.key;
    publish({});
    await route.fulfill({ json: { channels: [{ key, status: 200 }] } });
  });
  await page.route("**/owned", async (route) => {
    const action = route.request().postDataJSON();
    actions.push(action);
    const result = await handle(action, state, actions);
    if (result.error) {
      return route.fulfill({
        status: 409,
        json: { error: { message: result.error, code: "BUSY" } },
      });
    }
    state = { ...state, ...result };
    return route.fulfill({ json: state });
  });
  await page.reload();
  return {
    actions,
    publish,
    holdStream(promise) {
      delay = promise;
    },
  };
}

export async function questions({ page, row, check }) {
  const source = {
    question: "Which tide table should I use?",
    header: "Source",
    options: [
      { label: "Station table", description: "Use the latest station readings." },
      { label: "Weekly chart", description: "Stick to the original chart." },
    ],
  };
  const format = {
    question: "Which sections should I keep?",
    multiSelect: true,
    options: [{ label: "Currents" }, { label: "Forecast" }, { label: "Routes" }],
  };
  const ask = (id, questions) => ({
    id,
    questions,
    title: "Codex asks",
    options: [
      { id: "answer", name: "Answer", kind: "allow_once" },
      { id: "decline", name: "Skip", kind: "reject_once" },
    ],
  });
  const { actions, publish } = await sampleAgent(
    page,
    { permission: ask("one", [source]) },
    (action, _, sent) =>
      action.id === "two" && sent.length === 2
        ? { error: "Agent still starting" }
        : { permission: undefined },
  );
  await row("Daylight saving times").click();
  const input = page.getByLabel("Prompt input with tokens");
  const card = page.getByRole("group", { name: "Question", exact: true });
  const reply = card.getByRole("button", { name: "Answer" });
  const picked = (name) => card.getByRole("button", { name }).getAttribute("aria-pressed");
  const other = (question) => card.getByLabel("Your answer to " + question.question);
  const hidden = () => card.waitFor({ state: "detached" });
  const key = (chord) => page.keyboard.press(chord);
  await card.waitFor();
  check(
    "a question shows its prompt, choices and descriptions",
    (await card.getByText(source.question).isVisible()) &&
      (await card.getByText(source.options[0].description).isVisible()),
  );
  await input.fill("Passage ");
  await key("2");
  check(
    "numbers in a reply still type",
    (await input.inputValue()) === "Passage 2" && !actions.length,
  );
  await input.fill("");
  await input.dispatchEvent("keydown", { isComposing: true, key: "1" });
  check("composition cannot take a choice", !actions.length);
  await key("2");
  await hidden();
  check(
    "a single choice answers directly from the empty prompt",
    actions.length === 1 &&
      actions[0].answers[source.question] === "Weekly chart" &&
      actions[0].option === "answer",
  );
  publish({ permission: ask("two", [source, format]) });
  await reply.waitFor();
  await card.getByRole("button", { name: /Station table/ }).click();
  check("a partial set cannot be submitted", await reply.isDisabled());
  await input.focus();
  await key("3");
  await key("1");
  await key("4");
  check(
    "the key after the last option focuses a custom answer",
    await other(format).evaluate((input) => input === document.activeElement),
  );
  await page.keyboard.type("Wind, swell");
  await key("Enter");
  await card.getByRole("alert").waitFor();
  check(
    "an agent error keeps the choices and free text",
    (await picked("Routes")) === "true" && (await other(format).inputValue()) === "Wind, swell",
  );
  await reply.click();
  await hidden();
  check(
    "both answers go with their questions, in choice order",
    actions.length === 3 &&
      actions[2].answers[source.question] === "Station table" &&
      actions[2].answers[format.question] === "Currents, Routes, Wind, swell",
  );
  check(
    "focus returns to the reply",
    await input.evaluate((input) => input === document.activeElement),
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await input.fill("An unrelated reply");
  publish({
    permission: ask(
      "three",
      Array.from({ length: 7 }, (_, i) => ({ ...source, question: source.question + " " + i })),
    ),
  });
  await card.waitFor();
  const bounds = await card.boundingBox();
  check(
    "on a phone, long requests scroll above their actions",
    bounds.x >= 0 &&
      bounds.x + bounds.width <= 320 &&
      bounds.height <= 265 &&
      (await reply.evaluate((btn) => btn.getBoundingClientRect().bottom <= innerHeight)),
  );
  await input.fill("A long unsent reply.\n".repeat(10));
  await putPicture(input);
  await page.getByRole("button", { name: "Show attachment 1" }).waitFor();
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [390, 715],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const reads = await card
      .getByRole("button", { name: /Station table/ })
      .first()
      .evaluate((option) => {
        const r = option.getBoundingClientRect();
        const heading = option.parentElement.querySelector("div");
        const h = heading.getBoundingClientRect();
        return (
          option.contains(document.elementFromPoint(r.left + 18, (r.top + r.bottom) / 2)) &&
          heading.contains(document.elementFromPoint(h.left + 20, (h.top + h.bottom) / 2))
        );
      });
    const visibleText = await input.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + 15, r.top + 12));
    });
    check(
      `${width} × ${height} shows the question, a selectable answer and the reply text`,
      reads && visibleText,
      JSON.stringify({ reads, visibleText }),
    );
    const rects = await page.evaluate(() =>
      [
        document.querySelector('[data-slot="send-btn"]'),
        ...document.querySelectorAll('[data-slot="question-card"] button:not([aria-pressed])'),
      ].map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return {
          left,
          top,
          right,
          bottom,
          reachable: el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
        };
      }),
    );
    check(
      `${width} × ${height} keeps send, skip and answer in reach with a long reply and screenshot`,
      rects.length === 3 &&
        rects.every(
          (r) => r.left >= 0 && r.top >= 0 && r.right <= width && r.bottom <= height && r.reachable,
        ),
      JSON.stringify(rects),
    );
  }
  await page.getByRole("button", { name: "Remove attachment 1" }).click();
  await input.fill("An unrelated reply");
  await card.getByRole("button", { name: "Skip" }).click();
  await hidden();
  check(
    "Skip uses the agent's actual decline id and leaves the reply alone",
    actions.length === 4 &&
      actions[3].option === "decline" &&
      !actions[3].answers &&
      (await input.inputValue()) === "An unrelated reply",
  );
  publish({ permission: ask("four", [{ ...source, options: [] }]) });
  await other(source).fill("Station 18");
  await key("Enter");
  await hidden();
  check(
    "a question without options accepts a written answer",
    actions[4]?.answers[source.question] === "Station 18",
  );
  publish({ permission: ask("five", [source, format]) });
  await other(source).fill("Station 5");
  await key("Enter");
  await key("2");
  check(
    "Enter advances from custom text to the next question's number keys",
    (await other(source).inputValue()) === "Station 5" && (await picked("Forecast")) === "true",
  );
  await reply.click();
  await hidden();
  check(
    "the typed and numbered answers remain separate",
    actions[5]?.answers[source.question] === "Station 5" &&
      actions[5]?.answers[format.question] === "Forecast",
  );
}
