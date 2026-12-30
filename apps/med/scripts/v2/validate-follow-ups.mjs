import { sampleAgent } from "./validate-agent.mjs";
import { offered } from "./validate-settings.mjs";
import { putPicture } from "./validate-pictures.mjs";

export const capabilities = {
  steer: true,
  interrupt: true,
  approvals: "ask",
  images: true,
  resume: true,
  subagents: true,
  usage: true,
};

// Intercept every mutation of the simulated inbox, including Edit and Send now.
export async function sampleQueue(page) {
  const posts = [],
    edits = [],
    steered = [],
    messages = [];
  let hold, failure, idle;
  // The demo host has its own empty inbox. Its initial reply must not
  // overwrite one in the separate intercepted queue.
  await page.route("**/api/live/*", async (route) => {
    const entry = route.request().postDataJSON()?.open?.[0];
    if (!entry?.path?.endsWith("/agent/events")) return route.fallback();
    await route.fulfill({ json: { channels: [{ key: entry.key, status: 200 }] } });
  });
  const state = () => ({ messages, drafts: [] });
  await page.route("**/agent/messages", async (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    const prior = messages.find((m) => m.id === body.id);
    if (prior) return route.fulfill({ json: { message: prior, state: state() } });
    const message = {
      ...body,
      images: undefined,
      imageCount: body.images?.length,
      attachmentCount: body.attachments?.length ?? 0,
      createdAt: new Date().toISOString(),
      delivery: "pending",
      queued: true,
      agent: "claude",
      sessionId: "sample",
    };
    if (idle) {
      idle.started.resolve();
      await idle.promise;
      idle = undefined;
      message.queued = false;
      message.delivery = "delivered";
      delete message.afterTurn;
    }
    messages.push(message);
    await route.fulfill({ json: { message, state: state() } });
  });
  const find = (route) => messages.findIndex((m) => m.id === route.request().postDataJSON().id);
  const gone = (route) =>
    route.fulfill({ status: 409, json: { error: { message: "Already delivered", code: "gone" } } });
  await page.route("**/agent/take", async (route) => {
    const index = find(route);
    if (index < 0) return gone(route);
    edits.push(messages[index]);
    if (hold) {
      hold.started.resolve();
      await hold.promise;
      hold = undefined;
    }
    if (failure === "offline") {
      failure = undefined;
      return route.abort();
    }
    if (failure === "sent") {
      failure = undefined;
      return gone(route);
    }
    const [message] = messages.splice(index, 1);
    if (failure === "lost") {
      failure = undefined;
      return route.abort();
    }
    await route.fulfill({ json: { message, state: state() } });
  });
  await page.route("**/agent/send-now", async (route) => {
    const index = find(route);
    if (index < 0) return gone(route);
    steered.push(messages[index].id);
    messages[index].afterTurn = false;
    await route.fulfill({ json: { state: state() } });
  });
  return {
    posts,
    edits,
    steered,
    messages,
    holdFirstSend() {
      idle = { ...Promise.withResolvers(), started: Promise.withResolvers() };
      return idle;
    },
    failTake(next) {
      failure = next;
    },
    hold() {
      hold = { ...Promise.withResolvers(), started: Promise.withResolvers() };
      return hold;
    },
  };
}

