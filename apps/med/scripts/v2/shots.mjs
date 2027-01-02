// Screenshots of Med v2 on the demo world, for parity checks and reviews.
//
//   node scripts/v2/shots.mjs --out <dir>             every view, both themes
//   node scripts/v2/shots.mjs --out <dir> --only v2   names that start with v2
//   node scripts/v2/shots.mjs --compare <a> <b>       pixel differences per file
//   options: --port 6431  --dist <dir with cli.js and web/>
//
// Build first (`bun run v2:build`). The default build folder is
// .test-artifacts/v2/dist, so the everyday service's `dist` stays as it is.
import { execFileSync } from "node:child_process";
import { mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openStage } from "../explorations/stage.mjs";
import { buildWorld } from "../explorations/world.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

if (args.includes("--compare")) {
  const [a, b] = args.slice(args.indexOf("--compare") + 1).map((dir) => resolve(dir));
  const diffs = join(b, "diff");
  await mkdir(diffs, { recursive: true });
  let changed = 0;
  for (const name of (await readdir(a)).filter((file) => file.endsWith(".png")).sort()) {
    let count;
    try {
      // `compare` writes the count of different pixels to stderr and exits 1 when there are any.
      execFileSync("compare", ["-metric", "AE", join(a, name), join(b, name), join(diffs, name)], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      count = "0";
    } catch (error) {
      count = String(error.stderr ?? error.message).trim();
    }
    const pixels = Number.parseFloat(count);
    if (pixels === 0) await rm(join(diffs, name), { force: true });
    else changed++;
    console.log(
      `${pixels === 0 ? "same   " : "differs"} ${name}${pixels === 0 ? "" : `  ${count}`}`,
    );
  }
  console.log(changed ? `${changed} differ; see ${diffs}` : "All the same.");
  process.exit(changed ? 1 : 0);
}

const out = resolve(option("out", join(tmpdir(), "med-v2-shots")));
const only = option("only", "");
const dist = resolve(option("dist", join(import.meta.dirname, "../../.test-artifacts/v2/dist")));
const root = join(tmpdir(), `med-v2-world-${process.pid}`);
const discard = () => rm(root, { recursive: true, force: true });
// A failed start leaves no world behind; openStage stops its own host.
const world = await buildWorld(root).catch(async (error) => {
  await discard();
  throw error;
});
const stage = await openStage({
  world,
  port: Number(option("port", "6431")),
  out,
  cli: join(dist, "cli.js"),
}).catch(async (error) => {
  await discard();
  throw error;
});
const { page } = stage;
const origin = new URL(page.url()).origin;
const wanted = (name) => !only || name.startsWith(only);

/** A screenshot of the whole document: the window grows to the page's height. */
async function whole(name) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: 1440, height: Math.min(Math.max(height, 900), 12000) });
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, `${name}.png`) });
  await page.setViewportSize({ width: 1440, height: 900 });
}
const still = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, `${name}.png`) });
};
const button = (name) => page.getByRole("button", { name, exact: true });
/** The window's pages, by their name in a file and their footer row. */
const V2_PAGES = [
  ["pulls", "Pull requests"],
  ["dashboards", "Dashboards"],
  ["usage", "Usage"],
  ["settings", "Settings"],
];
/** Classic Med's pages, by their name in a file and their address. */
const CLASSIC_PAGES = [
  ["usage", "/usage"],
  ["settings", "/settings"],
  ["dashboards", "/dashboards"],
  ["dashboard", "/dashboards/personal/tides"],
  ["pulls", "/pulls"],
];

