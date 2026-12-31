// Use the same paged Claude transcript and keep-alive stream as a real review.
export async function continuity({ page, world, row, origin, check }) {
  const session = world.glossarySession;
  // Keep the numbered conversation strictly after the fixture's
  // existing prompts. Otherwise a slow host start can interleave one.
  const start = Date.now() - 12000;
  for (let i = 1; i <= 500; i++) {
    session.user(start + i * 20, "Check station " + i + " for the morning crossing.");
    if (i === 380) {
      await session.step(
        {
          think:
            "Review the harbour logs.\n" +
            "Morning reading in local time.\n".repeat(40) +
            "Harbour gauge verified.",
        },
        start + i * 20 + 5,
      );
    }
    session.assistant(
      start + i * 20 + 10,
      [
        {
          type: "text",
          text:
            "Station " +
            i +
            " uses local time. The morning tide arrives at **09:15**.\n\nTide marker " +
            i +
            ".",
        },
      ],
      "end_turn",
    );
  }
  await session.save();
  const response = await page.request.post(origin + "/api/threads/claude-" + session.id + "/open", {
    data: {},
  });
  const { thread } = await response.json();
  const long = page.locator(`[data-sidebar-row="${thread.id}"]`);
  const view = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  const pill = page.locator('[data-slot="jump-to-latest"]');
  const earlier = page.getByRole("button", { name: "Load earlier messages" });
  const settle = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });
  const first = () =>
    view.evaluate((box) => {
      const b = box.getBoundingClientRect();
      for (const el of box.querySelectorAll("[data-turn-measure-id]")) {
        const r = el.getBoundingClientRect();
        if (r.bottom > b.top && r.top < b.bottom)
          return { id: el.dataset.turnMeasureId, top: r.top - b.top };
      }
      throw Error("blank transcript");
    });
  const saved = async (label, before) => {
    await settle();
    const after = await first();
    check(
      label,
      before.id === after.id && Math.abs(before.top - after.top) <= 1,
      JSON.stringify({ before, after }),
    );
  };
  // The previously selected thread can still be resolving its file links
  // when we click. Count reads for this checkout, including any speculative
  // read before the last page of the transcript is positioned.
  const listed = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/browse/list")
      listed.push(req.postDataJSON()?.source?.repo);
  });
  await long.click();
  const end = page.getByText("Tide marker 500.", { exact: true });
  await end.waitFor();
  await settle();
  check(
    "opens at latest",
    (await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1)) &&
      !(await pill.isVisible()),
  );
  check(
    "opening ordinary replies does not list their checkout",
    !!thread.checkout && listed.every((repo) => repo && repo !== thread.checkout),
    JSON.stringify({ listed, checkout: thread.checkout }),
  );
  const composer = page.getByLabel("Prompt input with tokens");
  const key = (chord) => page.keyboard.press(chord);
  const selected = view.locator('[data-slot="session-turn"][data-highlighted="true"]');
  const focused = (loc) => loc.evaluate((el) => document.activeElement === el);
  const longDraft = "Check both crossings.\n".repeat(32);
  await composer.fill(longDraft);
  await settle();
  check(
    "a growing composer leaves the latest reply visible",
    (await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1)) &&
      !(await pill.isVisible()),
  );
  await composer.fill("");
  await composer.focus();
  await page.keyboard.type("[UTC]");
  check(
    "brackets in a draft are text",
    (await composer.inputValue()) === "[UTC]" && !(await selected.count()),
  );
  await key("Escape");
  check("Escape moves from writing to the conversation", await focused(view));
  const step = async (chord, pattern, name) => {
    await key(chord);
    await settle();
    const text = (await selected.allInnerTexts()).join("");
    check(name, pattern.test(text) && (await focused(view)), text.slice(0, 70));
  };
  // A second Find should select the open query even after moving back to
  // the conversation. Escape from the composer dismisses Find first.
  const find = page.getByRole("textbox", { name: "Find from newest" });
  await key("Meta+f");
  await find.fill("gauge verified");
  await settle();
  const detail = view
    .locator('[data-slot="tool-detail"]')
    .filter({ hasText: "Harbour gauge verified" });
  await detail.waitFor({ timeout: 3000 });
  const result = await detail.evaluate((output) => {
    const range = [...(CSS.highlights.get("med-v2-find-on") ?? [])].find((r) =>
      output.contains(r.startContainer),
    );
    if (!range) return null;
    const line = range.getBoundingClientRect();
    const area = output.getBoundingClientRect();
    const view = output.closest('[data-slot="thread-scroll-viewport"]').getBoundingClientRect();
    return {
      match: range.toString(),
      visible:
        line.top >= Math.max(area.top, view.top) - 1 &&
        line.bottom <= Math.min(area.bottom, view.bottom) + 1,
      inner: output.scrollTop,
    };
  });
  check(
    "Find reveals a line inside long folded output outside the virtual window",
    result?.visible &&
      result.match === "gauge verified" &&
      result.inner > 0 &&
      (await focused(find)),
    JSON.stringify(result),
  );
  const closeStep = detail.locator("..").getByRole("button");
  await page.emulateMedia({ reducedMotion: "reduce" });
  check(
    "the disclosure arrow stays still with reduced motion",
    await closeStep.evaluate((button) =>
      [...button.querySelectorAll("*")].every((el) => {
        const style = getComputedStyle(el);
        return style.transitionProperty !== "transform" || style.transitionDuration === "0s";
      }),
    ),
  );
  await closeStep.click();
  check("a reader can close the matched tool", !(await detail.count()));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await find.press("Enter");
  await settle();
  check("another explicit step reveals closed output again", await detail.isVisible());
  await view.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await settle();
  check("scrolling away from a single result leaves it off screen", !(await detail.count()));
  await key("Enter");
  await settle();
  check("Enter returns to a lone result", (await focused(find)) && (await detail.isVisible()));
  await key("Escape");
  check(
    "Escape clears the highlight and keeps the result readable",
    (await detail.isVisible()) &&
      (await focused(view)) &&
      (await page.evaluate(() => !CSS.highlights.has("med-v2-find-on"))),
  );
  await key("Meta+f");
  await find.fill("Tide marker 500.");
  await settle();
  check(
    "another search returns to the latest reply",
    (await end.isVisible()) && (await focused(find)),
  );
  await find.fill("Tide");
  await view.focus();
  await key("Meta+f");
  check(
    "repeating Find refocuses and selects the query",
    await find.evaluate(
      (el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === 4,
    ),
  );
  await composer.focus();
  await key("Escape");
  check(
    "Escape closes Find before leaving the message box",
    !(await find.isVisible()) && (await focused(composer)),
  );
  await key("Escape");
  await key("End");
  await settle();
  await step("BracketLeft", /Tide marker 500/, "left bracket picks the last reply");
  await step("Shift+BracketLeft", /Check station 500/, "left brace reaches the last prompt");
  check(
    "the prompt alone carries the keyboard focus ring",
    await selected.evaluate((node) => {
      const view = node.closest('[data-slot="thread-scroll-viewport"]');
      const bubble = node.querySelector("[data-quote-source]");
      return (
        getComputedStyle(view).outlineStyle === "none" &&
        getComputedStyle(node).outlineStyle === "none" &&
        getComputedStyle(bubble).outlineStyle === "solid"
      );
    }),
  );
  await step("Shift+BracketLeft", /Check station 499/, "left brace skips the reply");
  await step("BracketRight", /Tide marker 499/, "right bracket reaches the next reply");
  await step("Shift+BracketRight", /Check station 500/, "right brace steps to the next prompt");
  const bracket = (key, ctrlKey) =>
    view.evaluate(
      (el, modifiers) =>
        !el.dispatchEvent(
          new KeyboardEvent("keydown", {
            ...modifiers,
            altKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      { key, ctrlKey },
    );
  const option = await bracket("{", false);
  await settle();
  check(
    "Option can produce a brace in the conversation",
    option && /Check station 499/.test(await selected.innerText()),
  );
  const altGr = await bracket("]", true);
  await settle();
  check(
    "AltGr can produce a bracket in the conversation",
    altGr && /Tide marker 499/.test(await selected.innerText()),
  );
  await key("Enter");
  check(
    "Enter focuses the composer without sending",
    (await focused(composer)) &&
      (await composer.inputValue()) === "[UTC]" &&
      !(await selected.count()),
  );
  await view.evaluate((el) => {
    el.scrollTop = el.scrollHeight * 0.42;
  });
  await settle();
  const middle = await first();
  await composer.fill(longDraft);
  await saved("growing a draft keeps the passage", middle);
  // Queue from the middle twice. Only this world's mock session sees the inbox.
  for (const text of [
    "Check tomorrow too.\nKeep the list.\n\n  1. Departures\n  2. Arrivals",
    "Include the evening crossing",
  ]) {
    const queued = page.waitForResponse(
      (r) => r.url().endsWith("/agent/messages") && r.request().method() === "POST",
      { timeout: 6000 },
    );
    await composer.fill(text);
    await composer.press("Enter");
    const accepted = await queued;
    check(
      "demo inbox accepts the reply and its line breaks",
      accepted.ok() && (await accepted.json()).message.text === text,
    );
    await saved("sending keeps the passage", middle);
  }
  await key("Meta+f");
  await find.fill("Evening crossing included");
  await settle();
  const whileFinding = await first();
  session.user(Date.now(), "Include the evening crossing");
  session.assistant(
    Date.now() + 100,
    [{ type: "text", text: "Evening crossing included." }],
    "end_turn",
  );
  await session.save();
  await page.getByText("New output below", { exact: true }).waitFor({ timeout: 10000 });
  await saved("a new matching reply keeps the passage", whileFinding);
  check(
    "a first streamed result waits for an explicit step",
    (await focused(find)) && !(await selected.count()),
  );
  await key("Escape");
  await saved("incoming output keeps the passage", middle);
  await row("Daylight saving times").click();
  await page
    .getByText(/One choice for you/)
    .first()
    .waitFor();
  await long.click();
  await pill.waitFor();
  await saved("restores the virtual window", middle);
  check("static return has a neutral action", (await pill.innerText()).trim() === "Jump to latest");
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
  await earlier.waitFor({ timeout: 6000 });
  await settle();
  // The first visible reply can gain a folded work section as the page
  // joins it. Track the text itself, even when its enclosing turn changes ID.
  const marker = page.getByText(/^Tide marker \d+\.$/).first();
  const title = await marker.innerText();
  const passage = page.getByText(title, { exact: true });
  const y = () => passage.evaluate((el) => el.getBoundingClientRect().top);
  const before = await y();
  // Force the old request to finish after a thread switch. Never substitute a response.
  const lookup = /\/page\?before=/;
  const gate = Promise.withResolvers();
  await page.route(
    lookup,
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const started = page.waitForRequest(lookup, { timeout: 6000 });
  try {
    const label = page.getByText("Loading earlier messages…", { exact: true });
    const bounds = await earlier.boundingBox();
    check(
      "history: the full reading column opens earlier messages",
      await earlier.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const column = el.parentElement.getBoundingClientRect();
        return (
          box.height >= 44 &&
          Math.abs(box.width - column.width) < 1 &&
          getComputedStyle(el).justifyContent === "center"
        );
      }),
    );
    await earlier.click();
    await started;
    check("history: no flash on the first frame of a page read", await label.isHidden());
    const busy = page.getByRole("button", { name: "Loading earlier messages…" });
    await busy.waitFor({ timeout: 2500 });
    const next = await busy.boundingBox();
    check(
      "history: slow reads announce progress without resizing the target",
      !!bounds &&
        !!next &&
        bounds.x === next.x &&
        bounds.width === next.width &&
        bounds.height === next.height,
    );
    await row("Daylight saving times").click();
    await page
      .getByText(/One choice for you/)
      .first()
      .waitFor();
  } finally {
    gate.resolve();
  }
  await long.click();
  await earlier.waitFor({ timeout: 8000 });
  await settle();
  check(
    "switch cancels the outstanding page and restores the top",
    Math.abs((await y()) - before) <= 1,
  );
  const read = page.waitForResponse((r) => r.url().includes("/page?before="));
  await earlier.click();
  check("host supplies the older page", (await read).ok());
  await page
    .getByRole("button", { name: /earlier messages/ })
    .waitFor({ state: "detached", timeout: 6000 });
  await settle();
  const after = await y();
  check(
    "prepending a page keeps the visible reply",
    Math.abs(before - after) <= 1,
    JSON.stringify({ title, before, after }),
  );
  check("history is not new output", (await pill.innerText()).trim() === "Jump to latest");
  // Reopen the tail without the page just loaded. A backward keyboard
  // step should fetch it and place the preceding prompt in view.
  const atOldest = async () => {
    await page.reload();
    await long.click();
    await earlier.waitFor({ timeout: 6000 });
    await end.waitFor();
    await settle();
    await view.evaluate((el) => {
      el.scrollTop = 0;
    });
    await settle();
    await view.focus();
  };
  await atOldest();
  const pause = Promise.withResolvers();
  await page.route(
    lookup,
    async (route) => {
      await pause.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const loading = page.waitForRequest(lookup, { timeout: 6000 });
  const loaded = page.waitForResponse(lookup, { timeout: 8000 });
  let place;
  try {
    await key("Shift+BracketLeft");
    await loading;
    await view.hover();
    await page.mouse.wheel(0, 450);
    await page.waitForFunction(
      () => document.querySelector('[data-slot="thread-scroll-viewport"]').scrollTop > 100,
    );
    await settle();
    // Older pages can uncover the subagent bar, moving the viewport's
    // top. Compare a fully visible line on the screen, not the first clip.
    place = await view.evaluate((box) => {
      const { top, bottom } = box.getBoundingClientRect();
      for (const line of box.querySelectorAll("[data-role=user]")) {
        const row = line.getBoundingClientRect();
        if (row.top >= top + 50 && row.bottom <= bottom)
          return { text: line.innerText, y: row.top };
      }
      throw Error("No visible prompt after scrolling");
    });
  } finally {
    pause.resolve();
  }
  await loaded;
  await earlier.waitFor({ state: "detached", timeout: 6000 });
  await settle();
  const restored = await view
    .locator("[data-role=user]")
    .filter({ hasText: place.text })
    .boundingBox();
  check(
    "scrolling cancels a pending keyboard jump",
    restored && Math.abs(restored.y - place.y) <= 1,
    JSON.stringify({ before: place.y, after: restored?.y }),
  );
  check("no stale keyboard mark", (await selected.count()) === 0);
  await atOldest();
  const number = (s) => Number(/Check station (\d+)/.exec(s)?.[1]);
  const oldest = number(await view.locator('[data-role="user"]').first().innerText());
  await view.focus();
  const older = page.waitForResponse(lookup, { timeout: 6000 });
  await key("Shift+BracketLeft");
  await older;
  await selected.waitFor({ timeout: 3000 });
  await settle();
  const spot = await selected.innerText();
  const intersects = await selected.evaluate((el) => {
    const v = el.closest('[data-slot="thread-scroll-viewport"]').getBoundingClientRect();
    const row = el.getBoundingClientRect();
    return row.top >= v.top && row.top < v.bottom;
  });
  check(
    "previous prompt crosses a loaded page boundary",
    number(spot) === oldest - 1 && intersects && (await focused(view)),
    oldest + " to " + spot.slice(0, 60),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pill.click();
  await end.waitFor();
  await settle();
  check(
    "jump reaches the last reply",
    (await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1)) &&
      !(await pill.isVisible()),
  );
  await page.keyboard.press("Meta+k");
  await page.getByRole("dialog").locator("input").fill("Open workspace in Classic");
  const opened = page.context().waitForEvent("page");
  await page.keyboard.press("Enter");
  const classic = await opened;
  try {
    await classic.waitForURL(
      (url) =>
        url.pathname === "/review/" + thread.id && url.searchParams.get("view") === "classic",
    );
    await classic.getByRole("navigation", { name: "Sessions" }).waitFor();
    const reply = classic.getByText("Tide marker 500.", { exact: true }).first();
    await reply.waitFor({ timeout: 8000 });
    check(
      "Classic opens the current thread in a separate tab",
      (await reply.isVisible()) && (await end.isVisible()),
    );
  } finally {
    await classic.close();
  }
}
