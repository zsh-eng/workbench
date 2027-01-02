import { startOnLine } from "./validate-diff-comments.mjs";

// The whole control must fit inside the visible file, even if the code scrolls.
async function fitsFile(control) {
  return control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const file = element.closest('[data-slot="diff-file"]').getBoundingClientRect();
    return (
      box.width >= 28 &&
      box.left >= Math.max(0, file.left) &&
      box.right <= Math.min(window.innerWidth, file.right)
    );
  });
}

// No session request leaves the browser. The only successful writes are
// comments in the validator's disposable review, as in guideDiffChecks.
export async function noteRecovery({ page, check }) {
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const endpoint = "**/api/reviews/*/targets/*/notes";
  const inbox = "**/api/sessions/*/agent/messages";
  let status = "failed";
  let posts = 0,
    reads = 0;
  const gate = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const leaving = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  await page.route(inbox, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    const input = route.request().postDataJSON();
    const message = {
      ...input,
      agent: "codex",
      sessionId: "example",
      createdAt: new Date().toISOString(),
      attachmentCount: 0,
      delivery: status,
      error: "The test agent could not receive the file.",
    };
    await route.fulfill({ json: { message, state: { messages: [], drafts: [] } } });
  });
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "GET") {
      if (++reads === 3) await refresh.promise;
      else if (reads !== 1) return route.continue();
    } else {
      posts++;
      if (posts === 1) await gate.promise;
      if (posts === 4) await writing.promise;
      if (posts === 5) await leaving.promise;
      if (posts === 2 || posts === 4) return route.continue();
    }
    await route.fulfill({
      status: 500,
      json: { error: { code: "OFFLINE", message: "Review notes are offline." } },
    });
  });
  try {
    const send = page.locator('[data-slot="review-send"]');
    await send.click();
    await page
      .getByText("The test agent could not receive the file.", { exact: true })
      .first()
      .waitFor();
    check(
      "file: failed delivery cannot report success",
      (await page.getByText(/has the review's file/).count()) === 0,
    );
    status = "pending";
    await send.click();
    await page
      .getByText(/Queued the review file for/)
      .first()
      .waitFor();
    check(
      "file: pending delivery is identified as queued",
      (await page.getByText(/has the review's file/).count()) === 0,
    );
    await button("Guide").click();
    const error = page.getByRole("alert").filter({ hasText: "Could not read review notes" });
    await error.waitFor();
    const file = page.locator('[data-slot="guided-review"] [data-slot="diff-file"]').first();
    const line = file.locator('[data-line][data-line-type="change-addition"]').first();
    await line.hover();
    check(
      "guide: a failed read leaves the patch readable without a false local note",
      (await line.isVisible()) && (await file.locator("[data-utility-button]").count()) === 0,
    );
    await button("Retry").click();
    await error.waitFor({ state: "detached" });
    await startOnLine(file, line);
    const input = file.locator('input[placeholder^="Add agent note"]');
    const text = "Keep my place at the pier";
    const cancel = file.getByRole("button", { name: "Cancel", exact: true });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await cancel.waitFor();
      check(`guide: entire Cancel control fits at ${width}px`, await fitsFile(cancel));
    }
    await input.fill(text);
    await input.press("Enter");
    await file.locator('input[aria-busy="true"]').waitFor();
    await input.press("Enter");
    gate.resolve();
    await file.locator('input[aria-busy="false"]').waitFor();
    check(
      "guide: one failed write retains the note and focus",
      posts === 1 &&
        (await input.inputValue()) === text &&
        (await input.evaluate((el) => el.matches(":focus"))),
    );
    await input.press("Enter");
    const card = file.locator('[data-slot="agent-comment"]').filter({ hasText: text }).first();
    await card.waitFor();
    await card.hover();
    await card.getByRole("button", { name: "Reply", exact: true }).first().click();
    const reply = card.getByLabel("Reply to agent note");
    const body = "Wait for the next sailing";
    check(
      "guide: the reply action fits beside the draft",
      await fitsFile(reply.locator("..").getByRole("button")),
    );
    await reply.fill(body);
    const rejected = page.waitForResponse((r) => r.url().endsWith("/notes") && r.status() === 500);
    await reply.press("Enter");
    await rejected;
    await card.locator('input[aria-busy="false"]').waitFor();
    check(
      "guide: a failed reply stays in the field",
      posts === 3 && (await reply.inputValue()) === body,
    );
    await reply.press("Enter");
    await card.locator('input[aria-busy="true"]').waitFor();
    const toggle = card.getByRole("button", { name: "Reply", exact: true }).first();
    await toggle.click();
    await reply.waitFor({ state: "detached" });
    await toggle.click();
    await reply.press("Enter");
    check(
      "guide: folding a pending reply keeps the write lock with the draft",
      !(await reply.isEditable()) && (await reply.inputValue()) === body,
    );
    writing.resolve();
    await card.getByText(body, { exact: true }).first().waitFor();
    check(
      "guide: both retries save once to the same note",
      posts === 4 && (await reply.count()) === 0,
    );
    await button("File").click();
    await button("Guide").click();
    await startOnLine(file, line);
    await input.fill("Draft after reopening");
    await toggle.click();
    await reply.fill("Reply after reopening");
    refresh.resolve();
    await error.waitFor();
    await input.press("Enter");
    await reply.press("Enter");
    const add = file.getByRole("button", { name: "Add note", exact: true });
    check(
      "guide: a failed refresh keeps both drafts and suspends saving",
      posts === 4 &&
        (await add.isDisabled()) &&
        (await input.inputValue()) === "Draft after reopening" &&
        (await reply.inputValue()) === "Reply after reopening" &&
        (await card.getByRole("button", { name: "Send", exact: true }).isDisabled()),
    );
    await button("Retry").click();
    await error.waitFor({ state: "detached" });
    check(
      "guide: retry re-enables the same unsent drafts",
      posts === 4 &&
        (await add.isEnabled()) &&
        (await input.inputValue()) === "Draft after reopening" &&
        (await reply.inputValue()) === "Reply after reopening",
    );
    await input.press("Enter");
    await file.locator('input[aria-busy="true"]').waitFor();
    await button("File").click();
    const rejectedAway = page.waitForResponse(
      (r) => r.url().endsWith("/notes") && r.status() === 500,
    );
    leaving.resolve();
    await rejectedAway;
    const retained = page.getByRole("textbox", { name: /Unconfirmed comment/ });
    check("guide: no recovery is shown in the wrong view", (await retained.count()) === 0);
    await button("Guide").click();
    await retained.waitFor();
    check(
      "guide: returning after a refusal recovers the submitted words",
      posts === 5 && (await retained.inputValue()) === "Draft after reopening",
    );
    await button("Discard").click();
    await startOnLine(file, line);
    const late = "Keep the second submission";
    await input.fill(late);
    const denied = page.waitForResponse((r) => r.url().endsWith("/notes") && r.status() === 500);
    await input.press("Enter");
    await denied;
    await file.locator('input[aria-busy="false"]').waitFor();
    await button("File").click();
    await button("Guide").click();
    await retained.waitFor();
    check(
      "guide: leaving after a refusal also recovers just that submission",
      posts === 6 && (await retained.inputValue()) === late,
    );
    await button("Discard").click();
    await startOnLine(file, line);
    await input.fill("Discard this refusal");
    const refused = page.waitForResponse((r) => r.url().endsWith("/notes") && r.status() === 500);
    await input.press("Enter");
    await refused;
    await file.locator('input[aria-busy="false"]').waitFor();
    await input.press("Escape");
    await input.waitFor({ state: "detached" });
    await button("File").click();
    await button("Guide").click();
    await line.waitFor();
    check(
      "guide: an explicit cancel leaves no recovery copy",
      posts === 7 && (await retained.count()) === 0,
    );
    await button("File").click();
  } finally {
    leaving.resolve();
    writing.resolve();
    refresh.resolve();
    gate.resolve();
    await page.unroute(endpoint);
    await page.unroute(inbox);
  }
}

// Reject an edit of the Markdown file, which has its own optimistic writer.
// The next draft and a late failure belong to different fields.
export async function fileRecovery({ page, check }) {
  const endpoint = "**/api/reviews/*/file";
  const pending = Promise.withResolvers();
  let writes = 0;
  const responded = Promise.withResolvers();
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    ++writes;
    await pending.promise;
    await route.fulfill({
      status: 403,
      json: { error: { code: "DENIED", message: "The review is read only." } },
    });
    responded.resolve();
  });
  try {
    const file = page.locator('[data-slot="review-file"] [data-slot="diff-file"]').first();
    const line = file.locator('[data-line][data-line-type="change-addition"]').first();
    const field = file.locator('[data-slot="comment-draft"] input');
    const retained = page.getByRole("textbox", { name: /Unconfirmed comment/ });
    const submit = page.locator('[data-slot="review-send"]');
    const body = "Check the UTC offset before release.";
    const next = "Use the local time shown above.";
    await startOnLine(file, line);
    await field.fill(body);
    const posted = page.waitForRequest((r) => r.url().endsWith("/file") && r.method() === "POST");
    await field.press("Enter");
    await posted;
    check("file: send waits for the comment to reach the file", await submit.isDisabled());
    const visit = async (name) => {
      await page
        .getByRole("button", { name: "Show sidebar", exact: true })
        .first()
        .click({ timeout: 3000 });
      await page.getByRole("option", { name }).first().click({ timeout: 3000 });
    };
    await visit(/Daylight saving times/);
    await file.waitFor({ state: "detached", timeout: 5000 });
    await visit(/week-view-b/);
    if (!(await submit.isVisible()))
      await page
        .getByRole("region", { name: "Turn recap" })
        .getByRole("button", { name: /files? changed/ })
        .first()
        .click({ timeout: 4000 });
    await file.waitFor({ timeout: 6000 });
    check("file: returning during a write keeps Send disabled", await submit.isDisabled());
    await startOnLine(file, line);
    await field.fill(next);
    pending.resolve();
    await retained.waitFor({ timeout: 5000 });
    check(
      "file: a refusal leaves the text available without replacing the new draft",
      writes === 1 && (await retained.inputValue()) === body && (await field.inputValue()) === next,
    );
    const button = (name) => page.getByRole("button", { name, exact: true }).first();
    await button("Guide").click();
    await button("File").click();
    await retained.waitFor();
    check(
      "file: recovery survives returning to the review",
      (await retained.inputValue()) === body,
    );
    await button("Discard").click();
    check(
      "file: only the selected recovery was discarded",
      (await retained.count()) === 0 && (await field.inputValue()) === next && writes === 1,
    );
  } finally {
    pending.resolve();
    if (writes) await responded.promise;
    await page.unroute(endpoint);
  }
}