export async function followUps({ page, row, check, origin, dialog }) {
  page.setDefaultTimeout(6500);
  const target = "Daylight saving times";
  const { publish } = await sampleAgent(page, { settings: offered, capabilities }, () => ({}));
  const queue = await sampleQueue(page);
  const { posts, edits, steered } = queue;
  await row(target).click();
  const input = page.getByLabel("Prompt input with tokens");
  const send = page.locator('[data-slot="send-btn"]');
  const options = page.getByRole("button", { name: /^Send options/ });
  const menu = page.getByRole("menu", { name: "Send options" });
  const view = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  const waitForRows = async (n) => {
    await page.waitForFunction(
      (n) =>
        document.querySelector('[aria-label^="Send options"]')?.getAttribute("aria-label") ===
        (n ? `Send options, ${n} queued` : "Send options"),
      n,
    );
  };
  const act = (text, label) =>
    view
      .locator('[data-slot="session-turn"]')
      .filter({ hasText: text })
      .getByRole("button", { name: label, exact: true });
  const press = async (text, chord) => {
    await input.fill(text);
    await input.press(chord);
  };
  await input.waitFor();
  await page.getByRole("button", { name: "Send now", exact: true }).waitFor();
  const bounds = async () => JSON.stringify(await send.boundingBox());
  const before = await bounds();
  await press("Check the station", "Meta+Enter");
  await waitForRows(1);
  await press("After the tide", "Meta+Shift+Enter");
  await waitForRows(2);
  check(
    "the default steers, Shift queues and the send target stays fixed",
    posts.length === 2 && !posts[0].afterTurn && posts[1].afterTurn && (await bounds()) === before,
  );
  await act("After the tide", "Send now").click();
  await act("After the tide", "Send now").waitFor({ state: "hidden" });
  check(
    "Send now changes only the intended queue item",
    steered.length === 1 && steered[0] === posts[1].id && posts.length === 2,
  );
  await input.fill("");
  await input.dispatchEvent("keydown", { isComposing: true, key: "ArrowUp" });
  await input.fill("A different message");
  await input.press("ArrowUp");
  check(
    "composition and a nonempty editor never recall",
    edits.length === 0 && (await input.inputValue()) === "A different message",
  );
  const late = queue.hold();
  await input.fill("");
  const request = page.waitForRequest((req) => req.url().endsWith("/agent/take"));
  await input.press("ArrowUp");
  await request;
  await late.started.promise;
  await input.fill("Keep me");
  late.resolve();
  await waitForRows(1);
  const swap = page.getByRole("button", { name: "Return to draft" });
  await swap.waitFor();
  check(
    "a late recall keeps what you started typing",
    edits[0].id === posts[1].id && (await input.inputValue()) === "Keep me",
  );
  await swap.click();
  check(
    "the recalled text is separately editable",
    (await input.inputValue()) === "After the tide",
  );
  await input.fill("");
  await swap.click();
  await input.fill("Use this");
  await putPicture(input);
  await page.getByRole("button", { name: "Show attachment 1" }).waitFor();
  await input.press("Meta+Shift+Enter");
  await waitForRows(2);
  await act("Use this", "Edit").click();
  await waitForRows(1);
  await page.getByRole("button", { name: "Show attachment 1" }).waitFor();
  check(
    "Edit brings the queued picture back with its text",
    posts[2].images.length === 1 && (await input.inputValue()) === "Use this",
  );
  await page.getByRole("button", { name: "Remove attachment 1" }).click();
  await input.fill("@");
  await page.getByRole("listbox", { name: "Insert reference token" }).waitFor();
  await input.press("Enter");
  const chip = page.locator('[data-slot="token-chip"]');
  const reference = await chip.innerText();
  await input.press("Meta+Shift+Enter");
  await waitForRows(2);
  await input.press("ArrowUp");
  await waitForRows(1);
  check("an empty editor can recall an intact reference", (await chip.innerText()) === reference);
  await chip.getByRole("button").click();
  await page.setViewportSize({ width: 320, height: 660 });
  await input.fill("Save this one");
  await options.click();
  const alternate = menu.getByRole("menuitem", { name: "Queue for next turn", exact: true });
  await alternate.waitFor();
  const rect = await menu.boundingBox();
  check(
    "the send menu owns its area while reading",
    !(await page.locator('[data-slot="jump-to-latest"]').isVisible()) &&
      (await menu.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + 6));
      })),
  );
  check(
    "the timing menu and earlier queued message fit on a 320px screen",
    rect.x >= 0 &&
      rect.y >= 0 &&
      rect.x + rect.width <= 320 &&
      rect.y + rect.height <= 660 &&
      (await menu.innerText()).includes("Check the station"),
  );
  await page.keyboard.press("ArrowDown");
  check(
    "the alternate action takes keyboard focus",
    await alternate.evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press("Enter");
  await waitForRows(2);
  check(
    "a menu selection queues the same payload",
    posts.at(-1).text === "Save this one" && posts.at(-1).afterTurn === true,
  );
  await options.click();
  await menu.getByRole("menuitem", { name: "Remove", exact: true }).first().click();
  check("Remove asks once without touching the queue", queue.messages.length === 2);
  await menu.getByRole("menuitem", { name: "Confirm removal" }).click();
  await waitForRows(1);
  check(
    "only the confirmed message is removed",
    queue.messages[0].text === "Save this one" && !(await input.inputValue()),
  );
  await page.request.put(origin + "/api/settings", {
    data: { key: "session.followUp", value: "queue" },
  });
  await page.locator('[data-slot="send-btn"][aria-label="Queue message"]').waitFor();
  await press("End of turn", "Meta+Enter");
  await waitForRows(2);
  await press("Switch course", "Meta+Shift+Enter");
  await waitForRows(3);
  check(
    "changing the host file swaps both shortcuts without a visit to Settings",
    posts.at(-2).afterTurn && !posts.at(-1).afterTurn,
  );
  await press("Line", "Shift+Enter");
  check(
    "plain Shift Enter still inserts a newline",
    (await input.inputValue()) === "Line\n" && queue.messages.length === 3,
  );
  await input.press("Enter");
  await waitForRows(4);
  check("Enter follows the visible primary action", posts.at(-1).afterTurn === true);
  await page.setViewportSize({ width: 1440, height: 900 });
  publish({ status: "idle" });
  await page.locator('[data-slot="send-btn"][aria-label="Send message"]').waitFor();
  const first = queue.holdFirstSend();
  const posted = page.waitForRequest((req) => req.url().endsWith("/agent/messages"));
  await press("Normal reply", "Meta+Enter");
  await posted;
  await first.started.promise;
  await press("One more before a status update", "Enter");
  first.resolve();
  await waitForRows(5);
  check(
    "two quick replies from idle keep the queue preference before the status update",
    queue.messages.at(-2).delivery === "delivered" &&
      posts.at(-1).afterTurn === true &&
      posts.at(-1).text === "One more before a status update",
  );
  const selected = page.locator('[data-slot="sidebar-row"][aria-selected="true"]');
  await selected.focus();
  await page.keyboard.press("Shift+Slash");
  const search = dialog.getByRole("combobox");
  await search.fill("queue for next turn");
  const guide = dialog.getByRole("option").filter({ hasText: "Queue for next turn" });
  await guide.waitFor();
  check(
    "the guide gives queue the selected default shortcut",
    (await guide.locator("kbd").count()) === 2,
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  await search.fill("steer");
  await dialog
    .getByRole("option")
    .filter({ hasText: "Send follow-ups at the next step by default" })
    .click();
  publish({ status: "working" });
  await page.locator('[data-slot="send-btn"][aria-label="Send now"]').waitFor();
  check("the palette can restore the original timing", true);
  queue.messages.length = 0;
  publish({ capabilities: { ...capabilities, steer: false } });
  await row(/week-view-b/).click();
  await page.locator('[data-slot="send-btn"][aria-label="Queue message"]').waitFor();
  check("a queue-only agent offers no immediate send", !(await options.isVisible()));
  await press("Wait for a fresh turn", "Meta+Shift+Enter");
  await waitForRows(1);
  await options.click();
  await menu.waitFor();
  check(
    "the alternate shortcut respects a queue-only agent",
    !!posts.at(-1).afterTurn && !(await menu.innerText()).includes("Send now"),
  );
  await page.keyboard.press("Escape");
  queue.failTake("sent");
  await input.press("ArrowUp");
  await page.getByText("Already delivered").first().waitFor();
  check(
    "a delivery wins a recall race without returning a duplicate draft",
    !(await input.inputValue()),
  );
  for (const reason of ["offline", "lost"]) {
    const previous = posts.at(-1);
    const before = posts.length;
    queue.failTake(reason);
    await input.press("ArrowUp");
    const warning = page.getByText(/Check the queue before retrying/).first();
    await warning.waitFor();
    check(
      `a failed recall (${reason}) leaves a copy for manual recovery`,
      (await input.inputValue()) === "Wait for a fresh turn" && posts.length === before,
    );
    const received = page.waitForResponse((res) => res.url().endsWith("/agent/messages"));
    await input.press("Enter");
    await received;
    await warning.waitFor({ state: "hidden" });
    check(
      `retry after a failed recall (${reason}) preserves identity and timing`,
      posts.at(-1).id === previous.id && posts.at(-1).afterTurn && queue.messages.length === 1,
    );
  }
  await options.click();
  await menu.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await options.waitFor({ state: "detached" });
  check(
    "Edit in the menu restores focus to the recovered draft",
    (await input.inputValue()) === "Wait for a fresh turn" &&
      (await input.evaluate((el) => el === document.activeElement)),
  );
}
