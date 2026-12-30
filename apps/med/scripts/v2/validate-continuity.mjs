// Use the same paged Claude transcript and keep-alive stream as a real review.
export async function continuity({ page, world, row, origin, check }) {
  const session = world.glossarySession;
  const start = Date.now() - 510000;
  for (let i = 1; i <= 500; i++) {
    session.user(start + i * 1000, "Check station " + i + " for the morning crossing.");
    session.assistant(
      start + i * 1000 + 200,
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
  await long.click();
  const end = page.getByText("Tide marker 500.", { exact: true });
  await end.waitFor();
  await settle();
  check(
    "opens at latest",
    (await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1)) &&
      !(await pill.isVisible()),
  );
  await view.evaluate((el) => {
    el.scrollTop = el.scrollHeight * 0.42;
  });
  await settle();
  const middle = await first();
  // Queue from the middle twice. Only this world's mock session sees the inbox.
  const composer = page.getByLabel("Prompt input with tokens");
  for (const text of ["Check tomorrow too", "Include the evening crossing"]) {
    const queued = page.waitForResponse(
      (r) => r.url().endsWith("/agent/messages") && r.request().method() === "POST",
      { timeout: 6000 },
    );
    await composer.fill(text);
    await composer.press("Enter");
    check("demo inbox accepts " + text, (await queued).ok());
    await saved("sending keeps the passage", middle);
  }
  session.user(Date.now(), "Include the evening crossing");
  session.assistant(
    Date.now() + 100,
    [{ type: "text", text: "Evening crossing included." }],
    "end_turn",
  );
  await session.save();
  await page.getByText("New output below", { exact: true }).waitFor({ timeout: 10000 });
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
  await earlier.waitFor();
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
    await earlier.click();
    await started;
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
