// The checks of the pages that v2 moved from classic Med after Usage and
// Settings, and of what a page does to the thread under it. validate.mjs's
// `pages` group runs them, on its world and host.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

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
  check("routing: legacy /v2/usage normalizes to /usage", path() === "/usage", path());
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
    path() === "/" && count((r) => r.method === "POST" && /\/seen$/.test(r.path), back) >= 1,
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
export async function dashboards({ page, check, origin, world }) {
  const { footer, pageMain, threadShows, path } = pageHelpers(page);
  const folder = join(world.state, "dashboards");
  // No request of the page leaves the host: no chart reads Grafana or the network.
  const classicChoice = () =>
    page.evaluate(() =>
      ["med:theme:v1", "med:theme-mode", "med:theme-light", "med:theme-dark"].map((key) =>
        localStorage.getItem(key),
      ),
    );
  const originalTheme = await classicChoice();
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
    "dashboards: opens at /dashboards with the world's two, under Personal",
    path() === "/dashboards" &&
      (await footer("Dashboards").getAttribute("aria-current")) === "page" &&
      (await list.locator("[data-dashboard-row]").count()) === 2 &&
      (await list.getByRole("region", { name: "Personal" }).count()) === 1,
    `${path()}; ${await list.locator("[data-dashboard-row]").count()} rows`,
  );
  // An agent writes a dashboard: the list reads the folder again every 10 s.
  await writeFile(
    join(folder, "harbours.dashboard.yaml"),
    "title: Harbours\npanels:\n  - text: Bergen and Lisbon.\n",
  );
  const found = await list
    .getByText("Harbours", { exact: true })
    .waitFor({ timeout: 13000 })
    .then(
      () => true,
      () => false,
    );
  check(
    "dashboards: the list reads the folder again, and shows a new file",
    found && (await list.locator("[data-dashboard-row]").count()) === 3,
    `${await list.locator("[data-dashboard-row]").count()} rows`,
  );
  await list.getByText("Tide stations", { exact: true }).click();
  const board = pageMain("Tide stations");
  await board.locator("[data-chart-block] svg").first().waitFor({ timeout: 15000 });
  // History keeps values that the page settled on for a second.
  await page.waitForTimeout(1500);
  check(
    "dashboards: a row opens the dashboard at its address, with its panels drawn",
    path() === "/dashboards/personal/tides" &&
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

  // The persistent thread list must not suppress the panel shortcut.
  await board.locator("[data-chart-block] svg").first().hover();
  await page.keyboard.press("v");
  const enlarged = page.getByRole("dialog");
  await enlarged.waitFor({ timeout: 4000 });
  check("dashboards: v expands the hovered chart", await enlarged.isVisible());
  await page.keyboard.press("v");
  await enlarged.waitFor({ state: "hidden", timeout: 4000 });
  check("dashboards: v restores the chart", await board.isVisible());

  // An input: a step in the address that Back undoes.
  await board.locator('[data-dashboard-input="station"] select').selectOption("Plymouth");
  await page.waitForTimeout(700);
  check(
    "dashboards: an input changes the panels and the address",
    path() === "/dashboards/personal/tides?var-station=Plymouth" &&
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
    path() === "/dashboards/personal/tides" &&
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
  const tides = join(folder, "tides.dashboard.yaml");
  const yaml = await readFile(tides, "utf8");
  await writeFile(
    tides,
    yaml.replace("Heights at the stations", "Heights, read again, at the stations"),
  );
  const redrawn = await pageMain("Tide stations")
    .getByText("Heights, read again,")
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check("dashboards: the page reads its file again, and draws an agent's edit", redrawn);

  // A chart's Connect Grafana opens classic's Settings address, as classic's
  // openSettings does: the window shows its own Settings, and Back the dashboard.
  await page.evaluate(() => {
    history.pushState(null, "", "/settings/grafana");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await pageMain("Settings").waitFor({ timeout: 5000 });
  check(
    "dashboards: classic's address of Settings (Connect Grafana) opens the window's Settings",
    path() === "/settings/grafana" &&
      (await footer("Settings").getAttribute("aria-current")) === "page",
    path(),
  );
  await page.goBack();
  await pageMain("Tide stations").locator("[data-dashboard-panel]").first().waitFor();
  check("dashboards: Back from it opens the dashboard again", path() === link, path());

  await page.getByRole("button", { name: "New", exact: true }).click();
  const task = page.getByRole("textbox", { name: "Task", exact: true });
  await task.fill("Read about tide heights");
  await page.waitForURL(/\/new\/[^/]+$/);
  await task.press("Escape");
  await page.waitForURL(/\/dashboards/);
  await pageMain("Tide stations").locator("[data-dashboard-panel]").first().waitFor();
  check(
    "dashboards: leaving a draft restores the exact dashboard and its values",
    path() === link,
    path(),
  );

  await pageMain("Tide stations").getByRole("tab", { name: "Overview" }).click();
  await page.waitForTimeout(500);
  // The grid by its width: a tiny one gives each panel the row; on a narrow
  // one, the stat (a quarter) takes half and every other panel the row.
  const grid = async () => ({
    size: await page.locator("[data-dashboard-grid]").getAttribute("data-dashboard-grid"),
    spans: (
      await page
        .locator("[data-dashboard-panel]")
        .evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-span")))
    ).join(" "),
  });
  await fitsNarrow({ page, check }, "Tide stations", 390, async () => {
    const { size, spans } = await grid();
    check(
      "dashboards: a tiny grid gives each panel the row",
      size === "tiny" && spans === "1 1 1 1",
      `${size}: ${spans}`,
    );
  });
  await fitsNarrow({ page, check }, "Tide stations", 700, async () => {
    const { size, spans } = await grid();
    check(
      "dashboards: a narrow grid puts the stat on half a row",
      size === "narrow" && spans === "6 12 12 12",
      `${size}: ${spans}`,
    );
  });

  await fitsNarrow({ page, check }, "Tide stations", 820, async () => {
    const { size, spans } = await grid();
    check(
      "dashboards: the wider column fits two stats side by side",
      size === "medium" && spans === "6 6 5 12",
      `${size}: ${spans}`,
    );
  });

  await pageMain("Tide stations").getByRole("button", { name: "Dashboards", exact: true }).click();
  await list.locator("[data-dashboard-row]").first().waitFor();
  check("dashboards: its back link opens the list", path() === "/dashboards", path());
  await footer("Dashboards").click();
  await page.waitForTimeout(700);
  check(
    "dashboards: returning to the thread keeps the frame and leaves Classic's saved theme untouched",
    (await threadShows()) &&
      (await page.evaluate(() => document.documentElement.dataset.theme)) === "codex-dark" &&
      JSON.stringify(await classicChoice()) === JSON.stringify(originalTheme),
    await page.evaluate(() => document.documentElement.dataset.theme ?? ""),
  );
  page.off("request", listen);
  check("dashboards: no request leaves the host", away.length === 0, away.slice(0, 3).join(" "));
}

/**
 * Pull requests: the world's gh answers the inbox from fixtures, so the page
 * lists them; a row opens its pull request as a review thread, in a worktree
 * of the world. The fake's log says that it answered every call.
 */
export async function pulls({ page, check, world }) {
  const { footer, pageMain, path } = pageHelpers(page);
  // Each call of the world's gh: its first words, and whether it answered.
  const logged = async () =>
    (await readFile(world.ghLog, "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const { args, ok } = JSON.parse(line);
        return { call: args.slice(0, 2).join(" "), detach: args.includes("--detach"), ok };
      });
  const reads = async () => (await logged()).filter((entry) => entry.call === "api graphql").length;
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200))
      if (await test()) return true;
    return false;
  };

  // The host's gh is the world's: the first on the PATH that the host has.
  const gh = execFileSync("sh", ["-c", "command -v gh"], {
    env: { ...process.env, ...world.env },
    encoding: "utf8",
  }).trim();
  check(
    "pulls: the host's gh is the world's, first on its PATH",
    gh === join(world.env.PATH.split(delimiter)[0], "gh"),
    gh,
  );

  await footer("Pull requests").click();
  const inbox = pageMain("Pull requests");
  // The list's rows; the select's options are options too.
  const list = inbox.getByRole("listbox", { name: "Pull requests" });
  const options = list.getByRole("option");
  await options.first().waitFor({ timeout: 20000 });
  const groups = await list
    .getByRole("group")
    .evaluateAll((sections) => sections.map((section) => section.getAttribute("aria-label")));
  const waiting = await list.getByRole("group", { name: "Waiting on you" }).innerText();
  const yours = await list.getByRole("group", { name: "Yours" }).innerText();
  check(
    "pulls: opens at /pulls with the world's pull requests, what waits on you first",
    path() === "/pulls" &&
      (await footer("Pull requests").getAttribute("aria-current")) === "page" &&
      groups.join(", ") === "Waiting on you, Yours" &&
      waiting.includes("Moon phase beside spring and neap tides") &&
      waiting.includes("review requested of ada-park/maintainers") &&
      waiting.includes("checks failing") &&
      yours.includes("Daylight saving times") &&
      yours.includes("ada-park/tide #24 → #25") &&
      !waiting.includes("harbour"),
    `${groups.join(", ")}; ${await options.count()} rows`,
  );
  check(
    "pulls: the world's gh answered the reads, with the registered repository",
    (await reads()) >= 2,
    (await logged()).map((entry) => entry.call).join(", "),
  );
  check(
    "pulls: a row shows its review, its checks, and its size",
    (await options.first().locator('[data-tooltip="In review"]').count()) === 1 &&
      (await options.first().getByLabel("Checks pass").count()) === 1 &&
      (await options.first().innerText()).includes("+184"),
  );

  // The keys: the list has the focus; ↓ and j select the next row, k the one before.
  await list.focus();
  await page.keyboard.press("ArrowDown");
  const selectedAt = async () =>
    await options.evaluateAll((rows) =>
      rows.findIndex((row) => row.getAttribute("aria-selected") === "true"),
    );
  const afterDown = await selectedAt();
  await page.keyboard.press("j");
  const afterJ = await selectedAt();
  await page.keyboard.press("k");
  const afterK = await selectedAt();
  check(
    "pulls: ↓ and j select the next row, k the one before",
    afterDown === 1 && afterJ === 2 && afterK === 1,
    `${afterDown} ${afterJ} ${afterK}`,
  );

  // Refresh: the page asks the host for a new read of GitHub.
  const before = await reads();
  const refresh = inbox.getByRole("button", { name: "Refresh pull requests" });
  await refresh.click();
  const again = await until(
    async () =>
      (await reads()) >= before + 2 && (await refresh.getAttribute("aria-busy")) === "false",
    10000,
  );
  check("pulls: Refresh reads GitHub again", again, `${before} → ${await reads()} reads`);

  // All of GitHub: a pull request of a repository that Med does not have.
  await inbox.getByLabel("Where to look").selectOption("all");
  await inbox.getByText("Add Bergen and Lisbon to the harbour list").waitFor({ timeout: 20000 });
  check(
    "pulls: All of GitHub lists the others too",
    (await inbox.getByLabel("Where to look").inputValue()) === "all",
  );
  await inbox.getByLabel("Where to look").selectOption("registered");
  await inbox.getByText("Add Bergen and Lisbon to the harbour list").waitFor({ state: "detached" });

  // Enter opens the selected pull request: a worktree, its review, and the
  // review's thread, named by its title.
  const threads = page.getByRole("listbox", { name: "Threads" });
  const named = threads.locator('[role="option"]', { hasText: "Forgiving station search" });
  const had = await named.count();
  const at = (await options.allInnerTexts()).findIndex((text) =>
    text.includes("Forgiving station search"),
  );
  await list.focus();
  for (let index = await selectedAt(); index < at; index += 1)
    await page.keyboard.press("ArrowDown");
  const chosen = (await selectedAt()) === at;
  await page.keyboard.press("Enter");
  const opened = await until(
    async () => (await page.locator('[data-slot="v2-page"]').count()) === 0,
    30000,
  );
  await page.waitForTimeout(800);
  const calls = await logged();
  check(
    "pulls: Enter opens the pull request as its review's thread, from the world's own commits",
    chosen &&
      opened &&
      path() === "/" &&
      (await named.count()) === had + 1 &&
      (await threads.locator('[role="option"][aria-selected="true"]').innerText()).includes(
        "Forgiving station search",
      ) &&
      calls.some((entry) => entry.call === "pr view" && entry.ok) &&
      calls.some((entry) => entry.call === "pr checkout" && entry.ok),
    `${had} → ${await named.count()} threads; ${calls
      .slice(-4)
      .map((entry) => `${entry.call}${entry.detach ? " --detach" : ""} ${entry.ok}`)
      .join(", ")}`,
  );

  await footer("Pull requests").click();
  await options.first().waitFor();
  await fitsNarrow({ page, check }, "Pull requests", 700);
  // Each call went to the world's gh, and it answered. A checkout of a branch
  // that a worktree of the world has fails; the host then checks the head out
  // detached, as it does with GitHub's gh.
  const all = await logged();
  const checkouts = all.filter((entry) => entry.call === "pr checkout");
  check(
    "pulls: the world's gh answered each call",
    all.length > 0 &&
      all.every((entry) => entry.ok || entry.call === "pr checkout") &&
      checkouts.at(-1)?.ok === true,
    `${all.length} calls in ${world.ghLog}: ${all
      .map((entry) => `${entry.call}${entry.detach ? " --detach" : ""} ${entry.ok}`)
      .join(", ")}`,
  );
  await footer("Pull requests").click();
}
