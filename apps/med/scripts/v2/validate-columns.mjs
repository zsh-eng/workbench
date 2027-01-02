// Start from the actual window and let browser layout set the limits.
export async function columns({ page, check, panel, row, world, origin }) {
  const separator = (name) => page.getByRole("separator", { name });
  const list = separator("Resize thread list");
  const panelEdge = separator("Resize right panel");
  const left = page.locator('[data-slot="v2-left-sidebar"]');
  const right = page.locator('[data-slot="v2-right-sidebar"]');
  const message = page.getByLabel("Prompt input with tokens");
  const width = async (node) => Math.round((await node.boundingBox()).width);
  const key = (value) => page.keyboard.press(value);
  const settle = () =>
    page.evaluate(async () => {
      for (let n = 0; n < 5; n++) await new Promise(requestAnimationFrame);
    });
  const windowSize = async (width) => {
    await page.setViewportSize({ width, height: 760 });
    await settle();
  };
  const drag = async (node, delta, cancel = false) => {
    const r = await node.boundingBox();
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 8 });
    if (cancel) await key("Escape");
    await page.mouse.up();
    await settle();
  };
  await windowSize(1440);
  await row("Forgiving station search").click();
  await message.waitFor();
  if (!(await right.isVisible())) await panel("Changes").click();
  await panelEdge.waitFor();
  check("default column widths", (await width(left)) === 272 && (await width(right)) === 440);
  await message.fill("Review the tide table");
  await message.evaluate((input) => input.setSelectionRange(7, 10));
  await drag(list, 64);
  await drag(panelEdge, 40);
  check(
    "both edges drag without a layout gutter",
    (await width(left)) === 336 &&
      (await width(right)) === 400 &&
      (await page
        .locator("main:visible")
        .first()
        .evaluate((el) => el.clientWidth === 704)),
  );
  check(
    "dragging keeps the active editor and its selection",
    await message.evaluate(
      (input) =>
        input === document.activeElement && input.selectionStart === 7 && input.selectionEnd === 10,
    ),
  );
  await drag(list, 38, true);
  check("Escape cancels a drag before writing the width", (await width(left)) === 336);
  await key("Meta+f");
  const query = page.getByRole("textbox", { name: "Find from newest" });
  await query.fill("forgiving");
  await drag(panelEdge, 41, true);
  check(
    "Escape cancels a drag without closing Find",
    (await query.isVisible()) &&
      (await query.evaluate((el) => el === document.activeElement && el.value === "forgiving")),
  );
  if (await query.isVisible()) await key("Escape");
  await list.focus();
  await key("ArrowLeft");
  await panelEdge.focus();
  await key("ArrowRight");
  await settle();
  check(
    "arrows move the divider in the direction pressed",
    (await width(left)) === 320 &&
      (await width(right)) === 384 &&
      (await list.getAttribute("aria-valuenow")) === "320" &&
      (await panelEdge.getAttribute("aria-valuenow")) === "384",
  );
  await key("Meta+b");
  await key("Meta+b");
  await settle();
  check("hiding the list keeps the preferred width", (await width(left)) === 320);
  await panel("Review").click();
  await settle();
  const reviewWidth = await width(right);
  await drag(panelEdge, 50);
  check("the review has its own width", (await width(right)) === reviewWidth - 50);
  await key("Meta+e");
  await settle();
  check(
    "an expanded panel has no divider",
    !(await panelEdge.count()) && (await width(right)) === 1120,
  );
  await key("Escape");
  await settle();
  check(
    "leaving expanded mode restores the review",
    (await width(right)) === reviewWidth - 50 && (await panelEdge.isVisible()),
  );
  await panel("Changes").click();
  await settle();
  check("returning to Changes restores its own width", (await width(right)) === 384);
  await windowSize(900);
  check(
    "the narrowest desktop split leaves room for the conversation",
    (await width(left)) === 300 &&
      (await width(right)) <= 300 &&
      (await width(page.locator("main:visible").first())) >= 300,
  );
  await windowSize(899);
  check(
    "the compact layout offers no invisible resizers",
    !(await list.count()) && !(await panelEdge.count()) && (await message.isVisible()),
  );
  await windowSize(1440);
  check(
    "temporary constraints leave both desktop choices intact",
    (await width(left)) === 320 &&
      (await width(right)) === 384 &&
      (await message.inputValue()) === "Review the tide table",
  );
  await page.reload();
  await list.waitFor();
  await panel("Changes").click();
  await panelEdge.waitFor();
  check(
    "a reload remembers the choices in this window",
    (await width(left)) === 320 && (await width(right)) === 384,
  );
  await panelEdge.focus();
  await key("Meta+Shift+b");
  await settle();
  check(
    "closing from a divider returns focus to its panel button",
    await page
      .getByRole("button", { name: "Show right panel" })
      .evaluate((el) => el === document.activeElement),
  );
  await key("Enter");
  await panelEdge.waitFor();
  await settle();
  await list.dblclick();
  await panelEdge.focus();
  await key("Enter");
  await settle();
  check(
    "double-click or Enter resets only that column",
    (await width(left)) === 272 && (await width(right)) === 440,
  );
  await drag(list, -200);
  await drag(panelEdge, 230);
  check(
    "dragging past the stops keeps both sides accessible",
    (await width(left)) === 220 && (await width(right)) === 280,
  );
  await list.focus();
  await key("Enter");
  await panelEdge.focus();
  await key("Enter");

  // A turn may fill many screens. The words in view matter more than
  // the distance to the start of the message.
  const session = world.glossarySession;
  const now = Date.now();
  const paragraph = (n) =>
    "Harbour " +
    n +
    ". The table uses local time throughout. The mooring office has confirmed the morning crossing. The outer gate opens an hour before high water. Boats return before dark.";
  session.user(now - 2100, "Check the harbour reports");
  session.assistant(
    now - 2000,
    [{ type: "text", text: Array.from({ length: 52 }, (_, i) => paragraph(i + 1)).join("\n\n") }],
    "end_turn",
  );
  await session.save();
  const resp = await page.request.post(origin + "/api/threads/claude-" + session.id + "/open", {
    data: {},
  });
  const { thread } = await resp.json();
  await page.locator(`[data-sidebar-row="${thread.id}"]`).click();
  const mark = page.getByText(paragraph(30), { exact: true });
  await mark.waitFor();
  const view = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  // Also exercise engines without native scroll anchoring.
  await page.addStyleTag({
    content: '[data-slot="thread-scroll-viewport"] {overflow-anchor:none}',
  });
  await windowSize(900);
  await settle();
  const gap = await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  check("a long reply at the bottom stays there through a narrower split", gap <= 1, String(gap));
  await mark.evaluate((el) => {
    const box = el.closest('[data-slot="thread-scroll-viewport"]');
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top + 13;
  });
  await settle();
  const y = async () => (await mark.boundingBox()).y - (await view.boundingBox()).y;
  const original = await y();
  for (const w of [1440, 390, 1440]) {
    await windowSize(w);
    const after = await y();
    check(
      "a long reply keeps paragraph 30 at " + w + "px",
      Math.abs(original - after) < 25,
      JSON.stringify({ original, after }),
    );
  }

  for (const amount of [-480, 480]) {
    await drag(panelEdge, amount);
    check(
      "dragging keeps the passage at " + (await width(right)) + "px",
      Math.abs(original - (await y())) < 25,
    );
  }
}
