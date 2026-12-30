// Exercise the browser's paste and drop handlers with generated PNGs.
// Keep both the system clipboard and any real agent outside this test.
export async function putPicture(editor, action = "paste", count = 1) {
  return editor.evaluate(
    async (el, { action, count }) => {
      const surface = document.createElement("canvas");
      surface.width = 160;
      surface.height = 90;
      const context = surface.getContext("2d");
      context.fillStyle = action === "paste" ? "#0b6368" : "#842c18";
      context.fillRect(0, 0, 160, 90);
      context.fillStyle = "white";
      context.font = "16px system-ui";
      context.fillText("Tide height", 14, 24);
      context.fillRect(14, 46, 112, 12);
      const blob = await new Promise((resolve) => surface.toBlob(resolve, "image/png"));
      const transfer = new DataTransfer();
      for (let i = 0; i < count; i++)
        transfer.items.add(new File([blob], "tide-" + i + ".png", { type: "image/png" }));
      const init = { bubbles: true, cancelable: true };
      const event =
        action === "paste"
          ? new ClipboardEvent("paste", { ...init, clipboardData: transfer })
          : new DragEvent("drop", { ...init, dataTransfer: transfer });
      el.dispatchEvent(event);
      return surface.toDataURL().split(",")[1];
    },
    { action, count },
  );
}

