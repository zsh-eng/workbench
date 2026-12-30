// All deliveries in this group stop at the browser. The continuity group
// separately sends to the demo host and checks the actual inbox response.
export async function replies({ page, row, check }) {
  const input = page.getByLabel("Prompt input with tokens");
  const send = page.locator('[data-slot="send-btn"]');
  const view = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  const status = page.locator('[data-slot="token-input"] [role="status"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const same = async (text) => (await input.inputValue()) === text;
  const settle = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });
  const target = "Daylight saving times";
  const other = "Forgiving station search";
  await row(target).click();
  await input.waitFor();
  const posts = [];
  const held = Promise.withResolvers();
  const holdNext = Promise.withResolvers();
  await page.route("**/agent/messages", async (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    if (posts.length === 1) return held.resolve(route);
    if (posts.length === 4) return holdNext.resolve(route);
    const rejected = posts.length === 2;
    const message = {
      ...body,
      sessionId: "sample",
      agent: "claude",
      attachmentCount: body.attachments?.length ?? 0,
      createdAt: new Date().toISOString(),
      delivery: rejected ? "failed" : "delivered",
      ...(rejected ? { error: "Demo agent unavailable" } : {}),
    };
    await route.fulfill({ json: { message, state: { messages: [message], drafts: [] } } });
  });
  const key = (chord) => page.keyboard.press(chord);
  const source = "Confirm the tide.\n1. Dover\n\n  2. Brest";
  await input.fill("Confirm the tide.");
  await key("Shift+Enter");
  await page.keyboard.insertText("1. Dover\n\n  2. Brest");
  check(
    "Shift+Enter and pasted lines keep paragraphs and indentation",
    (await same(source)) && posts.length === 0,
  );
  await input.fill("Check @");
  const suggestions = page.getByRole("listbox", { name: "Insert reference token" });
  await suggestions.waitFor();
  await key("Shift+Enter");
  check(
    "a line break never accepts a suggestion",
    (await same("Check @\n")) && !(await suggestions.isVisible()),
  );
  await input.fill(source);
  await key("Enter");
  await status.getByText("Sending…").waitFor();
  const delayed = await held.promise;
  check("a multiline reply goes to the inbox intact", posts[0].text === source);
  await input.fill("My next thought");
  await row(other).click();
  await delayed.fulfill({
    status: 503,
    json: { error: { message: "Unavailable", code: "OFFLINE" } },
  });
  await settle();
  check(
    "a late failure never takes over a different thread",
    (await same("")) && !(await button("Retry message").isVisible()),
  );
  await row(target).click();
  const restore = button("Review unsent reply");
  await restore.waitFor();
  check("an interrupted send leaves the new draft intact", await same("My next thought"));
  await restore.click();
  check(
    "the earlier reply comes back editable, ready to retry",
    (await same(source)) &&
      (await input.evaluate((el) => el === document.activeElement)) &&
      (await button("Retry message").isVisible()),
  );
  await key("Enter");
  await status.getByText(/Demo agent unavailable/).waitFor();
  check("an uncertain retry uses the same ID", posts.length === 2 && posts[0].id === posts[1].id);
  check("a recorded failure restores the message even after HTTP 200", await same(source));
  await send.click();
  await button("Retry message").waitFor({ state: "detached" });
  await settle();
  check(
    "an agent rejection gets a fresh ID on retry",
    posts.length === 3 && posts[1].id !== posts[2].id,
  );
  check(
    "clicking Send leaves the keyboard in the empty editor",
    (await same("")) && (await input.evaluate((el) => el === document.activeElement)),
  );
  await button("Return to draft").click();
  check("the next reply is still its own draft", await same("My next thought"));
  await key("Enter");
  const pending = await holdNext.promise;
  await input.fill("One more detail");
  await key("Enter");
  await status.getByText("Sending 2 replies…").waitFor();
  check("a slow confirmation keeps further messages in order", posts.length === 4);
  await pending.fulfill({
    status: 503,
    json: { error: { message: "Unavailable", code: "OFFLINE" } },
  });
  await status.getByText(/Sending/).waitFor({ state: "hidden" });
  check(
    "a second acknowledgment cannot erase a failed reply",
    posts[4]?.text === "One more detail" && (await same("My next thought")),
  );
  await input.fill("");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.setViewportSize({ width: 390, height: 680 });
  await input.fill("A passage with a lot of text. ".repeat(180));
  await settle();
  const size = await input.evaluate((el) => [
    getComputedStyle(el).fontSize,
    el.scrollWidth - el.clientWidth,
    el.scrollHeight - el.clientHeight,
  ]);
  check(
    "phone text wraps, scrolls within the editor, and leaves room to read",
    size[0] === "16px" && size[1] === 0 && size[2] > 100 && (await view.boundingBox()).height > 260,
    size.join(", "),
  );
  for (const control of [send, button("Add a mention"), button("Quote reply").last()]) {
    const r = await control.boundingBox();
    check(
      "touch area for " + (await control.getAttribute("aria-label")),
      r && r.width >= 40 && r.height >= 40,
    );
  }
  await cdp.detach();
}
