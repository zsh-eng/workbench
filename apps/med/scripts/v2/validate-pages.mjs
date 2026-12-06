// The checks of the pages that v2 moved from classic Med after Usage and
// Settings, and of what a page does to the thread under it. validate.mjs's
// `pages` group runs them, on its world and host.

/** Helpers that every check here uses. */
export function pageHelpers(page) {
  const footer = (label) =>
    page.locator('[data-slot="v2-left-sidebar"]').getByRole("button", { name: label, exact: true });
  const pageMain = (label) => page.locator(`main[data-slot="v2-page"][aria-label="${label}"]`);
  const threadShows = async () =>
    (await page.locator('[data-slot="v2-page"]').count()) === 0 &&
    (await page.locator('[data-slot="med-v2-app"] main').first().isVisible());
  const path = () => new URL(page.url()).pathname + new URL(page.url()).search;
  return { footer, pageMain, threadShows, path };
}

/**
 * A thread under a page does not show: it is not marked seen, and it takes
 * no keys. The thread that the window opens on (the first) is made unread,
 * the window opens on a page, and only the way back to the thread marks it.
 */
export async function threadUnderPage({ page, check, count, origin }) {
  const { footer, path } = pageHelpers(page);
  const first = page.getByRole("listbox", { name: "Threads" }).locator('[role="option"]').first();
  await first.click();
  await page.waitForTimeout(900);
  await first.click({ button: "right" });
  await page.waitForTimeout(250);
  await page.keyboard.press("u");
  await page.waitForTimeout(600);
  await page.goto(`${origin}/v2/usage`);
  await page.locator('main[data-slot="v2-page"]').waitFor();
  const since = Date.now();
  await page.waitForTimeout(2500);
  check(
    "under a page: the thread is not marked seen",
    count((r) => r.method === "POST" && /\/seen$/.test(r.path), since) === 0,
    `${count((r) => r.method === "POST" && /\/seen$/.test(r.path), since)} POST …/seen`,
  );
  await page.keyboard.press("Meta+f");
  await page.waitForTimeout(300);
  check(
    "under a page: ⌘F does not open the thread's find",
    (await page.locator('[data-slot="thread-find-bar"]').count()) === 0,
  );
  const back = Date.now();
  const title = (await first.innerText()).split("\n")[0];
  await page.getByRole("button", { name: "Back to thread", exact: true }).click();
  await page.waitForTimeout(1500);
  check(
    "under a page: the thread is marked seen when it shows again",
    path() === "/v2" && count((r) => r.method === "POST" && /\/seen$/.test(r.path), back) >= 1,
    `${title}: ${count((r) => r.method === "POST" && /\/seen$/.test(r.path), back)} POST …/seen`,
  );
  await footer("Usage").waitFor();
}

/** No horizontal scroll at `width`: the page's column and its rows fit. `also` checks more at that width. */
export async function fitsNarrow({ page, check }, label, width, also = async () => {}) {
  const { pageMain } = pageHelpers(page);
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(500);
  const sizes = await pageMain(label).evaluate((main) => ({
    scroll: main.scrollWidth,
    client: main.clientWidth,
    page: document.documentElement.scrollWidth,
    window: window.innerWidth,
  }));
  check(
    `${label.toLowerCase()}: at ${width} pixels wide nothing scrolls sideways`,
    sizes.scroll <= sizes.client + 1 && sizes.page <= sizes.window + 1,
    JSON.stringify(sizes),
  );
  await also();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
}

