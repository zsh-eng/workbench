// Browser checks of the Review panel's file view: a review as its Markdown
// file, from the demo world's host (`app/use-review-file.ts`). `validate.mjs`
// runs them in `flows`, with the Review panel open on a thread's review.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const settle = (ms) => new Promise((done) => setTimeout(done, ms));

/** Waits until `read` gives a true value, for at most `ms`. Gives the last value. */
async function until(read, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value || Date.now() > end) return value;
    await settle(150);
  }
}

export async function reviewPanelChecks({ page, check, world, requests, out }) {
  const panel = page.locator('[data-slot="v2-right-sidebar"]');
  const view = panel.locator('[data-slot="review-file"] [data-slot="document-view"]');
  await view.waitFor();
  const files = view.locator('[data-slot="diff-file"]');
  await files.first().waitFor();
  // The file on the disk, by the review that the window asked for.
  const id = /\/api\/reviews\/(r_[a-f0-9]+)\/file$/.exec(
    requests.findLast((request) => /\/api\/reviews\/[^/]+\/file$/.test(request.path))?.path ?? "",
  )?.[1];
  const path = join(world.state, "review-files", `${id}.md`);
  const onDisk = () => readFile(path, "utf8").catch(() => "");

  // 1. The panel shows the review as its file: a title, a line about the
  // change, and the diff of each file under its section.
  const first = files.first();
  const drawn = await until(() => first.locator("[data-line]").count());
  const title = await view.locator("h1").first().innerText();
  const text = await onDisk();
  check(
    "review panel: a review opens as its Markdown file, and the host wrote the file",
    title.length > 0 &&
      drawn > 0 &&
      text.startsWith(`---\nreview: ${id}\n`) &&
      text.includes("```diff\n") &&
      (await panel.locator('[data-slot="review-views"] [aria-pressed="true"]').innerText()) ===
        "File",
    `"${title}", ${await files.count()} files, ${drawn} lines drawn, ${text.length} characters on the disk`,
  );
  // In the panel's width the page is narrow: no contents list, and a diff as wide as the text.
  const widths = await view.evaluate((root) => ({
    view: root.getBoundingClientRect().width,
    file: root.querySelector('[data-slot="diff-file"]').getBoundingClientRect().width,
    contents: root.firstElementChild.getBoundingClientRect().width,
    page: root.querySelector('[data-slot="document-scroller"]').scrollWidth,
  }));
  check(
    "review panel: beside the thread the file is a narrow page",
    widths.contents === 0 && widths.file <= widths.view && widths.page <= widths.view + 1,
    JSON.stringify(widths),
  );
  await page.screenshot({ path: join(out, "flows-review-file.png") });

  // 2. A comment on a line of a diff is an edit of the file on the disk.
  const line = first.locator('[data-line][data-line-type="change-addition"]').first();
  await line.scrollIntoViewIfNeeded();
  await line.hover();
  await first.locator("[data-utility-button]").click();
  const field = first.locator('[data-slot="comment-draft"] input');
  await field.waitFor();
  await page.keyboard.type("Is this the only caller?");
  await page.keyboard.press("Meta+]");
  await field.waitFor({ state: "detached", timeout: 5000 });
  await page.keyboard.press("Meta+[");
  await field.waitFor({ timeout: 6000 });
  check(
    "review panel: a line comment survives switching away and back without writing",
    (await field.inputValue()) === "Is this the only caller?" && (await onDisk()) === text,
  );
  await field.press("Enter");
  const saved = await until(async () => (await onDisk()).includes("Is this the only caller?"));
  const written = await onDisk();
  check(
    "review panel: a comment on a line is written into the file",
    saved &&
      /\[\^c\d+\]: \S+:\d+ · \*\*You\*\* · /.test(written) &&
      (await view.getByText("Is this the only caller?").count()) > 0,
    written.split("\n").find((given) => given.includes("**You**")) ?? "no thread on the disk",
  );
  const thread = /\[\^(c\d+)\]: \S+:\d+ · \*\*You\*\*/.exec(written)?.[1];

  // 3. An agent answers in the file: the page shows the answer with no reload.
  const answer = (name, words) => (given) =>
    given.replace(
      /(\n {4}Is this the only caller\?\n)/,
      `$1\n    **${name}** · 7 Dec 09:00\n    ${words}\n`,
    );
  await writeFile(path, answer("Claude", "It is. The CLI has the other one.")(await onDisk()));
  // A closed thread is one line: the reader opens it to read the answer.
  await view.locator(`[data-comment-thread="${thread}"]`).first().click();
  const shown = await until(() => view.getByText("It is. The CLI has the other one.").count());
  check("review panel: an agent's edit of the file shows on the page", shown > 0);
  await page.keyboard.press("Escape");

  // 4. The reader replies while the file has a text that the window has not
  // read: the host refuses the write, the window reads the file, makes the
  // reply again, and both writers' lines are in the file.
  await page.route(/\/file\?known=/, (route) => route.abort());
  const line2 = view.locator(`[data-comment-thread="${thread}"]`).first();
  await line2.click();
  const reply = view.getByLabel("Reply to this thread");
  await reply.waitFor();
  await reply.fill("Then the name can say so.");
  await writeFile(
    path,
    (await onDisk()).replace(
      "It is. The CLI has the other one.",
      "It is. The CLI has the other one, in `cli.ts`.",
    ),
  );
  const refused = [];
  const hear = (response) => {
    if (/\/file$/.test(new URL(response.url()).pathname) && response.request().method() === "POST")
      refused.push(response.status());
  };
  page.on("response", hear);
  await reply.press("Enter");
  const both = await until(async () => {
    const now = await onDisk();
    return now.includes("Then the name can say so.") && now.includes("in `cli.ts`.");
  });
  await page.unroute(/\/file\?known=/);
  page.off("response", hear);
  const after = await until(() => view.getByText("in cli.ts", { exact: false }).count());
  check(
    "review panel: a reply on an old text of the file is made again on the new one",
    both && refused.includes(409) && refused.at(-1) === 200 && after > 0,
    `POST …/file: ${refused.join(", ")}`,
  );
  await page.keyboard.press("Escape");

  // A new comment on a line, on an old text too: the agent wrote a paragraph
  // over the block, so the block is on other lines of the file now.
  await page.route(/\/file\?known=/, (route) => route.abort());
  const second = first.locator('[data-line][data-line-type="change-addition"]').nth(2);
  await second.scrollIntoViewIfNeeded();
  await second.hover();
  await first.locator("[data-utility-button]").click();
  await first.locator('[data-slot="comment-draft"] input').waitFor();
  await page.keyboard.type("And this line?");
  await writeFile(
    path,
    (await onDisk()).replace(/\n```diff\n/, "\nRead the search first.\n\n```diff\n"),
  );
  refused.length = 0;
  page.on("response", hear);
  await page.keyboard.press("Enter");
  const placed = await until(async () => {
    const now = await onDisk();
    return now.includes("And this line?") && now.includes("Read the search first.");
  });
  await page.unroute(/\/file\?known=/);
  page.off("response", hear);
  const final = await onDisk();
  // The block's mark line names both threads: the comment is on the block, not lost under it.
  const marks = /```\n\n\[\^c\d+\](?: \[\^c\d+\])+\n/.test(final);
  check(
    "review panel: a new comment on an old text of the file goes on its block where the block is now",
    placed &&
      marks &&
      refused.includes(409) &&
      refused.at(-1) === 200 &&
      (await until(() => view.getByText("Read the search first.").count())) > 0,
    `POST …/file: ${refused.join(", ")}; marks ${marks}`,
  );

  // ⌘F is of the part that the reader is in: the file, or the thread beside it.
  const fileFind = view.locator('[data-slot="document-find"]');
  const threadFind = page.locator('[data-slot="thread-find-bar"]');
  await view.locator("h1").first().click();
  await page.keyboard.press("Meta+f");
  await fileFind.waitFor();
  const inFile = [await fileFind.count(), await threadFind.count()].join();
  await page.keyboard.press("Escape");
  await page.locator('[data-slot="med-v2-app"] main').click({ position: { x: 40, y: 200 } });
  await page.keyboard.press("Meta+f");
  await threadFind.waitFor();
  const inThread = [await fileFind.count(), await threadFind.count()].join();
  await page.keyboard.press("Escape");
  await settle(200);

  // 5. Expanded, the file is the full page: the thread is beside its diff's text column.
  await page.locator('[data-slot="expand-panel"]').click();
  await settle(400);
  // The file is alone in the window: ⌘F is its find, wherever the reader pressed last.
  await page.keyboard.press("Meta+f");
  const alone = await until(() => fileFind.count());
  await page.keyboard.type("station");
  const found = await until(async () =>
    /^1 of \d+$/.test(await fileFind.locator('[data-slot="document-find-count"]').innerText()),
  );
  await page.screenshot({ path: join(out, "flows-review-file-find.png") });
  // An agent's edit with find open puts a match before the reader's: the
  // reader stays on their match, and the page stays where the reader has it.
  const counted = () => fileFind.locator('[data-slot="document-find-count"]').innerText();
  const of = Number(/of (\d+)/.exec(await counted())?.[1] ?? 0);
  await page.keyboard.press("Shift+Enter");
  await until(async () => (await counted()) === `${of} of ${of}`);
  await settle(400);
  const pane = view.locator('[data-slot="document-scroller"]');
  await pane.evaluate((element) => (element.scrollTop = 0));
  await writeFile(
    path,
    (await onDisk()).replace(
      "\nRead the search first.\n",
      "\nThe station list is first. Read the search first.\n",
    ),
  );
  const stayed = await until(async () => (await counted()) === `${of + 1} of ${of + 1}`, 8000);
  await settle(300);
  const top = await pane.evaluate((element) => element.scrollTop);
  check(
    "review panel: an agent's edit with find open keeps the reader's match, and the page does not move",
    of > 1 && stayed && top < 5,
    `${of} matches; then ${await counted()}; the page is at ${top}`,
  );
  await page.keyboard.press("Escape");
  check(
    "review panel: ⌘F finds in the file when the reader is in it or it is alone, and in the thread when the reader is there",
    inFile === "1,0" && inThread === "0,1" && alone === 1 && found,
    `in the file ${inFile}; in the thread ${inThread}; expanded ${alone}, counted ${found}`,
  );
  const wide = await view.evaluate((root) => ({
    view: root.getBoundingClientRect().width,
    contents: root.firstElementChild.getBoundingClientRect().width,
  }));
  await page.screenshot({ path: join(out, "flows-review-file-expanded.png") });
  check(
    "review panel: expanded, the file has the page's full layout",
    wide.view > widths.view + 300 && (wide.view < 1172 || wide.contents > 0),
    JSON.stringify(wide),
  );
  await page.locator('[data-slot="expand-panel"]').click();
  await settle(300);

  // The host does not answer a write, as when it starts again: the reader's
  // words are only in the window, so the write goes again.
  let dropped = 0;
  await page.route(/\/api\/reviews\/[^/]+\/file$/, (route) =>
    route.request().method() === "POST" && dropped++ === 0 ? route.abort() : route.continue(),
  );
  await view.locator(`[data-comment-thread="${thread}"]`).first().click();
  const again = view.getByLabel("Reply to this thread");
  await again.waitFor();
  await again.fill("Written on the second try.");
  await again.press("Enter");
  const retried = await until(async () => (await onDisk()).includes("Written on the second try."));
  await page.unroute(/\/api\/reviews\/[^/]+\/file$/);
  check(
    "review panel: a write that the host does not answer goes again, and the words are saved",
    retried && dropped >= 2,
    `${dropped} writes`,
  );

  // The file's page stays when another panel shows, and when the panel
  // closes: the reader finds it where they left it, with its open thread and
  // its find. Out of view, it does not ask the host for a new text; back in
  // view, it shows what an agent wrote meanwhile.
  const scroller = view.locator('[data-slot="document-scroller"]');
  await page.keyboard.press("Meta+f");
  await fileFind.waitFor();
  await page.keyboard.type("station");
  const tally = () => fileFind.locator('[data-slot="document-find-count"]').innerText();
  const found2 = await until(async () => /^\d+ of \d+$/.test(await tally()) && (await tally()));
  await settle(400);
  // Find went to its first match, or it was in view: the reader then scrolls.
  const left = await scroller.evaluate((element) => {
    if (element.scrollTop < 180) element.scrollTop = 180;
    return element.scrollTop;
  });
  await settle(200);
  const pressed = (name) => page.locator(`button[aria-pressed][aria-label="${name}"]`);
  await pressed("Changes").click();
  await settle(300);
  const from = Date.now();
  // An agent answers while the page is out of view. The line is as long as the old one.
  await writeFile(
    path,
    (await onDisk()).replace("Written on the second try.", "Written on the 2nd try, yes"),
  );
  await settle(2600);
  const asked = requests.filter(
    (request) => request.at >= from && /\/api\/reviews\/[^/]+\/file/.test(request.path),
  ).length;
  const away = await view.isVisible();
  await pressed("Review").click();
  await view.waitFor();
  const afterPanel = await scroller.evaluate((element) => element.scrollTop);
  const read = await until(() => view.getByText("Written on the 2nd try, yes").count());
  // The pressed panel's button closes the panel, and opens it again.
  await pressed("Review").click();
  await settle(300);
  const closed = await panel.isVisible();
  await pressed("Review").click();
  await view.waitFor();
  const afterClose = await scroller.evaluate((element) => element.scrollTop);
  const open = await view.locator(`[data-comment-thread="${thread}"][data-active]`).count();
  check(
    "review panel: the file's page stays as the reader left it when another panel shows or the panel closes",
    left > 0 &&
      !away &&
      !closed &&
      afterPanel === left &&
      afterClose === left &&
      open > 0 &&
      asked === 0 &&
      read > 0 &&
      Boolean(found2) &&
      (await tally()) === found2,
    `at ${left}; after Changes ${afterPanel}; after a close ${afterClose}; the thread is open ${open > 0}; find says ${await tally().catch(() => "nothing")}; ${asked} reads out of view; the agent's line shows ${read > 0}`,
  );
  await fileFind.getByLabel("Find in this page").press("Escape");

  // 6. The guide is one choice away, and the file comes back as it was.
  await panel.getByRole("button", { name: "Guide", exact: true }).click();
  const guide = await until(() => panel.locator('[data-slot="guided-review"] [data-line]').count());
  await panel.getByRole("button", { name: "File", exact: true }).click();
  await view.waitFor();
  check(
    "review panel: Guide shows classic's guide, and File the file again",
    guide > 0 && (await until(() => view.locator(`[data-comment-thread="${thread}"]`).count())) > 0,
    `${guide} lines in the guide`,
  );

  // 7. Send tells the thread's agent where the file is. Only the world's
  // fake Claude can start here.
  const send = panel.locator('[data-slot="review-send"]');
  const label = await send.innerText();
  await send.click();
  const main = page.locator('[data-slot="med-v2-app"] main');
  const told = await until(() =>
    main.getByText(`Read this review file and act on its open comments: ${path}`).count(),
  );
  const notice = await until(() =>
    page.locator('[data-slot="med-v2-app"]').getByText("has the review's file.").count(),
  );
  check(
    "review panel: Send gives the thread's agent the file's path and how to answer",
    label === "Send to Claude" &&
      told > 0 &&
      notice > 0 &&
      (await main.getByText("Answer in the thread").count()) > 0,
    `"${label}", message ${told}, notice ${notice}`,
  );
}
