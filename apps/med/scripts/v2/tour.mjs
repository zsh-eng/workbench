// A short tour of Med v2 on the demo world, as a 2x video or as stills.
//
//   node scripts/v2/tour.mjs --out <dir>            stills of each step (headless)
//   node scripts/v2/tour.mjs --out <dir> --record   <dir>/video.mp4 (headed Chromium)
//   options: --port 6432  --dist <dir with cli.js and web/>  --classic <png>
//
// Build first (`bun run v2:build`). `--classic` is a screenshot of classic Med
// to show beside v2 at the start (see shots.mjs for how to take one).
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openStage } from "../explorations/stage.mjs";
import { buildWorld } from "../explorations/world.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const record = args.includes("--record");
const out = resolve(option("out", join(tmpdir(), "med-v2-tour")));
const dist = resolve(option("dist", join(import.meta.dirname, "../../.test-artifacts/v2/dist")));
const classic = option("classic", "");

const root = join(tmpdir(), `med-v2-tour-world-${process.pid}`);
const discard = () => rm(root, { recursive: true, force: true });
// A failed start leaves no world behind; openStage stops its own host.
const world = await buildWorld(root).catch(async (error) => {
  await discard();
  throw error;
});
const stage = await openStage({
  world,
  port: Number(option("port", "6432")),
  out,
  record,
  cli: join(dist, "cli.js"),
}).catch(async (error) => {
  await discard();
  throw error;
});
const { page } = stage;
const origin = new URL(page.url()).origin;
const panel = (name) => page.locator(`button[aria-pressed][aria-label="${name}"]`);
const row = (title) => page.getByRole("listbox", { name: "Threads" }).getByText(title).first();

/** Classic Med beside v2: two pictures on one card, for the parity claim. */
async function compare(classicPng, v2Png, caption) {
  const data = async (file) => `data:image/png;base64,${(await readFile(file)).toString("base64")}`;
  const [left, right] = [await data(classicPng), await data(v2Png)];
  await page.evaluate(
    ([a, b]) => {
      const root = document.createElement("div");
      root.id = "tour-compare";
      root.style.cssText =
        "position:fixed;inset:0;z-index:2147483000;background:#0e0e10;display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:56px 28px 120px;align-items:center;font:500 13px/1 ui-sans-serif,system-ui;color:#9a9aa0;opacity:0;transition:opacity 300ms ease";
      for (const [label, src] of [
        ["Classic Med", a],
        ["Med v2", b],
      ]) {
        const figure = document.createElement("figure");
        figure.style.cssText = "margin:0;display:grid;gap:14px";
        const image = Object.assign(document.createElement("img"), { src });
        image.style.cssText =
          "width:100%;border-radius:10px;box-shadow:0 0 0 1px rgb(255 255 255 / 0.1),0 24px 60px -20px #000";
        figure.append(
          image,
          Object.assign(document.createElement("figcaption"), { textContent: label }),
        );
        root.append(figure);
      }
      document.body.append(root);
      requestAnimationFrame(() => (root.style.opacity = "1"));
    },
    [left, right],
  );
  await stage.say(caption, 5200);
  await stage.shot("01-compare");
  await page.evaluate(() => document.getElementById("tour-compare")?.remove());
}

let failed = false;
try {
  await page.goto(`${origin}/v2`);
  await page.evaluate(() => localStorage.setItem("med:v2-theme", "dark"));
  await page.reload();
  await page.locator('[data-slot="med-v2-app"]').waitFor();
  await page.waitForLoadState("networkidle").catch(() => {});

  await stage.card(
    "Med v2",
    "Update: structure and fidelity",
    "The window on real host data, measured against classic Med, and rebuilt on StyleX.",
    3600,
    [
      "Every style is StyleX; the old stylesheet is gone.",
      "The 2,100-line shell is 24 focused modules.",
      "The thread view matches classic Med's Codex theme, value for value.",
    ],
  );

  // The thread: a session with two turns and a review.
  await stage.click(row("Forgiving station search"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await stage.wait(900);
  await stage.shot("02-thread");
  if (classic) {
    const mine = join(out, "tour-v2-thread.png");
    await page.screenshot({ path: mine });
    await compare(
      resolve(classic),
      mine,
      "Left: classic Med. Right: v2, from values measured in classic: type, column, corners, colours.",
    );
  }

  await stage.say("A finished turn folds its work into one line, as in classic Med.");
  const fold = page.getByRole("button", { name: /^Worked for/ }).first();
  await stage.point(fold, { dx: 0.12 });
  await stage.wait(1200);
  await stage.click(fold, { dx: 0.12 });
  await stage.say("It opens to the thoughts and tool calls of that turn.", 2400);
  await stage.shot("03-fold-open");
  await stage.click(fold, { dx: 0.12 });
  await stage.wait(600);

  // The rail and the panels.
  await stage.say("The rail is flat sections: thread, agent, reviews, spend.");
  await stage.point(page.locator('[data-slot="v2-right-sidebar"]'), { dx: 0.4, dy: 0.2 });
  await stage.wait(2200);
  await stage.shot("04-rail");
  await stage.say("The same place opens the review of the thread's work.");
  await stage.click(panel("Review"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await stage.wait(2600);
  await stage.shot("05-review");
  await stage.click(panel("Thread inspector"));
  await stage.wait(500);

  // The sidebar: other threads, the row menu, notifications, archived.
  await stage.say("Threads are one flat list. Unread is a dot, not bold type.");
  await stage.click(row("Daylight saving times"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await stage.wait(1500);
  await stage.shot("07-other-thread");
  await stage.click(page.getByRole("button", { name: "Notifications" }).first());
  await stage.say("Notifications and Archived open in the sidebar.", 2000);
  await stage.shot("08-notifications");
  await stage.click(page.getByRole("button", { name: "Notifications" }).first());
  await stage.click(row("Forgiving station search"));
  await stage.wait(700);

  // Palette and themes.
  await stage.say("<kbd>⌘K</kbd> opens commands and notes.");
  await stage.key("Meta+k", 900);
  await stage.type("light", 70);
  await stage.wait(1300);
  await stage.shot("09-palette");
  await stage.say("Two themes, Med Dark and Med Light, from one StyleX token contract.");
  await stage.key("Enter", 500);
  await page.getByRole("button", { name: "Switch to dark theme" }).waitFor();
  await stage.wait(2400);
  await stage.shot("10-light");
  await stage.click(panel("Review"));
  await page.waitForLoadState("networkidle").catch(() => {});
  await stage.wait(1800);
  await stage.shot("11-light-review");
  await stage.click(panel("Thread inspector"));
  await stage.click(page.getByRole("button", { name: "Switch to dark theme" }));
  await stage.wait(900);

  await stage.card(
    "Next",
    "What is left before v2 can replace classic",
    "Pull requests, dashboards and settings are not in the v2 window yet.",
    5200,
    [
      "Pull request page and its place in the rail.",
      "The row menu, quote-reply and fork against a live agent.",
      "The /design flows tab on the same shell parts as the app.",
      "The 16 data-flow faults found while splitting the shell.",
    ],
  );
} catch (error) {
  failed = true;
  console.error(error);
  await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
} finally {
  const result = await stage.close();
  await discard();
  console.log(JSON.stringify({ out, frames: result.frames, pageErrors: result.errors }));
  if (failed) console.error(result.hostLog.slice(-2000));
}
process.exit(failed ? 1 : 0);