/** Dashboards: the list of the world's two, one of them with its inputs, range, views and file. */
export async function dashboards({ page, check, origin }) {
  const { footer, pageMain, threadShows, path } = pageHelpers(page);
  // No request of the page leaves the host: no chart reads Grafana or the network.
  const away = [];
  const listen = (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("data:"))
      away.push(request.url());
  };
  page.on("request", listen);

  await footer("Dashboards").click();
  const list = pageMain("Dashboards");
  await list.locator("[data-dashboard-row]").first().waitFor({ timeout: 15000 });
  check(
    "dashboards: opens at /v2/dashboards with the world's two, under Personal",
    path() === "/v2/dashboards" &&
      (await footer("Dashboards").getAttribute("aria-current")) === "page" &&
      (await list.locator("[data-dashboard-row]").count()) === 2 &&
      (await list.getByRole("region", { name: "Personal" }).count()) === 1,
    `${path()}; ${await list.locator("[data-dashboard-row]").count()} rows`,
  );
  await list.getByText("Tide stations", { exact: true }).click();
  const board = pageMain("Tide stations");
  await board.locator("[data-chart-block] svg").first().waitFor({ timeout: 15000 });
  // History keeps values that the page settled on for a second.
  await page.waitForTimeout(1500);
  check(
    "dashboards: a row opens the dashboard at its address, with its panels drawn",
    path() === "/v2/dashboards/personal/tides" &&
      (await board.locator("[data-dashboard-panel]").count()) === 4 &&
      (await board.locator("[data-chart-block]").count()) === 3 &&
      (await board.locator("[data-dashboard-panel]").last().innerText()).includes("Brest"),
    `${path()}; ${await board.locator("[data-dashboard-panel]").count()} panels`,
  );
  check(
    "dashboards: classic's charts take the window's theme",
    (await page.evaluate(() => document.documentElement.dataset.theme)) === "codex-dark",
    await page.evaluate(() => document.documentElement.dataset.theme ?? ""),
  );

  // An input: a step in the address that Back undoes.
  await board.locator('[data-dashboard-input="station"] select').selectOption("Plymouth");
  await page.waitForTimeout(700);
  check(
    "dashboards: an input changes the panels and the address",
    path() === "/v2/dashboards/personal/tides?var-station=Plymouth" &&
      (await board.locator("[data-dashboard-panel]").last().innerText()).includes("Plymouth"),
    path(),
  );
  // History keeps what the page settled on, a second after the change.
  await page.waitForTimeout(1500);
  await board.getByRole("button", { name: "Input history" }).click();
  await page.waitForTimeout(400);
  const kept = await page.locator("[data-history-row]").allInnerTexts();
  check(
    "dashboards: History lists the values the page showed",
    kept.length >= 2 && kept[0].includes("Plymouth"),
    kept.map((entry) => entry.replace(/\s+/g, " ")).join(" | "),
  );
  await page.keyboard.press("Escape");
  await page.goBack();
  await page.waitForTimeout(700);
  check(
    "dashboards: Back undoes the input",
    path() === "/v2/dashboards/personal/tides" &&
      (await board.locator('[data-dashboard-input="station"] select').inputValue()) === "Brest",
    path(),
  );

  // The time picker is classic's: a range in words.
  await board.getByRole("button", { name: /^Time range: / }).click();
  await page.getByRole("textbox", { name: "Type a range" }).fill("6h");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  check(
    "dashboards: the time picker sets the range in the address",
    /[?&]from=now-6h&to=now/.test(path()) &&
      (await board.getByRole("button", { name: /^Time range: / }).innerText()).includes("6 hours"),
    path(),
  );

  // A view is a tab, which replaces the address.
  const before = await page.evaluate(() => history.length);
  await board.getByRole("tab", { name: "Stations" }).click();
  await page.waitForTimeout(800);
  check(
    "dashboards: a view is a tab that replaces the address",
    path().includes("view=Stations") &&
      (await board.getByRole("tab", { name: "Stations" }).getAttribute("aria-selected")) ===
        "true" &&
      (await board.locator("[data-dashboard-panel]").innerText()).includes("Lisbon") &&
      (await page.evaluate(() => history.length)) === before,
    path(),
  );
  await board.getByRole("button", { name: "Show the file" }).click();
  check(
    "dashboards: Show the file shows its YAML",
    (await board.getByLabel("The dashboard's file").innerText()).includes("title: Tide stations"),
  );
  await board.getByRole("button", { name: "Show the dashboard" }).click();
  const link = path();
  await page.reload();
  await pageMain("Tide stations").locator("[data-dashboard-panel]").first().waitFor();
  check(
    "dashboards: a reload keeps the dashboard and its values",
    path() === link &&
      (await pageMain("Tide stations")
        .getByRole("tab", { name: "Stations" })
        .getAttribute("aria-selected")) === "true",
    path(),
  );
  await pageMain("Tide stations").getByRole("tab", { name: "Overview" }).click();
  await page.waitForTimeout(500);
  await fitsNarrow({ page, check }, "Tide stations", 700, async () => {
    const spans = await page
      .locator("[data-dashboard-panel]")
      .evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-span")));
    check(
      "dashboards: a narrow window gives each panel the row",
      spans.every((span) => span === "12" || span === "1"),
      `${await page.locator("[data-dashboard-grid]").getAttribute("data-dashboard-grid")}: ${spans.join(" ")}`,
    );
  });

  await pageMain("Tide stations").getByRole("button", { name: "Dashboards", exact: true }).click();
  await list.locator("[data-dashboard-row]").first().waitFor();
  check("dashboards: its back link opens the list", path() === "/v2/dashboards", path());
  await footer("Dashboards").click();
  await page.waitForTimeout(700);
  check(
    "dashboards: the row gives the thread back, and classic's theme comes back",
    (await threadShows()) &&
      (await page.evaluate(() => document.documentElement.dataset.theme)) !== "codex-dark",
    await page.evaluate(() => document.documentElement.dataset.theme ?? ""),
  );
  page.off("request", listen);
  check("dashboards: no request leaves the host", away.length === 0, away.slice(0, 3).join(" "));
}
