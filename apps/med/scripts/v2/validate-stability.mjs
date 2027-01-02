import { fileRecovery, noteRecovery } from "./validate-note-recovery.mjs";

// Real interactions in the validator's generated world. Hold the worker
// download to separate reading the patch from adding syntax and controls.
export async function stability({ page, panel, check, origin }) {
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const gate = Promise.withResolvers();
  const highlight = "**/highlights-*.js";
  await page.route(highlight, async (route) => {
    await gate.promise;
    await route.continue();
  });
  // A tiny second edit can be far from the start. The omitted 700 lines
  // take one row. Both old and new last lines lack a final newline.
  const patch = "**/api/reviews/*/targets/*/review";
  await page.route(patch, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const marker = "\\ No newline at end of file\n";
    const tail =
      "@@ -740 +740 @@\n-\tprevious-reading-at-the-old-pier\n" +
      marker +
      "+\tupdated-reading-at-the-new-pier\n" +
      marker;
    json.patch = json.patch.replace(/\n(?=diff --git )/, "\n" + tail);
    await route.fulfill({ response, json });
  });
  const files = page.locator('[data-slot="review-file"] [data-slot="diff-file"]');
  const first = files.first();
  const secondTop = () => files.nth(1).evaluate((el) => el.getBoundingClientRect().top);
  try {
    await page
      .getByRole("option", { name: /week-view-b/ })
      .first()
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await panel("Review").click();
    const readable = first.locator('[data-slot="plain-diff"]');
    await readable.waitFor({ timeout: 7000 });
    const height = await first.evaluate((el) => el.offsetHeight);
    check(
      "review: the actual patch is readable before syntax loads",
      height > 100 &&
        (await readable.innerText()).includes("tide brest 2026-10-15 --week") &&
        (await first.locator("[data-line]").count()) === 0,
    );
    const last = readable.locator('[data-plain-line="740"]').last();
    check(
      "review: the distant edit, tabs and missing line endings are present",
      (await last.innerText()).includes("updated-reading") &&
        (await last.evaluate((el) => getComputedStyle(el).tabSize)) === "2" &&
        (await readable.getByText("No newline at end of file").count()) === 2,
    );
    await readable.locator("[data-plain-line]").first().click();
    await page.keyboard.press("Meta+f");
    const find = page.getByLabel("Find in this page");
    await find.fill("updated-reading");
    await page.waitForFunction(
      () => {
        const current = CSS.highlights.get("med-v2-find-on");
        const range = current && [...current][0];
        return (
          range?.startContainer.parentElement.closest('[data-plain-line="740"]') &&
          range.getBoundingClientRect().top > 0 &&
          range.getBoundingClientRect().bottom < innerHeight
        );
      },
      undefined,
      { timeout: 3500 },
    );
    check("review: Find brings a match into view without waiting for syntax", true);
    await last.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const start = await secondTop();
    gate.resolve();
    await first.locator("[data-line]").first().waitFor({ state: "attached", timeout: 14000 });
    check(
      "review: a selection survives the arrival of syntax",
      (await page.evaluate(() => getSelection().toString())).includes("updated-reading") &&
        (await readable.isVisible()),
    );
    await page.evaluate(() => getSelection().removeAllRanges());
    await readable.waitFor({ state: "detached" });
    await page.waitForFunction(
      () => {
        const active = CSS.highlights.get("med-v2-find-on");
        return (
          active &&
          [...active].some(
            (match) =>
              match.startContainer.getRootNode() instanceof ShadowRoot &&
              match.startContainer.parentElement.closest('[data-line="740"]') &&
              match.getBoundingClientRect().width > 0 &&
              match.getBoundingClientRect().top > 0 &&
              match.getBoundingClientRect().bottom < innerHeight,
          )
        );
      },
      undefined,
      { timeout: 3500 },
    );
    check("review: Find stays on the same line after syntax arrives", true);
    const drawn = await first.evaluate((el) => el.offsetHeight);
    const end = await secondTop();
    check(
      "review: adding syntax preserves file height and the next file's position",
      Math.abs(height - drawn) <= 1 && Math.abs(start - end) <= 1,
      `height ${height} → ${drawn}px, next top ${start} → ${end}px`,
    );
    await find.press("Escape");
  } finally {
    gate.resolve();
    await page.unroute(highlight);
    await page.unroute(patch);
  }
  await noteRecovery({ page, check });
  await fileRecovery({ page, check });

  // Registration always stays in the browser. A late response describes
  // the submitted folder, never the next path that the reader is typing.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const endpoint = "**/api/service/add";
  await page.goto(origin + "/sources");
  const sources = page.getByRole("main", { name: "Sources" });
  const input = sources.getByLabel("Folder path");
  const add = sources.locator('button[type="submit"]');
  const alert = sources.getByRole("alert");
  for (const status of [400, 200]) {
    const submitted = "/example/submitted-" + status;
    const next = "/example/next-" + status;
    const sent = Promise.withResolvers();
    await page.route(endpoint, async (route) => {
      await sent.promise;
      await route.fulfill({
        status,
        json: status === 400 ? { error: { code: "OFFLINE", message: "Folder not found" } } : {},
      });
    });
    try {
      await input.fill(submitted);
      const start = await add.boundingBox();
      await add.click();
      await input.fill(next);
      await add.getByText("Adding…").waitFor({ timeout: 1800 });
      const busy = await add.boundingBox();
      check(
        "sources: a slow add has visible progress and a fixed target with reduced motion",
        !!start &&
          !!busy &&
          start.width === busy.width &&
          start.x === busy.x &&
          (await add.getByText("Add", { exact: true }).isHidden()),
      );
      sent.resolve();
      await sources.locator('button[type="submit"]:enabled').waitFor();
      if (status === 400) await alert.waitFor();
      check(
        "sources: a late " + status + " belongs to the submitted path",
        (await input.inputValue()) === next &&
          (await input.getAttribute("aria-invalid")) === "false" &&
          (status === 400
            ? (await alert.innerText()).includes(submitted)
            : (await alert.count()) === 0),
      );
    } finally {
      sent.resolve();
      await page.unroute(endpoint);
    }
  }
  // Start only a simulated pull job. A slow request gets a label while
  // a refusal is visible at once, even with reduced motion enabled.
  await page.goto(origin + "/pulls");
  const row = page.getByRole("listbox", { name: "Pull requests" }).getByRole("option").first();
  await row.waitFor({ timeout: 6000 });
  const pulls = "**/api/pulls";
  const complete = Promise.withResolvers();
  await page.route(pulls, async (route) => {
    await complete.promise;
    await route.fulfill({
      status: 400,
      json: { error: { code: "OFFLINE", message: "Sample checkout unavailable" } },
    });
  });
  try {
    const opening = row.getByText(/Opening…/);
    const refused = row.getByText("Sample checkout unavailable");
    await row.click();
    check("pulls: opening does not flash on click", await opening.isHidden());
    await opening.waitFor({ timeout: 2500 });
    complete.resolve();
    await refused.waitFor({ timeout: 3000 });
    check("pulls: a slow open gives way to the actual error", await opening.isHidden());
  } finally {
    complete.resolve();
    await page.unroute(pulls);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1230, height: 770 });
  await page.goto(origin);
  await button("New").waitFor();
}
