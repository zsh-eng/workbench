// Browser checks of the comment cards under the lines of a diff that Pierre
// draws: the guide of a review (notes for the agent) and the files of a pull
// request (GitHub comments). `guideDiffChecks` runs on the demo world's Review
// panel, `designDiffChecks` on the design page.
import { join } from "node:path";

const settle = (ms) => new Promise((done) => setTimeout(done, ms));
const box = (locator) => locator.evaluate((element) => element.getBoundingClientRect().toJSON());

/**
 * Presses the control beside the number of a line: it is on the line that has
 * the pointer. Pierre draws the lines again when a comment comes under one,
 * so a line can go while the pointer is on its way: the press is tried again.
 */
export async function startOnLine(file, line) {
  for (let tries = 0; ; tries++) {
    try {
      await line.scrollIntoViewIfNeeded({ timeout: 3000 });
      await line.hover({ timeout: 3000 });
      await file.locator("[data-utility-button]").click({ timeout: 3000 });
      return;
    } catch (error) {
      if (tries >= 4) throw error;
      await settle(200);
    }
  }
}

/** Marks the lines of a file, to see later that Pierre did not draw them again. */
const mark = (file) =>
  file.locator("diffs-container").evaluate((element) => {
    const root = element.shadowRoot;
    root.querySelector("[data-line]").kept = true;
    window.__lineChanges = 0;
    window.__lineWatch?.disconnect();
    window.__lineWatch = new MutationObserver((records) => {
      // The control beside a line's number moves with the pointer: that is no new drawing.
      window.__lineChanges += records.filter(
        (record) =>
          !(
            record.target instanceof Element && record.target.closest("[data-gutter-utility-slot]")
          ) &&
          ![...record.addedNodes, ...record.removedNodes].some(
            (node) => node instanceof Element && node.matches("[data-gutter-utility-slot]"),
          ),
      ).length;
    });
    window.__lineWatch.observe(root.querySelector("pre") ?? root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
const marked = (file) =>
  file.locator("diffs-container").evaluate((element) => ({
    kept: element.shadowRoot.querySelector("[data-line]").kept === true,
    changes: window.__lineChanges,
  }));

/**
 * The guide of a review in the Review panel. `reviewPanel` shows the guide,
 * and its first file has a note with the words `words`.
 */
export async function guideDiffChecks({ page, check, reviewPanel, words, out }) {
  const guide = reviewPanel.locator('[data-slot="guided-review"]');
  const file = guide.locator('[data-slot="diff-file"]').filter({ hasText: words }).first();
  const card = file.locator('[data-slot="agent-comment"]').filter({ hasText: words }).first();
  await card.scrollIntoViewIfNeeded();
  const lines = await file.locator("[data-line]").count();
  const cardBox = await box(card);
  // The card is under a line and over the next one: it is in the lines, not after them.
  const around = await file.locator("diffs-container").evaluate((element, top) => {
    const tops = [...element.shadowRoot.querySelectorAll("[data-line]")].map(
      (line) => line.getBoundingClientRect().top,
    );
    return {
      over: tops.filter((given) => given < top).length,
      under: tops.filter((given) => given > top).length,
    };
  }, cardBox.top);
  const fits = await reviewPanel.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  );
  check(
    "guide: Pierre draws the lines, a note's card is under its line, and the panel is as wide as its place",
    lines > 3 && around.over > 0 && around.under > 0 && fits,
    `${lines} lines; ${around.over} over the card, ${around.under} under it; fits ${fits}`,
  );
  await page.screenshot({ path: join(out, "flows-guide.png") });

  // An answer in a card: the lines are the same elements, and nothing in them changed.
  await mark(file);
  await card.hover();
  await card.getByRole("button", { name: "Reply", exact: true }).first().click();
  await page.keyboard.type("An answer under the note");
  await page.keyboard.press("Enter");
  await file
    .getByText("An answer under the note")
    .first()
    .waitFor({ timeout: 8000 })
    .catch(() => {});
  await settle(600);
  const after = await marked(file);
  check(
    "guide: an answer in a card draws none of the lines again",
    (await file.getByText("An answer under the note").count()) > 0 &&
      after.kept &&
      after.changes === 0,
    JSON.stringify(after),
  );

  // The control beside a line's number has a name, and a tooltip.
  const line = file.locator('[data-line][data-line-type="change-addition"]').last();
  await line.scrollIntoViewIfNeeded();
  await line.hover();
  const control = file.locator("[data-utility-button]");
  await control.hover();
  await settle(500);
  const name = await control.getAttribute("aria-label");
  const tip = await page.getByRole("tooltip").allInnerTexts();
  check(
    "guide: the control beside a line's number has a name and a tooltip",
    name === "Add a note for the agent" && tip.join() === name,
    `${name}; tooltip: ${tip.join()}`,
  );
  await page.mouse.move(0, 0);
}

/** The pull request's files on the design page: GitHub comments under Pierre's lines. */
export async function designDiffChecks({ page, check, out }) {
  const pull = page.locator('[data-slot="pr-page"]');
  await pull.scrollIntoViewIfNeeded();
  await pull.getByRole("tab", { name: /^Files/ }).click();
  const file = pull.locator('[data-slot="diff-file"]').first();
  await file.locator("[data-line]").first().waitFor();
  const card = file.locator('[data-slot="github-comment"]').first();
  const cardBox = await box(card);
  const under = await file
    .locator("diffs-container")
    .evaluate(
      (element, top) =>
        [...element.shadowRoot.querySelectorAll("[data-line]")].filter(
          (line) => line.getBoundingClientRect().top > top,
        ).length,
      cardBox.top,
    );

  // A line that the change removed takes a comment too: it says so.
  const removed = file.locator('[data-line][data-line-type="change-deletion"]').first();
  await startOnLine(file, removed);
  const field = file.locator('[data-slot="comment-draft"] input');
  await field.waitFor();
  const asks = await field.getAttribute("placeholder");
  const inField = await field.evaluate((element) => element === document.activeElement);
  await page.keyboard.type("Why does this line go?");
  await page.keyboard.press("Enter");
  const made = file
    .locator('[data-slot="github-comment"]')
    .filter({ hasText: "Why does this line go?" });
  await made.waitFor({ timeout: 5000 }).catch(() => {});
  const madeBox = (await made.count()) > 0 ? await box(made.first()) : null;
  const removedBox = await box(removed);
  check(
    "pull request files: Pierre draws the lines, a card is under its line, and a removed line takes a comment",
    under > 0 &&
      inField &&
      /\(old\)…$/.test(asks ?? "") &&
      madeBox !== null &&
      madeBox.top >= removedBox.bottom - 1 &&
      (await pull.getByText(/^\d+ pending$/).count()) > 0,
    `${under} lines under the first card; field "${asks}", focus ${inField}; card ${madeBox && Math.round(madeBox.top)} under line ${Math.round(removedBox.bottom)}`,
  );
  await page.screenshot({ path: join(out, "design-pull-files.png") });
}
