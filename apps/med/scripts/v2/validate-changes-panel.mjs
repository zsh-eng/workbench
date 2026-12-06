// Browser checks of the Changes panel: the working diff of a thread's
// checkout, with the lines of a file drawn by Pierre. `validate.mjs` runs
// them last in the flows group, because they change files of the world's
// checkout.
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const settle = (ms) => new Promise((done) => setTimeout(done, ms));

/** Waits until `read` gives a true value, for at most `ms`. Gives the last value. */
async function until(read, ms = 12000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value || Date.now() > end) return value;
    await settle(250);
  }
}

export async function changesPanelChecks({ page, check, row, panel, out }) {
  await row("Forgiving station search").click();
  await settle(800);
  if ((await panel("Changes").getAttribute("aria-pressed")) === "true")
    await panel("Review").click();
  // The panel asks the host for the working diff of the thread's checkout.
  const asked = page
    .waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/review" &&
        request.postDataJSON()?.comparison?.kind === "working",
      { timeout: 8000 },
    )
    .catch(() => null);
  await panel("Changes").click();
  const repo = (await asked)?.postDataJSON().repo;
  const side = page.locator('[data-slot="v2-right-sidebar"]');
  const view = side.locator('[data-slot="branch-diff"]');
  if (!repo) {
    check("changes: the panel reads the working diff of the thread's checkout", false);
    return;
  }

  // Two files of the checkout change, and one is new. The window reads the
  // diff again when it gets the focus.
  await appendFile(join(repo, "README.md"), "\nSearch takes `region:` filters.\n");
  await appendFile(join(repo, "src/search.ts"), "// one more line\n");
  await writeFile(join(repo, "src/notes.ts"), "export const NOTE = 'a new file';\n");
  const rows = async () =>
    (await view.locator("button").allInnerTexts()).map((text) => text.replace(/\s+/g, " "));
  const read = async (wanted) =>
    until(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await settle(400);
      return (await view.count()) > 0 && (await rows()).some((given) => given === wanted);
    });
  const listed = await read("README.md +2");
  const lines = () =>
    view
      .locator("diffs-container")
      .evaluate((element) =>
        [...element.shadowRoot.querySelectorAll("[data-line]")]
          .map((line) => line.textContent.trim())
          .filter(Boolean),
      );
  const drawn = await until(async () => (await view.locator("[data-line]").count()) > 0);
  const first = drawn ? await lines() : [];
  const fits = await side.evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  check(
    "changes: Pierre draws the lines of the working diff, and the panel is as wide as its place",
    listed && first.some((line) => line.includes("Search takes")) && fits,
    `${(await rows()).join(", ")}; ${first.length} lines; fits ${fits}`,
  );
  await page.screenshot({ path: join(out, "flows-changes.png") });

  // Another file changes: the file on the page did not, and Pierre does not
  // draw it again. Its elements are the same, and nothing in them changed.
  await view.locator("diffs-container").evaluate((element) => {
    const root = element.shadowRoot;
    root.querySelector("[data-line]").kept = true;
    window.changesDrawn = 0;
    new MutationObserver((records) => (window.changesDrawn += records.length)).observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  // Pierre draws plain lines first, and again when their colours come: the
  // count starts when the lines are still.
  await until(async () => {
    const before = await page.evaluate(() => window.changesDrawn);
    await settle(1200);
    return (await page.evaluate(() => window.changesDrawn)) === before;
  });
  await page.evaluate(() => (window.changesDrawn = 0));
  await appendFile(join(repo, "src/search.ts"), "// and one more\n");
  const again = await read("search.ts +2");
  const kept = await view
    .locator("diffs-container")
    .evaluate((element) => element.shadowRoot.querySelector("[data-line]").kept === true);
  const changes = await page.evaluate(() => window.changesDrawn);
  await view.getByRole("button", { name: /search\.ts/ }).click();
  const other = await until(async () => {
    const now = await lines();
    return now.includes("// and one more") && now;
  });
  check(
    "changes: a new diff draws only the files that changed",
    again && kept && changes === 0 && Boolean(other),
    `the list has the new count ${again}; the open file's lines kept ${kept}, ${changes} changes in them; the other file shows its new line ${Boolean(other)}`,
  );

  // Expanded, the list of files is beside the lines.
  const columns = () =>
    view.evaluate((element) => getComputedStyle(element.children[1]).gridTemplateColumns);
  const slim = await columns();
  await page.locator('[data-slot="expand-panel"]').click();
  await settle(500);
  const wide = await columns();
  await page.screenshot({ path: join(out, "flows-changes-expanded.png") });
  await page.locator('[data-slot="expand-panel"]').click();
  await settle(300);
  check(
    "changes: the list of files is over the lines in the panel, and beside them when it is expanded",
    slim.split(" ").length === 1 && wide.split(" ").length === 2,
    `${slim} | ${wide}`,
  );
}
