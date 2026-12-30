export async function replyDrafts({ page, row, check }) {
  const target = "Daylight saving times";
  const other = "Forgiving station search";
  const input = page.getByLabel("Prompt input with tokens");
  const posts = [];
  await page.route("**/agent/messages", async (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    if (posts.length === 1)
      return route.fulfill({
        status: 503,
        json: { error: { message: "Disconnected", code: "OFFLINE" } },
      });
    const message = {
      ...body,
      sessionId: "sample",
      agent: "claude",
      attachmentCount: body.attachments?.length ?? 0,
      createdAt: new Date().toISOString(),
      delivery: "delivered",
    };
    await route.fulfill({ json: { message, state: { messages: [message], drafts: [] } } });
  });
  await row(target).click();
  await input.fill("See @");
  await page.getByRole("listbox", { name: "Insert reference token" }).waitFor();
  await input.press("Enter");
  const chip = page.locator('[data-slot="token-chip"]');
  const note = await chip.innerText();
  const text = "\n  The tide is rising.\n\nNext crossing";
  await input.fill(text);
  await row(other).click();
  const mark = row(target).locator("..").getByText("Draft", { exact: true });
  check("the previous thread marks the reply draft", await mark.isVisible());
  await input.fill("Other plan");
  await page.reload();
  await input.waitFor();
  check(
    "reload returns to the same open thread and its own draft",
    (await input.inputValue()) === "Other plan",
  );
  await row(target).click();
  await chip.waitFor();
  check(
    "the paragraph and chip return in their thread after reload",
    (await input.inputValue()) === text && (await chip.innerText()) === note && !posts.length,
  );
  await input.press("Enter");
  const retry = page.getByRole("button", { name: "Retry message" });
  await retry.waitFor();
  await page.reload();
  await retry.waitFor({ timeout: 8000 });
  check(
    "an unconfirmed send comes back for review, without automatic delivery",
    posts.length === 1 && (await input.inputValue()) === text,
  );
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  // The retry button disappears on submit. The host has acknowledged
  // delivery only when the matching unconfirmed entry is removed.
  await page.waitForFunction(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith("med:v2:reply:"))
      .every((key) => !JSON.parse(sessionStorage.getItem(key)).some((copy) => copy.retryId)),
  );
  await page.reload();
  await row(target).click();
  check(
    "manual retry uses the original ID, then removes the confirmed draft",
    posts.length === 2 &&
      posts[0].id === posts[1].id &&
      posts[0].attachments.length === 1 &&
      (await input.inputValue()) === "" &&
      !(await chip.count()),
  );
  await row(other).click();
  check(
    "an acknowledgment in one thread leaves another draft alone",
    (await input.inputValue()) === "Other plan",
  );
  await input.fill("");
  await row(target).click();
  check(
    "an emptied draft loses its marker",
    !(await row(other).locator("..").getByText("Draft", { exact: true }).count()),
  );
}