let failed = false;
try {
  // The design workbench: every primitive on fixtures, no host data.
  for (const theme of ["dark", "light"]) {
    if (!wanted("design")) break;
    await page.goto(`${origin}/design`);
    await page.locator('[data-slot="design-page"]').waitFor();
    await button(theme === "dark" ? "Dark" : "Light").click();
    await page.waitForTimeout(900);
    await whole(`design-elements-${theme}`);
  }

  // The app on the demo world.
  for (const theme of ["dark", "light"]) {
    if (!wanted("v2")) break;
    await page.goto(`${origin}/v2`);
    await page.evaluate((value) => localStorage.setItem("med:v2-theme", value), theme);
    await page.reload();
    await page.locator('[data-slot="med-v2-app"]').waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(800);
    await still(`v2-review-thread-${theme}`);
    // A thread with an agent session and a review.
    await page.getByText("Forgiving station search").first().click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(800);
    await still(`v2-thread-${theme}`);
    const panel = (name) => page.locator(`button[aria-pressed][aria-label="${name}"]`);
    for (const name of ["Review", "Changes", "Notes"]) {
      if (name === "Notes") {
        await page.getByRole("button", { name: "New tab", exact: true }).click();
        await page.getByRole("option", { name: /Browse notes/ }).click();
      } else await page.keyboard.press(name === "Review" ? "Alt+1" : "Alt+2");
      await page.waitForLoadState("networkidle").catch(() => {});
      await still(`v2-panel-${name.toLowerCase()}-${theme}`);
    }
    await page.keyboard.press("Meta+Shift+b");
    await panel("Summary").click();
    await still(`v2-summary-${theme}`);
    await panel("Summary").click();
    await page.getByRole("button", { name: "Notifications" }).first().click();
    await still(`v2-notifications-${theme}`);
    await page.getByRole("button", { name: "Archived" }).first().click();
    await still(`v2-archived-${theme}`);
    await page.getByRole("button", { name: "Archived" }).first().click();
    await page.keyboard.press("Meta+k");
    await still(`v2-palette-${theme}`);
    // A query: one ranked list with the match in bold; then the notes scope.
    await page.keyboard.type("note");
    await still(`v2-palette-query-${theme}`);
    await page.keyboard.press("Tab");
    await still(`v2-palette-notes-${theme}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await still(`v2-new-thread-${theme}`);
    await page.keyboard.press("Escape");
    // The footer's pages, in the main column beside the sidebar.
    for (const [name, label] of V2_PAGES) {
      await button(label).click();
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(1000);
      await still(`v2-page-${name}-${theme}`);
    }
    // The end of Settings, and a dashboard with classic's charts and time picker.
    await page.locator('main[data-slot="v2-page"]').evaluate((main) => main.scrollTo(0, 1e6));
    await still(`v2-page-settings-end-${theme}`);
    const footerRow = (name) =>
      page.locator('[data-slot="v2-left-sidebar"]').getByRole("button", { name, exact: true });
    await footerRow("Dashboards").click();
    await page.getByText("Tide stations", { exact: true }).click();
    await page.locator("[data-chart-block] svg").first().waitFor();
    await page.waitForTimeout(1200);
    await still(`v2-page-dashboard-${theme}`);
    await page.getByRole("button", { name: /^Time range: / }).click();
    await still(`v2-page-dashboard-picker-${theme}`);
    await page.keyboard.press("Escape");
    await footerRow("Dashboards").click();
  }

  // Today's Med on the same world: the reference for parity.
  for (const theme of ["dark", "light"]) {
    if (!wanted("classic")) break;
    await page.goto(`${origin}/`);
    await page.evaluate(
      (id) => localStorage.setItem("med:theme:v1", id),
      theme === "dark" ? "codex-dark" : "codex-light",
    );
    await page.reload();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1200);
    await still(`classic-${theme}`);
    await page.getByText("Forgiving station search").first().click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1500);
    await still(`classic-thread-${theme}`);
    // The pages that v2 moved over, for a look side by side.
    for (const [name, path] of CLASSIC_PAGES) {
      await page.goto(`${origin}${path}`);
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(1500);
      await still(`classic-${name}-${theme}`);
    }
  }
} catch (error) {
  failed = true;
  console.error(error);
  await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
} finally {
  const result = await stage.close();
  await discard();
  console.log(JSON.stringify({ out, pageErrors: result.errors }));
  if (failed) console.error(result.hostLog.slice(-2000));
}
process.exit(failed ? 1 : 0);
