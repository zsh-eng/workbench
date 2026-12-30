// Real interactions in the validator's generated world. Hold the worker
// download to separate reading the patch from adding syntax and controls.
export async function stability({ page, check, origin }) {
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const gate = Promise.withResolvers();
  const highlight = "**/highlights-*.js";
  await page.route(highlight, async (route) => {
    await gate.promise;
    await route.continue();
  });
  const first = page.locator('[data-slot="review-file"] [data-slot="diff-file"]').first();
  try {
    await page
      .getByRole("option", { name: /week-view-b/ })
      .first()
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Review").click();
    const readable = first.locator('[data-slot="plain-diff"]');
    await readable.waitFor({ timeout: 7000 });
    const height = await first.evaluate((el) => el.offsetHeight);
    check(
      "review: the actual patch is readable before syntax loads",
      height > 100 &&
        (await readable.innerText()).includes("tide brest 2026-10-15 --week") &&
        (await first.locator("[data-line]").count()) === 0,
    );
    gate.resolve();
    await first.locator("[data-line]").first().waitFor({ timeout: 14000 });
    await readable.waitFor({ state: "detached" });
    const drawn = await first.evaluate((el) => el.offsetHeight);
    check(
      "review: adding syntax keeps the second file under the same point",
      Math.abs(height - drawn) <= 1,
      `${height} → ${drawn}px`,
    );
  } finally {
    gate.resolve();
    await page.unroute(highlight);
  }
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
      await route.fulfill({ status, json: status === 400 ? { error: "Folder not found" } : {} });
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
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1230, height: 770 });
  await page.goto(origin);
  await button("New").waitFor();
}
