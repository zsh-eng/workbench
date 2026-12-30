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
  await page.setViewportSize({ width: 1230, height: 770 });
  await page.goto(origin);
  await button("New").waitFor();
}
