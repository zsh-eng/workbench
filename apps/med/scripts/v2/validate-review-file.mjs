// Browser checks of a review as one Markdown file (`DocumentView` with
// `diffs`), on the design page's Elements tab. `validate.mjs` runs them.

/** The checks of the review file card. The page is on the Elements tab. */
export async function reviewFileChecks({ page, check }) {
  // The second document of the page: the first is the document with comments.
  const view = page.locator('[data-slot="document-view"]').nth(1);
  await view.scrollIntoViewIfNeeded();
  const scroller = view.locator('[data-slot="document-scroller"]');
  const file = (path) => view.locator(`[data-diff-file="${path}"]`);
  const store = file("src/host/thread-store.ts");
  // A line of a diff: Pierre draws it in a shadow root, which a locator reads.
  const line = (within, number, type = "change-addition") =>
    within.locator(`[data-line="${number}"][data-line-type="${type}"]`);
  await line(store, 45).waitFor();

  // A `diff` block that names files shows their diffs, and Pierre draws the lines.
  const about = await view.locator('[data-slot="document-about"]').innerText();
  const header = await store.locator("button").first().innerText();
  const code = await line(store, 45).innerText();
  // A file that is more than one view down the page. The last file is not
  // the one to try: the end of the page cannot come up to the top.
  const far = file("tests/thread-store.test.ts");
  const farDrawn = await far.locator('[data-slot="diff-lines"]').count();
  check(
    "review file: a diff block shows the diff of each file that it names",
    about === "workbench · thread-store → main · 6 files" &&
      (await view.locator("[data-diff-file]").count()) === 6 &&
      /src\/host\/thread-store\.ts\s*\+8\s*−4/.test(header) &&
      code.includes("await rename(draft, file);") &&
      (await view.locator('[data-slot="code-block"]').count()) === 0,
    JSON.stringify({ about, header, code }),
  );

  // A thread on a line is under its line: of the new file, and of the old one.
  const box = async (locator) => locator.boundingBox();
  const risk = await box(view.locator('[data-comment-thread="c1"]'));
  const above = await box(line(store, 45));
  const below = await box(line(store, 46, "context"));
  const old = await box(view.locator('[data-comment-thread="c4"]'));
  const removed = await box(line(store, 44, "change-deletion"));
  const added = await box(line(store, 42));
  check(
    "review file: a thread on a line of a diff is under its line",
    risk.y >= above.y + above.height &&
      risk.y + risk.height <= below.y &&
      old.y >= removed.y + removed.height &&
      old.y + old.height <= added.y,
    JSON.stringify({ risk, above, below, old, removed, added }),
  );

  // A thread on a line of a diff that is not drawn yet: the contents list
  // opens it all the same. Its diff is drawn, and the thread is in view.
  const nav = view.locator('[data-slot="document-contents"]');
  const farThread = view.locator('[data-comment-thread="c5"]');
  const farThreadDrawn = await farThread.count();
  await nav.getByRole("button", { name: "Add a case for a save that fails half way." }).click();
  const farCard = view.locator('[data-comment-thread="c5"][data-active]');
  await farCard.waitFor();
  const farCardBox = await box(farCard);
  const viewBox = await box(scroller);
  const farCardFocus = await farCard.evaluate((element) => element === document.activeElement);
  await page.keyboard.press("Escape");
  check(
    "review file: the contents list opens a thread of a diff that is not drawn yet",
    farThreadDrawn === 0 &&
      farCardFocus &&
      farCardBox.y >= viewBox.y &&
      farCardBox.y + farCardBox.height <= viewBox.y + viewBox.height,
    JSON.stringify({ farThreadDrawn, farCardFocus, farCardBox, viewBox }),
  );

  // A long diff starts closed, and says how many lines it has. The reader opens it.
  const long = file("data/thread-ids.txt");
  const longFold = long.locator("button").first();
  const longShut =
    (await longFold.getAttribute("aria-expanded")) === "false" &&
    (await long.locator('[data-slot="diff-lines"]').count()) === 0;
  const longHeader = await longFold.innerText();
  await longFold.click();
  await line(long, 1).waitFor();
  check(
    "review file: a long diff starts closed, and its path opens it",
    longShut && /\+640\s*−0/.test(longHeader),
    JSON.stringify({ longShut, longHeader }),
  );
  await longFold.click();
  await scroller.evaluate((element) => (element.scrollTop = 0));

  // A diff far down the page was not drawn at first (the thread above drew
  // it), and the contents list brings a file up.
  await nav.locator('[data-contents-file="tests/thread-store.test.ts"]').click();
  await line(far, 14).waitFor();
  const farTop = (await box(far)).y - (await box(scroller)).y;
  check(
    "review file: a diff is drawn when the reader comes near it, and the contents list brings a file up",
    farDrawn === 0 && farTop >= 0 && farTop < 400,
    JSON.stringify({ farDrawn, farTop }),
  );
  await scroller.evaluate((element) => (element.scrollTop = 0));

  // A comment on a line: the control beside the line's number starts it, and
  // the file gets a thread on the block that names the file and the line.
  const other = file("src/host/thread-cache.ts");
  // Counts what Pierre changes in the other file's diff from now on.
  await line(other, 2).waitFor();
  await other.locator("diffs-container").evaluate((host) => {
    window.__otherDiffChanges = 0;
    new MutationObserver((records) => {
      window.__otherDiffChanges += records.length;
    }).observe(host.shadowRoot, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
  await line(store, 67).scrollIntoViewIfNeeded();
  await line(store, 67).hover();
  await store.locator("[data-utility-button]").click();
  const field = store.getByLabel("Comment on src/host/thread-store.ts:67");
  await field.waitFor();
  const inField = await field.evaluate((element) => element === document.activeElement);
  const quoted = await store.locator('[data-slot="comment-draft"]').innerText();
  await page.keyboard.type("Why 5 and not the length of the ending?");
  await page.keyboard.press("Enter");
  const made = view.locator('[data-comment-thread="c6"]');
  await made.waitFor();
  const onLine = await made.evaluate((element) => element === document.activeElement);
  const madeBox = await box(made);
  const lineBox = await box(line(store, 67));
  const nextBox = await box(line(store, 68));
  const changes = await page.evaluate(() => window.__otherDiffChanges);
  await page.keyboard.press("Enter");
  const card = view.locator('[data-comment-thread="c6"][data-active]');
  await card.waitFor();
  const opened = await card.innerText();
  await page.keyboard.press("Escape");
  check(
    "review file: a comment on a line of a diff is a thread under the line, and Pierre changes nothing in the other diffs",
    inField &&
      quoted.includes('.filter((name) => name.endsWith(".json"))') &&
      onLine &&
      madeBox.y >= lineBox.y + lineBox.height &&
      madeBox.y + madeBox.height <= nextBox.y &&
      changes === 0 &&
      opened.includes("src/host/thread-store.ts:67") &&
      opened.includes("Why 5 and not the length of the ending?") &&
      (await view.locator('[data-slot="comment-draft"]').count()) === 0,
    JSON.stringify({ inField, quoted, onLine, madeBox, lineBox, nextBox, changes, opened }),
  );

  // A diff takes the margin too. So it starts under an open thread of the
  // text above it, and the thread is not over it.
  const words = view.locator("p", { hasText: "One test: two saves leave two files" });
  await words.scrollIntoViewIfNeeded();
  await words.selectText();
  await view.dispatchEvent("mouseup");
  await view.locator('[data-slot="comment-start"]').click();
  await page.keyboard.type("And a save that fails?");
  await page.keyboard.press("Enter");
  const beside = view.locator('[data-comment-thread="c7"]');
  await beside.waitFor();
  const tests = file("tests/thread-store.test.ts");
  const before = (await box(tests)).y;
  await page.keyboard.press("Enter");
  const open = view.locator('[data-comment-thread="c7"][data-active]');
  await open.waitFor();
  const openBox = await box(open);
  const after = (await box(tests)).y;
  const text = await box(words);
  check(
    "review file: a diff starts under the open thread of the text above it",
    after >= openBox.y + openBox.height &&
      after > before &&
      openBox.x >= text.x + text.width &&
      (await scroller.evaluate((element) => element.scrollWidth <= element.clientWidth)),
    JSON.stringify({ before, after, openBox, text }),
  );
  await page.keyboard.press("Escape");

  // A file's path closes and opens its diff.
  const fold = tests.locator("button").first();
  await fold.click();
  const shut =
    (await fold.getAttribute("aria-expanded")) === "false" &&
    (await tests.locator('[data-slot="diff-lines"]').count()) === 0;
  await fold.click();
  await line(tests, 14).waitFor();
  check(
    "review file: a file's path closes its diff and opens it again",
    shut && (await fold.getAttribute("aria-expanded")) === "true",
    JSON.stringify({ shut }),
  );

  // In a narrow place a diff is as wide as the text, and nothing is cut.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 760, height: size.height });
  await scroller.evaluate((element) => (element.scrollTop = 0));
  const narrowDiff = await box(store);
  const narrowText = await box(view.locator("h1"));
  check(
    "review file, narrow: a diff is as wide as the text",
    Math.abs(narrowDiff.x - narrowText.x) < 2 &&
      Math.abs(narrowDiff.width - narrowText.width) < 2 &&
      (await scroller.evaluate((element) => element.scrollWidth <= element.clientWidth)),
    JSON.stringify({ narrowDiff, narrowText }),
  );
  await page.setViewportSize(size);
}
