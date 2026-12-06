// Browser checks of a document that holds its comments (`DocumentView`), on
// the design page's Elements tab. `validate.mjs` runs them.

/** The checks of the document card. The page is on the Elements tab. */
export async function documentChecks({ page, check }) {
  // The first document of the page: the second is the review file.
  const view = page.locator('[data-slot="document-view"]').first();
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

  // A comment on selected words: the line in the margin starts it, and the
  // file gets a mark around the words and a thread.
  await scroller.evaluate((element) => (element.scrollTop = 0));
  // Where words are on the page: the `nth` place of them in a paragraph.
  const boxOf = (paragraph, words, nth = 0) =>
    view.locator("p", { hasText: paragraph }).evaluate(
      (element, [chosen, skip]) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let text = "";
        const nodes = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          nodes.push([node, text.length]);
          text += node.data;
        }
        let start = -1;
        for (let count = 0; count <= skip; count++) start = text.indexOf(chosen, start + 1);
        const place = (offset) => {
          const [node, at] = nodes.findLast(([, begin]) => begin <= offset);
          return [node, offset - at];
        };
        const range = document.createRange();
        range.setStart(...place(start));
        range.setEnd(...place(start + chosen.length));
        const rects = range.getClientRects();
        const first = rects[0];
        const last = rects[rects.length - 1];
        return {
          x1: first.left + 1,
          y1: first.top + first.height / 2,
          x2: last.right - 1,
          y2: last.top + last.height / 2,
        };
      },
      [words, nth],
    );
  // Selects with the pointer, from the start of some words to the end of them or of others.
  const drag = async (from, to = from) => {
    await page.mouse.move(from.x1, from.y1);
    await page.mouse.down();
    await page.mouse.move(to.x2, to.y2, { steps: 6 });
    await page.mouse.up();
  };
  const select = async (paragraph, words, nth) => drag(await boxOf(paragraph, words, nth));
  await select("The file stays plain Markdown", "Any other renderer");
  const start = view.locator('[data-slot="comment-start"]');
  await start.waitFor();
  await start.click();
  const draft = view.locator('[data-slot="comment-draft"]');
  const quoted = await draft.innerText();
  await page.keyboard.type("Which renderers did we try?");
  await page.keyboard.press("Enter");
  const added = view.locator('mark[data-comment="c5"]');
  await added.waitFor();
  const newLine = view.locator('[data-comment-thread="c5"]');
  check(
    "document: a comment on selected words marks them, and its line has the focus",
    quoted.includes("Any other renderer") &&
      (await added.innerText()) === "Any other renderer" &&
      (await newLine.innerText()).includes("Which renderers did we try?") &&
      (await newLine.evaluate((line) => line === document.activeElement)) &&
      (await view.locator("[data-comment-thread][data-active]").count()) === 0 &&
      (await draft.count()) === 0,
    JSON.stringify({ quoted, line: await newLine.innerText() }),
  );
  // Words that end in the middle of a link cannot hold a comment: the margin
  // says so, and offers none.
  // The selection starts in plain words: a drag that starts on a link moves the link.
  await select("The thread is plain text too", "See the rules");
  const refused = view.locator('[data-slot="comment-refused"]');
  await refused.waitFor();
  check(
    "document: words that cannot hold a comment get the reason, not the control",
    (await start.count()) === 0 && (await refused.innerText()).includes("cannot be on these words"),
    await refused.innerText(),
  );
  // Words of two paragraphs cannot hold one comment.
  await drag(
    await boxOf("The file stays plain Markdown", "nothing is hidden"),
    await boxOf("The thread is plain text too", "An agent"),
  );
  await page.waitForTimeout(150);
  const two = await refused.innerText().catch(() => "");
  // The comment goes to the place that the reader selected: the third "it" of three.
  await select("The thread is plain text too", " it", 2);
  await start.waitFor();
  await start.click();
  await page.keyboard.type("Who resolves it?");
  await page.keyboard.press("Enter");
  const third = view.locator('mark[data-comment="c6"]');
  await third.waitFor();
  const after = await third.evaluate((mark) => mark.nextSibling?.textContent ?? "");
  check(
    "document: a comment is on the selected place of words that are there three times",
    two.includes("one paragraph") &&
      (await third.innerText()).trim() === "it" &&
      after.startsWith(" resolved"),
    JSON.stringify({ two, marked: await third.innerText(), after: after.slice(0, 20) }),
  );
  await view.locator("h1").click();

  // In a narrow place the contents go, and the threads are under their block:
  // a closed one is a line, also the one on a block that has no marked words.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 760, height: size.height });
  await scroller.evaluate((element) => (element.scrollTop = 0));
  const onBlock = view.locator('[data-comment-thread="c4"]');
  const code = await view.locator('[data-slot="code-block"]').first().boundingBox();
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

  // A code block has the colours of Pierre's highlighter, as classic's
  // Markdown, and its words are the file's.
  const source = view.locator('[data-slot="code-block"][data-language="ts"] pre');
  await source.locator("span").first().waitFor();
  const read = await source.evaluate((pre) => ({
    words: pre.textContent,
    colours: [
      ...new Set([...pre.querySelectorAll("span")].map((span) => getComputedStyle(span).color)),
    ],
  }));
  check(
    "markdown: a code block has the colours of Pierre's highlighter, and the same words",
    read.colours.length >= 3 &&
      read.words ===
        "// The threads of a file, by the id of each.\nconst threads = new Map(readComments(markdown).threads.map((thread) => [thread.id, thread]));",
    `${read.colours.length} colours: ${read.colours.join(" ")}`,
  );
}