export async function pictures({ page, row, check }) {
  const input = page.getByLabel("Prompt input with tokens");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const show = button("Show attachment 1");
  const remove = button("Remove attachment 1");
  const send = page.locator('[data-slot="send-btn"]');
  const choose = page.getByLabel("Choose images");
  const posts = [];
  await page.route("**/agent/messages", async (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    const message = {
      id: body.id,
      text: body.text,
      noteIds: [],
      imageCount: body.images?.length,
      sessionId: "demo",
      agent: "claude",
      attachmentCount: 0,
      createdAt: new Date().toISOString(),
      delivery: posts.length === 1 ? "failed" : "delivered",
    };
    await route.fulfill({ json: { message, state: { messages: [message], drafts: [] } } });
  });
  await row("Daylight saving times").click();
  await input.fill("Look here");
  const data = await putPicture(input);
  await show.waitFor();
  const thumb = show.locator("img");
  check(
    "paste keeps the text and shows the original screenshot",
    (await input.inputValue()) === "Look here" &&
      (await thumb.evaluate(async (img) => {
        await img.decode();
        return img.naturalWidth === 160 && img.naturalHeight === 90;
      })),
  );
  await putPicture(input, "drop");
  await button("Show attachment 2").waitFor();
  await show.click();
  const image = page.getByRole("img", { name: "Image", exact: true }).last();
  await image.waitFor({ timeout: 5000 });
  check(
    "the thumbnail opens the original in a lightbox",
    (await image.getAttribute("src"))?.endsWith(data),
  );
  await page.keyboard.press("Escape");
  await image.waitFor({ state: "hidden" });
  await button("Remove attachment 2").click();
  check(
    "removing a drop returns focus to the field and keeps the first image",
    (await input.evaluate((el) => el === document.activeElement)) && (await show.isVisible()),
  );
  await page.reload();
  await show.waitFor({ timeout: 5000 });
  check(
    "the draft reopens with this tab's image",
    (await input.inputValue()) === "Look here" && !posts.length,
  );
  await input.press("Enter");
  await button("Retry message").waitFor();
  check(
    "a rejected message keeps its text and image",
    (await show.isVisible()) && (await input.inputValue()) === "Look here",
  );
  await send.click();
  await page.waitForFunction(() => !document.querySelector('[data-slot="prompt-image"]'));
  await page.waitForFunction(
    () => !Object.keys(sessionStorage).some((key) => key.startsWith("med:v2:picture:")),
  );
  check(
    "a successful retry sends one exact PNG and releases the temporary copy",
    posts.length === 2 &&
      posts[1].images.length === 1 &&
      posts[1].images[0].data === data &&
      !posts[1].images[0].id,
  );
  await choose.setInputFiles({
    name: "bad.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg/>"),
  });
  await page.getByText(/Use PNG/).waitFor();
  check(
    "unsupported formats cannot enter the prompt",
    !(await show.count()) && !(await send.isEnabled()),
  );
  await button("Dismiss image warning").click();
  await choose.setInputFiles({
    name: "tide.png",
    mimeType: "image/png",
    buffer: Buffer.from(data, "base64"),
  });
  await show.waitFor();
  check("the file picker supports an image-only reply", await send.isEnabled());
  await send.click();
  await page.getByText("1 image", { exact: true }).last().waitFor({ timeout: 5000 });
  check(
    "an image-only reply is not labelled as zero comments",
    posts[2]?.text === "" && posts[2]?.images[0].data === data,
  );
  await putPicture(input, "paste", 11);
  await page.getByText(/up to 10 images/).waitFor();
  await page.setViewportSize({ width: 320, height: 568 });
  const strip = page.getByRole("group", { name: "Images to send" });
  check(
    "ten pictures stay on one scrollable row on a small phone",
    (await strip.locator("img").count()) === 10 &&
      (await strip.evaluate(
        (el) =>
          el.scrollWidth > el.clientWidth &&
          el.clientHeight < 96 &&
          el.getBoundingClientRect().right <= innerWidth,
      )),
  );
  for (let i = 0; i < 10; i++) await remove.click();
  check(
    "removing the last image clears the recovery copy and disables send",
    (await send.isDisabled()) &&
      !(await page.evaluate(() =>
        Object.keys(sessionStorage).some((key) => key.startsWith("med:v2:picture:")),
      )),
  );
  await page.setViewportSize({ width: 1230, height: 770 });
  const tasks = [];
  await page.route("**/api/threads", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    tasks.push(route.request().postDataJSON());
    return route.fulfill({
      status: 409,
      json: { error: { code: "BUSY", message: "Demo task rejected" } },
    });
  });
  await page.locator('[data-slot="new-thread"]').click();
  const task = page.getByLabel("Task", { exact: true });
  await putPicture(task);
  await show.waitFor();
  await task.fill("Check this graph.");
  await page.reload();
  await show.waitFor({ timeout: 5000 });
  check(
    "the New Thread draft can start with an image",
    (await task.inputValue()) === "Check this graph.",
  );
  await button("Start thread").click();
  await page.getByText("Demo task rejected").waitFor({ timeout: 5000 });
  check(
    "the New Thread request carries the PNG and refusal keeps it available",
    tasks[0].images[0].data === data && (await show.isVisible()),
  );
  await button("Discard draft").click();
  await button("Discard").click();
  check(
    "discard clears this draft's picture",
    !(await page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith("med:v2:picture:")),
    )),
  );
  // A reader in another window may discard the draft before the file is read.
  const view = await page.context().newPage();
  view.setDefaultTimeout(6000);
  try {
    await task.fill("Two windows");
    await page.evaluate(() => {
      const read = FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL = function (file) {
        window.finishPicture = () =>
          new Promise((resolve) => {
            this.addEventListener("loadend", () => resolve(), { once: true });
            read.call(this, file);
          });
      };
    });
    await putPicture(task);
    await view.goto(page.url());
    const thumb = view.getByRole("button", { name: "Show attachment 1" });
    await view.getByText("Missing", { exact: true }).waitFor();
    await page.evaluate(() => window.finishPicture());
    await thumb.waitFor();
    check("a second window sees the finished picture without reloading", await thumb.isVisible());
    await putPicture(task, "drop");
    await view.getByRole("button", { name: "Remove attachment 2" }).waitFor();
    await view.getByRole("button", { name: "Discard draft" }).click();
    await view.getByRole("button", { name: "Discard", exact: true }).click();
    await page.evaluate(() => window.finishPicture());
    check(
      "a late read cannot leave orphaned bytes after a discard in another window",
      !(await page.evaluate(() =>
        Object.keys(localStorage).some((key) => key.startsWith("med:v2:picture:")),
      )),
    );
  } finally {
    await view.close();
  }
}
