// Browser checks of find in a page (`DocumentView`, ⌘F), on the design page's
// review file card: prose, the lines of diffs, and threads. `validate.mjs`
// runs them after the review file's checks.

const settle = (ms) => new Promise((done) => setTimeout(done, ms));

/** Waits until `read` gives a true value, for at most `ms`. Gives the last value. */
async function until(read, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value || Date.now() > end) return value;
    await settle(120);
  }
}

/** The checks of find. The page is on the Elements tab. */
export async function documentFindChecks({ page, check }) {
  // The second document of the page is the review file.
  const view = page.locator('[data-slot="document-view"]').nth(1);
  await view.scrollIntoViewIfNeeded();
  const scroller = view.locator('[data-slot="document-scroller"]');
  await scroller.evaluate((element) => (element.scrollTop = 0));
  const bar = view.locator('[data-slot="document-find"]');
  const field = bar.getByLabel("Find in this page");
  const count = () => bar.locator('[data-slot="document-find-count"]').innerText();
  /** What the two highlights hold: how many ranges, and the current one's words and place. */
  const painted = () =>
    scroller.evaluate((pane) => {
      const all = CSS.highlights.get("med-v2-find");
      const on = CSS.highlights.get("med-v2-find-on");
      const range = on ? [...on][0] : undefined;
      const box = range?.getBoundingClientRect();
      const frame = pane.getBoundingClientRect();
      const element = range?.startContainer.parentElement;
      return {
        all: all?.size ?? 0,
        words: range?.toString() ?? "",
        inView: Boolean(box && box.top >= frame.top && box.bottom <= frame.bottom),
        inCode: Boolean(range && range.startContainer.getRootNode() instanceof ShadowRoot),
        thread: element?.closest("[data-comment-thread]")?.getAttribute("data-comment-thread"),
        file: (range?.startContainer.getRootNode().host ?? element)
          ?.closest?.("[data-diff-file]")
          ?.getAttribute("data-diff-file"),
        colour: element
          ? getComputedStyle(element, "::highlight(med-v2-find)").backgroundColor
          : "",
      };
    });

  // 1. ⌘F with the reader in the page opens the bar, and the field has the focus.
  await view.locator("h1").first().click();
  await page.keyboard.press("Meta+f");
  await field.waitFor();
  check(
    "find: ⌘F in a page opens its find bar, with the focus in the field",
    await field.evaluate((element) => element === document.activeElement),
  );

  // 2. A word that is in the prose, in code and in a thread: one count for all.
  await page.keyboard.type("rename");
  const first = await until(async () => /^1 of \d+$/.test(await count()) && (await count()));
  const total = Number(/of (\d+)/.exec(first || "")?.[1] ?? 0);
  const start = await painted();
  check(
    "find: one count for the prose, the code and the threads, and the matches are painted",
    total >= 4 &&
      start.inView &&
      start.all > 0 &&
      start.all <= total &&
      /rename/i.test(start.words) &&
      !/^(?:rgba\(0, 0, 0, 0\)|transparent|)$/.test(start.colour),
    `${first}; ${start.all} painted; first "${start.words}"; colour ${start.colour}`,
  );

  // 3. The contents list is the list of matches.
  const contents = view.locator('[data-slot="document-contents"]');
  const list = await contents.innerText();
  const store = await contents
    .locator('[data-contents-file="src/host/thread-store.ts"]')
    .innerText();
  check(
    "find: the contents list says how many matches each section and each file has",
    list.startsWith("Matches") && /\d+$/.test(store.trim()),
    store.replace(/\s+/g, " "),
  );

  // 4. Enter goes through the matches in the order of the page: prose, then code, then a thread.
  const kind = (now) =>
    now ? (now.thread ? `thread ${now.thread}` : now.inCode ? "code" : "prose") : "none";
  const seen = [kind(start)];
  // The colour of a match in a line of code: the rule is in Pierre's shadow root too.
  let inCode = "";
  for (let step = 1; step < Math.min(total, 12); step++) {
    await field.press("Enter");
    await until(async () => (await count()).startsWith(`${step + 1} of`));
    const now = await until(async () => {
      const read = await painted();
      return /rename/i.test(read.words) && read.inView && read;
    });
    seen.push(kind(now));
    if (now?.inCode) inCode ||= now.colour;
  }
  check(
    "find: Enter steps through prose, code and a thread's words, each brought into view",
    !seen.includes("none") &&
      seen.includes("prose") &&
      seen.includes("code") &&
      seen.indexOf("prose") < seen.indexOf("code") &&
      Boolean(inCode) &&
      !/^(?:rgba\(0, 0, 0, 0\)|transparent)$/.test(inCode) &&
      seen.some((place) => place.startsWith("thread")) &&
      seen.indexOf("code") < seen.findIndex((place) => place.startsWith("thread")),
    `${seen.join(", ")}; colour in code ${inCode}`,
  );
  await field.press("Shift+Enter");
  const back = await until(async () => /^\d+ of \d+$/.test(await count()) && (await count()));
  check(
    "find: Shift+Enter is the match before",
    back === `${Math.min(total, 12) - 1} of ${total}`,
    back,
  );

  // ⌘G and ⇧⌘G are the same steps, from the field or from the page.
  await page.keyboard.press("Meta+g");
  const next = await until(async () => (await count()) !== back && (await count()));
  await view.locator("h1").first().click();
  await page.keyboard.press("Shift+Meta+g");
  const before = await until(async () => (await count()) !== next && (await count()));
  check(
    "find: ⌘G is the next match and ⇧⌘G the one before, also with the reader in the page",
    next === `${Math.min(total, 12)} of ${total}` && before === back,
    `${back} → ${next} → ${before}`,
  );

  // Find starts where the reader is: the first match is not the first one
  // of the page, and it is in view.
  await field.press("Escape");
  // The first diff is at the top of the view: the paragraph over it, which has matches, is not.
  await scroller.evaluate((pane) => {
    const file = pane.querySelector('[data-diff-file="src/host/thread-store.ts"]');
    pane.scrollTop += file.getBoundingClientRect().top - pane.getBoundingClientRect().top + 10;
  });
  await settle(150);
  await page.keyboard.press("Meta+f");
  await field.waitFor();
  const middle = await until(async () => /^\d+ of \d+$/.test(await count()) && (await count()));
  const there = await until(async () => {
    const read = await painted();
    return read.inView && read;
  });
  check(
    "find: the first match is the first one from the row that the reader has in view",
    Number(/^\d+/.exec(middle || "")?.[0]) > 1 && Boolean(there),
    `${middle}; "${there?.words}" in view`,
  );

  // A match that crosses an inline element is one match, in two text nodes.
  await field.fill("care. A save");
  const across = await until(async () => (await count()) === "1 of 1" && (await painted()));
  check(
    "find: words that cross bold text are one match",
    across?.words === "care. A save" && across.inView,
    JSON.stringify(across),
  );

  // 5. A match in a diff that starts closed and is not drawn: the file opens at the line.
  const long = view.locator('[data-diff-file="data/thread-ids.txt"]');
  const path = long.locator("button").first();
  // An earlier check can leave the file open.
  if ((await path.getAttribute("aria-expanded")) === "true") await path.click();
  const closedBefore = await path.getAttribute("aria-expanded");
  await field.fill("thread-0600");
  const far = await until(async () => {
    const read = await painted();
    return read.inCode && read.inView && read.words === "thread-0600" && read;
  }, 8000);
  check(
    "find: a match in a closed diff that is not drawn opens the file at its line",
    closedBefore === "false" &&
      (await count()) === "1 of 1" &&
      Boolean(far) &&
      far.file === "data/thread-ids.txt" &&
      (await long.locator("button").first().getAttribute("aria-expanded")) === "true",
    `${await count()}; ${JSON.stringify(far)}`,
  );

  // The reader closes that file. The page draws again (a thread opens, as it
  // does for a new text of the file): the file stays closed, with no move.
  await long.locator("button").first().click();
  await view.locator('[data-comment-thread="c3"]').first().click();
  await settle(500);
  const stays = await long.locator("button").first().getAttribute("aria-expanded");
  await page.keyboard.press("Escape");
  await settle(300);
  check(
    "find: a file that the reader closed stays closed when the page draws again",
    stays === "false" &&
      (await long.locator("button").first().getAttribute("aria-expanded")) === "false" &&
      (await count()) === "1 of 1",
    `aria-expanded ${stays}; ${await count()}`,
  );

  // 6. Words of a reply in a closed thread: the step to them opens the thread.
  await field.fill("link to another volume");
  await until(async () => (await count()) === "1 of 1");
  await field.press("Enter");
  const reply = await until(async () => {
    const read = await painted();
    return read.thread === "c1" && read.inView && read;
  });
  check(
    "find: a match in a reply of a closed thread opens the thread",
    Boolean(reply) &&
      (await view.locator('[data-comment-thread="c1"][data-active]').count()) === 1 &&
      (await field.evaluate((element) => element === document.activeElement)),
    JSON.stringify(reply),
  );

  // 7. How the query is read: the case, whole words, a regular expression.
  await field.fill("Thread");
  const loose = await until(async () => /of (\d+)/.exec(await count())?.[1]);
  await bar.getByRole("button", { name: "Match case" }).click();
  const exact = await until(async () => {
    const now = /of (\d+)/.exec(await count())?.[1];
    return now !== loose && now;
  });
  await bar.getByRole("button", { name: "Match case" }).click();
  await bar.getByRole("button", { name: "Regular expression" }).click();
  await field.fill("(");
  const wrong = await until(async () => (await count()) === "Not a valid pattern");
  await field.fill("renam(e|es)\\b");
  // Find goes on from where the reader is: the match is not the first of the page.
  const pattern = await until(async () => /^\d+ of \d+$/.test(await count()) && (await count()));
  await bar.getByRole("button", { name: "Regular expression" }).click();
  await field.fill("no such words in the page");
  const none = await until(async () => (await count()) === "No matches");
  check(
    "find: Match case and Regular expression change what is found, and a wrong pattern says so",
    Number(exact) > 0 && Number(exact) < Number(loose) && wrong && Boolean(pattern) && none,
    `Thread ${loose}, with case ${exact}, pattern ${pattern}`,
  );

  // 8. Escape closes the bar and takes the paint away; ⌘F brings the query back, selected.
  await field.fill("rename");
  await until(async () => (await painted()).all > 0);
  await field.press("Escape");
  const closed = await until(async () => (await bar.count()) === 0 && (await painted()).all === 0);
  await page.keyboard.press("Meta+f");
  await field.waitFor();
  const kept = await field.evaluate(
    (element) =>
      `${element.value}|${element.selectionStart}-${element.selectionEnd}|${element === document.activeElement}`,
  );
  await field.press("Escape");
  check(
    "find: Escape closes it and clears the matches, and ⌘F opens it with the last query selected",
    closed && kept === "rename|0-6|true",
    kept,
  );

  // 9. Two pages on one screen: each has its own find, and one's matches stay
  // when the other's bar closes. The first page's paragraph is two lines of
  // its file: the end of a line is a space.
  const other = page.locator('[data-slot="document-view"]').first();
  const otherBar = other.locator('[data-slot="document-find"]');
  await other.locator("h1").first().click();
  await page.keyboard.press("Meta+f");
  await otherBar.waitFor();
  await page.keyboard.type("of the file. The words");
  const soft = await until(
    async () =>
      (await otherBar.locator('[data-slot="document-find-count"]').innerText()) === "1 of 1",
  );
  const sizes = () =>
    page.evaluate(() => [
      CSS.highlights.get("med-v2-find")?.size ?? 0,
      CSS.highlights.get("med-v2-find-on")?.size ?? 0,
    ]);
  const one = await sizes();
  await view.locator("h1").first().click();
  await page.keyboard.press("Meta+f");
  await field.waitFor();
  await field.fill("thread-0600");
  await until(async () => (await count()) === "1 of 1");
  const both = await until(async () => {
    const now = await sizes();
    return now[0] === 2 && now[1] === 2 && now;
  });
  await field.press("Escape");
  const left = await until(async () => {
    const now = await sizes();
    return now[0] === 1 && now[1] === 1 && now;
  });
  // Escape gave the focus back to the page; the first page's bar closes from its field.
  await otherBar.getByLabel("Find in this page").press("Escape");
  const none2 = await until(async () => (await sizes()).join() === "0,0");
  check(
    "find: two pages have their own matches, and a paragraph of two lines is one text",
    soft && one.join() === "1,1" && Boolean(both) && Boolean(left) && none2,
    `one page ${one}; both ${both}; after one closes ${left}`,
  );
}
