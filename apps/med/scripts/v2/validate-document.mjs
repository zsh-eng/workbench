// Browser checks of a document that holds its comments (`DocumentView`), on
// the design page's Elements tab. `validate.mjs` runs them.

/** The checks of the document card. The page is on the Elements tab. */
export async function documentChecks({ page, check }) {
  const view = page.locator('[data-slot="document-view"]');
  await view.scrollIntoViewIfNeeded();
  const top = async (locator) => (await locator.boundingBox())?.y ?? Number.NaN;
  const mark = view.locator('mark[data-comment="c1"]');
  const thread = view.locator('[data-comment-thread="c1"]');
  // The inner locator of `has` starts at the paragraph, not at the page.
  const paragraph = view.locator("p", { has: page.locator('mark[data-comment="c1"]') });
  const next = view.locator("p", { hasText: "The file stays plain Markdown" });

  // A thread is beside the block of its words, and it takes no room from the text.
  const beside = Math.abs((await top(thread)) - (await top(paragraph)));
  const before = await top(next);
  await mark.click();
  await view.locator('[data-comment-thread="c1"][data-active]').waitFor();
  const moved = (await top(next)) - before;
  const tint = await mark.evaluate((element) => getComputedStyle(element).backgroundColor);
  check(
    "document: a thread is beside its words, and opening it does not move the text",
    beside < 12 && moved === 0 && (await mark.getAttribute("data-active")) === "true",
    `beside ${beside}px, text moved ${moved}px, mark ${tint}`,
  );

  // The comments are in the file: a reply and Resolve are new texts of it.
  const messages = thread.locator('[data-slot="comment-message"]');
  const reply = thread.getByLabel("Reply to this thread");
  await reply.fill("Then the skill must say so.");
  await reply.press("Enter");
  await page.waitForTimeout(150);
  const replied = await messages.count();
  const last = await messages.last().innerText();
  await thread.getByRole("button", { name: "Resolve the thread" }).click();
  await page.waitForTimeout(150);
  const line = await thread.innerText();
  const contents = await view.locator('[data-slot="document-contents"]').innerText();
  check(
    "document: a reply joins the thread, and Resolve folds it to one line",
    replied === 3 &&
      last.includes("Then the skill must say so.") &&
      /^Resolved · 3 messages$/.test(line.trim()) &&
      contents.includes("2 resolved") &&
      (await view.locator("[data-comment-thread][data-active]").count()) === 0,
    JSON.stringify({ replied, last: last.slice(0, 60), line }),
  );

  // An open thread has the focus: Escape closes it, and its line takes the focus back.
  const second = view.locator('[data-comment-thread="c2"]');
  await second.click();
  await view.locator('[data-comment-thread="c2"][data-active]').waitFor();
  const inCard = await second.evaluate((card) => card === document.activeElement);
  // A long open thread moves the next one down: the two do not overlap.
  const open = await second.boundingBox();
  const under = await view.locator('[data-comment-thread="c4"]').boundingBox();
  check(
    "document: the thread under an open one starts under it",
    under.y >= open.y + open.height,
    JSON.stringify({ open, under }),
  );
  await page.keyboard.press("Escape");
  check(
    "document: Escape closes the open thread, and its line takes the focus back",
    inCard &&
      (await view.locator("[data-comment-thread][data-active]").count()) === 0 &&
      (await second.evaluate(
        (line) => line === document.activeElement && line.tagName === "BUTTON",
      )),
    `focus in the card: ${inCard}`,
  );

  // The contents move the page and not the window, and say where the reader is.
  const scroller = view.locator('[data-slot="document-scroller"]');
  const window0 = await page.evaluate(() => window.scrollY);
  const nav = view.locator('[data-slot="document-contents"]');
  await nav.getByRole("button", { name: /^The mark/ }).click();
  await page.waitForTimeout(250);
  const here = await nav.locator('[aria-current="location"]').innerText();
  const heading = view.locator("h2", { hasText: "The mark" });
  const below = (await top(heading)) - (await top(scroller));
  // A short last section cannot come up to the top. It is the current one all the same.
  await nav.getByRole("button", { name: /^Rules for an agent/ }).click();
  await page.waitForTimeout(250);
  const short = await nav.locator('[aria-current="location"]').innerText();
  check(
    "document: the contents list moves the page to a section and marks it",
    here.startsWith("The mark") &&
      short.startsWith("Rules for an agent") &&
      Math.abs(below - 32) < 3 &&
      (await page.evaluate(() => window.scrollY)) === window0 &&
      new URL(page.url()).hash === "",
    JSON.stringify({ here, short, below }),
  );

  // In a narrow place the contents go, and the threads are under their block:
  // a closed one is a line, also the one on a block that has no marked words.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 760, height: size.height });
  await scroller.evaluate((element) => (element.scrollTop = 0));
  const onBlock = view.locator('[data-comment-thread="c4"]');
  const code = await view.locator('[data-slot="code-block"]').boundingBox();
  const onBlockLine = await onBlock.boundingBox();
  await view.locator('mark[data-comment="c2"]').click();
  const card = view.locator('[data-comment-thread="c2"][data-active]');
  await card.waitFor();
  const block = await view
    .locator("p", { has: page.locator('mark[data-comment="c2"]') })
    .boundingBox();
  const box = await card.boundingBox();
  // The thread opened from its words: Escape closes it with no click in it.
  await page.keyboard.press("Escape");
  check(
    "document, narrow: no contents, and each thread is under its block",
    !(await nav.isVisible()) &&
      onBlockLine.y >= code.y + code.height &&
      Math.abs(onBlockLine.x - code.x) < 2 &&
      box.y >= block.y + block.height &&
      Math.abs(box.x - block.x) < 2 &&
      (await view.locator("[data-comment-thread][data-active]").count()) === 0 &&
      (await scroller.evaluate((element) => element.scrollWidth <= element.clientWidth)),
    JSON.stringify({ code, onBlockLine, block, box }),
  );
  await page.setViewportSize(size);
}
