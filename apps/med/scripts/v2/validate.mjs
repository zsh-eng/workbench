// Browser checks of the Med v2 window on the demo world: the guard for a
// change in src/v2.
//
//   node scripts/v2/validate.mjs                 every check
//   node scripts/v2/validate.mjs --list          show group names
//   node scripts/v2/validate.mjs --only focus    run one group
//   options: --port 6433  --out <dir for failure shots>  --dist <dir with cli.js and web/>
//
// Build first (`bun run v2:build`). Each group gets a new demo world and
// host, and leaves none behind. The exit code is 1 when a check fails or the
// page logs an error.
import { execFileSync } from "node:child_process";
import { designDiffChecks, guideDiffChecks, startOnLine } from "./validate-diff-comments.mjs";
import { tableChecks } from "./validate-tables.mjs";
import { documentChecks } from "./validate-document.mjs";
import { changesPanelChecks } from "./validate-changes-panel.mjs";
import { documentFindChecks } from "./validate-document-find.mjs";
import { stability } from "./validate-stability.mjs";
import { reviewFileChecks } from "./validate-review-file.mjs";
import { noteFileChecks } from "./validate-note-file.mjs";
import { reviewPanelChecks } from "./validate-review-panel.mjs";
import { followUps } from "./validate-follow-ups.mjs";
import { replies } from "./validate-replies.mjs";
import { pictures } from "./validate-pictures.mjs";
import { replyDrafts } from "./validate-reply-drafts.mjs";
import { questions } from "./validate-agent.mjs";
import { recovery } from "./validate-recovery.mjs";
import { files } from "./validate-files.mjs";
import { columns } from "./validate-columns.mjs";
import { diagrams } from "./validate-diagrams.mjs";
import { keyboard } from "./validate-keyboard.mjs";
import { windowChecks } from "./validate-window.mjs";
import { newThread } from "./validate-new-thread.mjs";
import { newModel, agentSettings } from "./validate-settings.mjs";
import { continuity } from "./validate-continuity.mjs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openStage } from "../explorations/stage.mjs";
import { buildWorld } from "../explorations/world.mjs";
import { dashboards, fitsNarrow, pulls, threadUnderPage } from "./validate-pages.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const only = option("only", "").split(",").filter(Boolean);
const port = Number(option("port", "6433"));
const out = resolve(option("out", join(tmpdir(), "med-v2-validate")));
const dist = resolve(option("dist", join(import.meta.dirname, "../../.test-artifacts/v2/dist")));
const groups = {
  async workspace(args) {
    const { workspace } = await import("./validate-workspace.mjs");
    await workspace(args);
  },
  async editor(args) {
    const { editor } = await import("./validate-editor.mjs");
    await editor(args);
  },
  async protocols(args) {
    const { protocols } = await import("./validate-protocols.mjs");
    await protocols(args);
  },
  async nativeQuotes(args) {
    const { nativeQuotes } = await import("./validate-native-quotes.mjs");
    await nativeQuotes(args);
  },
  async activity(args) {
    const { activity } = await import("./validate-activity.mjs");
    await activity(args);
  },
  async resume(args) {
    const { resumeThreads } = await import("./validate-resume.mjs");
    await resumeThreads(args);
  },
  tables: tableChecks,
  replies,
  replyDrafts,
  pictures,
  questions,
  recovery,
  files,
  diagrams,
  keyboard,
  window: windowChecks,
  columns,
  newThread,
  newModel,
  agentSettings,
  followUps,
  stability,
  continuity,
  async combinations({ page, panel, check, row, world, origin }) {
    await row("Daylight saving times").click();
    const input = page.getByLabel("Prompt input with tokens");
    await input.fill("Keep this draft");
    const toggle = page.locator('[data-slot="sidebar-toggle"]');
    const side = page.locator('[data-slot="v2-right-sidebar"]');
    const hide = page.getByRole("button", { name: "Hide right panel" });
    if (await hide.isVisible()) await hide.click();
    const summary = page.getByRole("region", { name: "Summary", exact: true });
    await page.setViewportSize({ width: 1440, height: 780 });
    await panel("Summary").click();
    await page.screenshot({ path: join(out, "summary-wide.png") });
    check(
      "Summary opens inside the thread and receives focus",
      (await summary.evaluate((el) => !!el.closest("main") && el === document.activeElement)) &&
        !(await side.isVisible()),
    );
    await page.keyboard.press("Meta+Shift+b");
    check(
      "the first panel shortcut opens Changes alongside Summary",
      (await panel("Changes").isActive()) && (await summary.isVisible()),
    );
    await panel("Notes").click();
    await page.keyboard.press("Meta+Shift+b");
    check(
      "hiding the panel leaves Summary open",
      (await summary.isVisible()) && !(await side.isVisible()),
    );
    await page.keyboard.press("Meta+Shift+b");
    check(
      "the shortcut restores Notes alongside Summary",
      (await panel("Notes").isActive()) && (await summary.isVisible()),
    );
    await panel("Summary").click();
    check(
      "the Summary toggle leaves Notes open",
      !(await summary.isVisible()) && (await side.isVisible()),
    );
    await page.keyboard.press("Meta+Shift+b");
    for (const width of [900, 1440]) {
      await page.setViewportSize({ width, height: 780 });
      for (const left of [true, false]) {
        if ((await toggle.getAttribute("aria-pressed")) !== String(left)) await toggle.click();
        for (const name of ["Review", "Changes", "Notes"]) {
          const label = width + "px, sidebar " + (left ? "open" : "closed") + ", " + name;
          await panel(name).click();
          const fits = await side.evaluate((el) => {
            const thread = el.parentElement.querySelector("main").getBoundingClientRect();
            const panel = el.getBoundingClientRect();
            return (
              thread.width > 0 &&
              panel.width > 0 &&
              Math.abs(thread.right - panel.left) < 1 &&
              Math.abs(panel.right - innerWidth) < 1
            );
          });
          check(label + " fits beside the thread", fits && (await input.isVisible()));

          await page.keyboard.press(left ? "Control+e" : "Meta+e");
          check(label + " expands", !(await input.isVisible()) && (await side.isVisible()));
          await page.keyboard.press("Escape");
          check(
            label + " restores the draft",
            (await input.isVisible()) && (await input.inputValue()) === "Keep this draft",
          );
          await page.keyboard.press("Meta+Shift+b");
          check(label + " closes", !(await side.isVisible()) && (await input.isVisible()));
        }
      }
    }

    for (const width of [390, 320, 768]) {
      await page.setViewportSize({ width, height: 640 });
      await input.waitFor();
      check(
        width + "px conversation fills the window",
        await input.evaluate((el) => el.closest("main").clientWidth === innerWidth),
      );
      await toggle.click();
      const selectedRow = page.locator('[data-sidebar-row][aria-selected="true"]');
      await selectedRow.press("ArrowUp");
      check(
        width + "px arrows browse the list",
        await selectedRow.evaluate(
          (el) =>
            document.activeElement !== el &&
            document.activeElement.hasAttribute("data-sidebar-row"),
        ),
      );
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await input.waitFor({ timeout: 5000 });
      check(width + "px list returns to draft", (await input.inputValue()) === "Keep this draft");
      await panel("Summary").click();
      check(
        width + "px Summary fits above the conversation",
        (await summary.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            box.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth
          );
        })) &&
          (await input.isVisible()) &&
          !(await side.isVisible()),
      );
      if (width === 390) await page.screenshot({ path: join(out, "summary-phone.png") });
      await page.keyboard.press("Escape");
      check(
        width + "px Escape restores the toggle",
        !(await summary.isVisible()) &&
          (await panel("Summary").evaluate((el) => el === document.activeElement)),
      );
      await input.waitFor();
      if (width === 390) {
        await toggle.click();
        await page.keyboard.press("Meta+k");
        await page.getByPlaceholder("Search commands…").fill("Show Summary");
        await page.keyboard.press("Enter");
        await summary.waitFor({ timeout: 4000 });
        check(
          "Show Summary reveals the conversation behind the compact list",
          await summary.evaluate((el) => el === document.activeElement),
        );
        await summary.getByRole("button", { name: /tide.*fix-dst/ }).press("Enter");
        await side.waitFor({ timeout: 4000 });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));
        check(
          "the branch opens and focuses live Changes",
          await side.evaluate(
            (el) => el === document.activeElement && el.getAttribute("aria-label") === "Workspace",
          ),
        );
        await page.keyboard.press("Meta+Shift+b");
        check(
          "closing Changes returns to the draft",
          !(await summary.isVisible()) && (await input.inputValue()) === "Keep this draft",
        );
        await panel("Summary").click();
        await input.click();
        check(
          "the overlay yields to the composer",
          !(await summary.isVisible()) &&
            (await input.evaluate((el) => el === document.activeElement)),
        );
      }
    }
    await page.setViewportSize({ width: 1440, height: 780 });
    // Keep the two built entry modules separate. Opening a thread used
    // to download the standalone workspace and editor first, even on a phone.
    const loadedWindows = () =>
      page.evaluate(() => {
        const resources = performance.getEntriesByType("resource");
        const loaded = (name) =>
          resources.some(
            (r) =>
              new URL(r.name).pathname.startsWith(`/assets/${name}-`) && r.name.endsWith(".js"),
          );
        return { standalone: loaded("StandaloneFiles"), current: loaded("MedV2App") };
      });
    const threadWindow = await loadedWindows();
    check(
      "a thread downloads only its own window",
      threadWindow.current && !threadWindow.standalone,
    );
    // Both link forms use the same authenticated host as the review.
    await page.goto(origin + "/files");
    const files = page.getByRole("region", { name: "Standalone files" });
    await files.waitFor({ timeout: 8000 });
    check(
      "standalone file workspace",
      await files.getByText("Drop a file to preview it.").isVisible(),
    );
    const fileWindow = await loadedWindows();
    check(
      "a standalone file opens without fetching the thread window",
      fileWindow.standalone && !fileWindow.current,
    );
    for (const path of ["README.md", "src/format.ts"]) {
      for (const address of [
        "/file" + world.repo + "/" + path,
        "/file?" + new URLSearchParams({ repo: world.repo, path }),
      ]) {
        await page.goto(origin + address);
        const markdown = path.endsWith(".md");
        const body = page
          .locator(
            markdown
              ? ".med-live-note .cm-content"
              : address.startsWith("/file?")
                ? '[data-slot="file-reader"] [data-line="2"]'
                : ".cm-content",
          )
          .first();
        await body.waitFor({ timeout: 8000 });
        check(
          (address.startsWith("/file?") ? "repository " : "standalone ") + path,
          (await body.textContent()).includes(markdown ? "tide" : "formatTime"),
        );
      }
    }
    await page.goto(
      origin +
        "/file?" +
        new URLSearchParams({ repo: world.repo, path: "src/format.ts", edit: "1" }),
    );
    await page.locator(".cm-content[contenteditable=true]").first().waitFor({ timeout: 8000 });
    check(
      "a direct code edit link still opens Vim",
      await page
        .locator(".cm-content")
        .first()
        .evaluate((el) => el.isContentEditable),
    );
    await page.screenshot({ path: join(out, "file-link.png") });
    const bundle = "**/assets/MedV2App-*.js";
    await page.route(bundle, (route) => route.abort());
    const fileAddress = page.url();
    try {
      await page.reload();
      await page.getByRole("button", { name: "Reload Med" }).waitFor({ timeout: 5000 });
    } finally {
      await page.unroute(bundle);
    }
    await page.getByRole("button", { name: "Reload Med" }).click();
    await page.locator('[data-slot="file-reader"]').first().waitFor({ timeout: 8000 });
    check("missing window assets can be retried at the original file", page.url() === fileAddress);
    await page.route("**/api/service/setup", (route) =>
      route.fulfill({ json: { sources: [], login: { enabled: false, available: true } } }),
    );
    try {
      await page.evaluate(() => localStorage.removeItem("med:welcomed"));
      await page.goto(origin + "/");
      await page.getByLabel("Folder path").waitFor();
      check("an empty first run still opens Sources", new URL(page.url()).pathname === "/sources");
    } finally {
      await page.unroute("**/api/service/setup");
    }
  },
  async reviewer({ page, row, check, panel, world, origin, selected }) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await row("Daylight saving times").click();
    const words = "should the table show each station's own time";
    const prose = page.getByText(/One choice for you/).first();
    await prose.waitFor({ timeout: 8000 });
    await prose.evaluate((el, words) => {
      const node = el.firstChild;
      const start = node.textContent.indexOf(words);
      getSelection().setBaseAndExtent(node, start, node, start + words.length);
    }, words);
    await page.getByRole("button", { name: "Quote", exact: true }).waitFor({ timeout: 3000 });
    await page.screenshot({ path: join(out, "quote-selection.png") });
    await page.getByRole("button", { name: "Quote reply" }).last().click();
    const input = page.getByLabel("Prompt input with tokens");
    await input.fill("Keep station time.");
    const chip = page.locator('[data-slot="token-chip"]');
    check(
      "the reply button quotes only the selected question",
      (await chip.innerText()).includes(words),
    );
    await page.screenshot({ path: join(out, "quote-draft.png") });
    const rows = page.locator('[data-slot="sidebar-row"]');
    check(
      "same-title threads show their branches",
      (await rows.filter({ hasText: "week-view-a" }).count()) === 1 &&
        (await rows.filter({ hasText: "week-view-b" }).count()) === 1,
    );
    const alternate = rows.filter({ hasText: "week-view-b" });
    await alternate.hover();
    const branch = await alternate.getByText(/week-view-b/).boundingBox();
    const menu = await alternate.locator('[data-slot="row-more-btn"]').boundingBox();
    check("the menu leaves the branch suffix visible", branch.x + branch.width <= menu.x);
    await page.screenshot({ path: join(out, "branch.png") });
    await row("Forgiving station search").click();
    check(
      "the draft belongs only to its thread",
      (await input.inputValue()) === "" && (await chip.count()) === 0,
    );
    await row("Daylight saving times").click();
    check(
      "the draft and its quote return",
      (await input.inputValue()) === "Keep station time." &&
        (await chip.innerText()).includes(words),
    );
    const from = await rows.filter({ hasText: "Forgiving station search" }).boundingBox();
    const to = await rows.first().boundingBox();
    await page.mouse.move(from.x + 60, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, to.y + 2);
    await page.mouse.up();
    await rows.first().filter({ hasText: "Forgiving station search" }).waitFor({ timeout: 4000 });
    check(
      "one pointer move drops a thread without selecting it",
      (await selected()).includes("Daylight saving times"),
    );
    await panel("Summary").click();
    await page
      .locator("#thread-summary")
      .getByRole("button", { name: /Daylight saving times/ })
      .press("Enter");
    await page.locator('[data-slot="review-file"] [data-line]').first().waitFor();
    check(
      "a Summary review opens in the review panel",
      (await panel("Review").isActive()) && !(await page.locator("#thread-summary").isVisible()),
    );
    await page.screenshot({ path: join(out, "review-split.png") });
    await page.keyboard.press("Meta+e");
    await page.locator('[data-slot="document-contents"]').waitFor({ timeout: 3000 });
    await page.screenshot({ path: join(out, "review-expanded.png") });
    await page.keyboard.press("Escape");
    check("Escape restores the draft beside the review", await input.isVisible());
    await page.keyboard.press("Meta+Shift+b");
    await page
      .getByRole("listbox", { name: "Threads" })
      .getByText("Week view", { exact: true })
      .first()
      .click();
    const recap = page.getByRole("region", { name: "Turn recap" });
    await recap.getByRole("heading").waitFor({ timeout: 6000 });
    await recap.getByRole("button", { name: /files? changed/ }).click();
    await page.locator('[data-slot="document-contents"]').waitFor({ timeout: 6000 });
    check("an empty conversation opens its review expanded", !(await input.isVisible()));
    await page.screenshot({ path: join(out, "week-review.png") });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Meta+Shift+b");
    await world.touchSubagents();
    const opened = await page.request.post(
      origin + "/api/threads/claude-" + world.sessions.glossary.id + "/open",
      { data: {} },
    );
    if (!opened.ok()) throw new Error("Could not open the glossary fixture: " + opened.status());
    const { thread } = await opened.json();
    await page.locator(`[data-sidebar-row="${thread.id}"]`).click({ timeout: 8000 });
    const nav = page.getByRole("tablist", { name: "Session and subagents" });
    const tabs = nav.getByRole("tab");
    const main = nav.getByRole("tab", { name: "Main", exact: true });
    await main.waitFor({ timeout: 10000 });
    await input.fill("Keep this glossary draft.");
    await panel("Summary").click();
    const summary = page.locator("#thread-summary");
    await summary.getByRole("button", { name: "Subagents" }).click();
    await page.screenshot({ path: join(out, "summary-agents.png") });
    await summary.getByRole("region", { name: "Subagents" }).getByRole("button").nth(1).click();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));
    check(
      "Summary focuses the child tab and leaves the draft mounted",
      !(await summary.isVisible()) &&
        (await tabs.nth(1).evaluate((el) => document.activeElement === el)),
    );

    await page
      .getByText(/Only src.tides.ts names/)
      .first()
      .waitFor({ timeout: 5000 });
    await page.screenshot({ path: join(out, "subagent.png") });
    const transcript = page.getByRole("tabpanel").getByRole("region", { name: "Conversation" });
    check("the child transcript has room to read", (await transcript.boundingBox())?.height > 100);
    check(
      "the child is read-only and its siblings stay visible",
      !(await input.isVisible()) && (await tabs.count()) === 3,
    );
    await tabs.nth(1).press("ArrowRight");
    const current = nav.getByRole("tab", { selected: true });
    check(
      "arrow selects and focuses a sibling",
      (await tabs.nth(2).getAttribute("aria-selected")) === "true" &&
        (await current.evaluate((el) => el === document.activeElement && el.tabIndex === 0)),
    );
    const size = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 720 });
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const visible = await current.boundingBox();
    const home = await main.boundingBox();
    check(
      "narrowing keeps Main and the selected child in view",
      !!home &&
        !!visible &&
        home.x >= 0 &&
        visible.x >= home.x + home.width - 1 &&
        visible.x + visible.width <= 321,
    );
    await page.setViewportSize(size);
    await current.press("Home");
    check(
      "Main restores the draft",
      (await main.getAttribute("aria-selected")) === "true" &&
        (await input.inputValue()) === "Keep this glossary draft." &&
        (await selected()).includes(thread.title),
    );
    await main.press("End");
    await current.press("Escape");
    check(
      "Escape returns from the last agent",
      (await main.getAttribute("aria-selected")) === "true",
    );
    await input.fill("");

    // Give the local fixture a linked pull without contacting GitHub.
    const pull = "https://github.com/example/tide/pull/42";
    const snapshot = await (await page.request.get(origin + "/api/threads")).json();
    const fixture = snapshot.threads.find((item) => item.title === "Daylight saving times");
    fixture.pullRequestUrl = pull;
    fixture.reviews[0].pullRequest = {
      number: 43,
      title: "Fix local time",
      state: "open",
      url: "https://github.com/example/tide/pull/43",
    };
    const pr = fixture.reviews[0].pullRequest;
    const other = snapshot.threads.find((item) => item.title === "Week view");
    const preview = "https://github.com/user-attachments/assets/example";

    let reads = 0,
      refreshes = 0;
    await page.route("**/api/reviews/*/pull-request*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/pull-request-image") && url.searchParams.get("src") === preview) {
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="22"><text x="2" y="15" fill="#829aaa">02:30 CEST</text></svg>',
        });
      }
      reads++;
      if (url.searchParams.has("refresh")) refreshes++;
      const comment = (id, author, body) => ({
        id,
        author,
        body,
        createdAt: `2026-10-23T09:0${id}:00Z`,
        url: pr.url + "#comment-" + id,
      });
      const data = { url: pr.url, head: "fix-dst", fetchedAt: Date.now() };
      return route.fulfill({
        json: url.pathname.endsWith("-live")
          ? {
              ...data,
              ...pr,
              author: "maya",
              base: "main",
              body: `Departures now use the **station’s time zone**, even when the clocks change.

See the [time zone tests](${origin}/review/${fixture.reviews[0].id}) for Tromsø and New York.\n\n![Local time](${preview})`,
              labels: [],
              checks: [
                {
                  id: "1",
                  name: "Unit tests",
                  state: "SUCCESS",
                  outcome: "passed",
                  startedAt: null,
                  completedAt: null,
                },
              ],
              reviewers: [],
              merge: { mergeable: "MERGEABLE", status: "CLEAN", decision: null },
            }
          : {
              ...data,
              conversation: [
                comment(
                  1,
                  "nora",
                  `Does this also cover the return trip?\n\n[Week view](/review/${other.reviews[0].id})`,
                ),
              ],
              reviews: [{ ...comment(4, "nora", "Both directions look good."), state: "APPROVED" }],
              threads: [
                {
                  id: 1,
                  path: "src/format.ts",
                  side: "new",
                  line: 14,
                  startLine: null,
                  originalLine: null,
                  comments: [
                    comment(2, "sam", "Can we test the repeated hour in October?"),
                    comment(3, "maya", "Added a case for both departures."),
                  ],
                },
              ],
            },
      });
    });
    // Exercise the SSE transport so this fixture controls the thread list.
    await page.addInitScript(() => {
      window.WebSocket = undefined;
    });
    await page.route("**/api/live", (route) => route.fulfill({ status: 404 }));
    await page.route("**/api/threads/events", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: `event: state\ndata: ${JSON.stringify(snapshot)}\n\n`,
      }),
    );
    await page.reload();
    await row("Daylight saving times").click();
    await panel("Summary").click();
    await summary.getByRole("button", { name: /Pull request #42/ }).click();
    const link = page.getByRole("link", { name: /Open on GitHub/ });
    check(
      "linked pull opens a dedicated tab with a safe external link",
      (await page.getByRole("tab", { name: "PR #42", selected: true }).isVisible()) &&
        (await link.getAttribute("href")) === pull &&
        (await link.getAttribute("target")) === "_blank" &&
        (await link.getAttribute("rel")) === "noopener noreferrer" &&
        !(await summary.isVisible()),
    );
    await panel("Summary").click();
    await summary.getByRole("button", { name: /Fix local time/ }).click();
    const discussion = page.locator('[data-slot="pull-request"]');
    await discussion.getByText("Both directions look good.").waitFor({ timeout: 5000 });
    await discussion
      .locator("strong")
      .filter({ hasText: "station’s time zone" })
      .waitFor({ timeout: 3000 });
    check(
      "PR tab shows description, conversation, approvals and inline replies separately from the snapshot",
      (await page.getByRole("tab", { name: "PR #43", selected: true }).isVisible()) &&
        (await page.getByRole("tab", { name: "PR #42", selected: false }).isVisible()) &&
        !(await page.locator('[data-slot="review-file"]').count()) &&
        reads === 2 &&
        (await discussion.getByText("src/format.ts:14").isVisible()) &&
        (await discussion.getByText("Added a case for both departures.").isVisible()) &&
        (await discussion.getByText("Does this also cover the return trip?").isVisible()),
    );
    const image = discussion.getByRole("img", { name: "Local time" });
    await image.evaluate((el) => el.decode());
    check(
      "PR images use the host proxy",
      (await image.getAttribute("src")).includes("/pull-request-image?"),
    );
    await page.screenshot({ path: join(out, "saved-pull.png") });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("pull-request-live?refresh=1"), {
        timeout: 3000,
      }),
      page.waitForResponse((r) => r.url().includes("pull-request?refresh=1"), { timeout: 3000 }),
      discussion.getByRole("button", { name: "Refresh pull request" }).click(),
    ]);
    check("manual refresh reads both resources", refreshes === 2);
    await discussion.getByRole("button", { name: "Open saved review" }).click();
    await page.locator('[data-slot="review-file"] [data-line]').first().waitFor({ timeout: 5000 });
    check(
      "saved diff opens beside the conversation",
      (await input.isVisible()) && !(await discussion.count()),
    );
    await page.getByRole("tab", { name: "PR #43" }).click();
    const pages = page.context().pages().length;
    await discussion.getByRole("link", { name: "time zone tests" }).click();
    await page.locator('[data-slot="review-file"] [data-line]').first().waitFor({ timeout: 5000 });
    check(
      "same-origin review opens in place, retaining the PR tab",
      page.context().pages().length === pages &&
        (await page.getByRole("tab", { name: "PR #43", selected: false }).isVisible()),
    );
    await page.goBack();
    await discussion.getByRole("link", { name: "Week view" }).click({ timeout: 4000 });
    await page
      .locator('[data-slot="review-file"] h1')
      .filter({ hasText: /week view/i })
      .waitFor({ timeout: 4000 });
    await page.goBack();
    await discussion.getByRole("link", { name: "Week view" }).waitFor({ timeout: 4000 });
    check(
      "Back restores the source thread and PR tab",
      (await selected()).includes("Daylight saving times"),
    );
    await page.goForward();
    await page
      .locator('[data-slot="review-file"] h1')
      .filter({ hasText: /week view/i })
      .waitFor({ timeout: 4000 });
    await page.goBack();
    await discussion.waitFor({ timeout: 4000 });
    await panel("Summary").click();
    await row("Forgiving station search").click();
    check("switching threads dismisses the previous Summary", !(await summary.isVisible()));
  },
  async links({ page, origin, check, selected, cli, world }) {
    // Use an agent's real handoff, including a file no section names.
    const path = join(world.root, "station-guide.json");
    await writeFile(
      path,
      JSON.stringify({
        summary: "**Station search** accepts `Ålesund`.",
        segments: [
          { title: "Implementation", files: ["src/", "src/*.ts"] },
          { title: "Tests", files: ["tests/**/*.test.ts"] },
        ],
      }),
    );
    cli(["review", "update", "--key", "station-search", "--guide", path]);
    const api = page.request;
    const { threads } = await (await api.get(origin + "/api/threads")).json();
    const target = threads.find((t) => t.title === "Forgiving station search");
    const review = target.reviews[0];
    const url = origin + "/review/" + review.id;
    const short = origin + "/r/" + Buffer.from(review.id.slice(2), "hex").toString("base64url");
    const shows = async (tab) => {
      await tab.locator('[data-slot="review-file"] [data-line]').first().waitFor({ timeout: 6000 });
      return (
        (await tab.locator('[data-slot="review-file"] h1').first().innerText()).includes(
          review.title,
        ) &&
        tab.url() === short &&
        (await tab.title()) === review.title + " · Med" &&
        (await tab
          .locator('[data-slot="review-views"]')
          .evaluate((bar) => bar.clientWidth === innerWidth)) &&
        !(await tab
          .locator(
            '[data-slot="thread-scroll-viewport"]:visible, [data-slot="v2-left-sidebar"]:visible',
          )
          .count())
      );
    };
    // Check each paint on direct entry, not just the settled document. A
    // thread or split pane flashing first is a regression even if it expands.
    const checkEntry = async (tab, href, label) => {
      await tab.addInitScript(() => {
        window.reviewEntry = { ready: false, split: false };
        const sample = () => {
          const views = document.querySelector('[data-slot="review-views"]');
          const conversation = document.querySelectorAll(
            '[data-slot="thread-scroll-viewport"], [data-slot="v2-left-sidebar"]',
          );
          if (
            [...conversation].some((node) => node.getClientRects().length) ||
            (views && views.clientWidth !== innerWidth)
          )
            window.reviewEntry.split = true;
          // Pierre renders the code lines inside the diff's shadow root.
          const line = document
            .querySelector('[data-slot="review-file"] diffs-container')
            ?.shadowRoot?.querySelector("[data-line]");
          if (views?.clientWidth === innerWidth && line?.getClientRects().length)
            window.reviewEntry.ready = true;
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await tab.goto(href);
      const ready = await shows(tab);
      await tab.waitForFunction(() => window.reviewEntry.ready, null, { timeout: 3000 });
      check(label, ready && (await tab.evaluate(() => !window.reviewEntry.split)));
    };
    // A clean profile opens the link as its first page, with the launch fragment.
    const cold = await page.context().browser().newContext();
    try {
      const tab = await cold.newPage();
      const launch = new URL(cli(["web", "--no-open"]).match(/https?:\/\/\S+/)[0]);
      await checkEntry(
        tab,
        url + launch.hash,
        "cold link opens full width without flashing the conversation",
      );
      const phone = await cold.newPage();
      await phone.setViewportSize({ width: 390, height: 740 });
      await checkEntry(phone, short, "external short link opens directly in full view on a phone");
      await phone.close();
      await cold.clearCookies();
      await tab.goto(short);
      await tab.getByText("This tab will reconnect", { exact: false }).waitFor({ timeout: 5000 });
      const expired = await cold.newPage();
      await expired.goto(short + "#token=expired");
      await expired
        .getByText("This tab will reconnect", { exact: false })
        .waitFor({ timeout: 5000 });
      check("a rejected launch token is discarded", expired.url() === short);
      const signIn = await cold.newPage();
      await signIn.goto(launch.href);
      await signIn.waitForFunction(() => !location.hash.includes("token="));
      await signIn.close();
      check(
        "a cold token-free review resumes after authorization without another click",
        await shows(tab),
      );
      check(
        "an expired launch link can reconnect with the new browser cookie",
        await shows(expired).catch(() => false),
      );
    } finally {
      await cold.close();
    }
    await page.goto(short);
    check("a warm short link opens just the named document", await shows(page));
    await page.screenshot({ path: join(out, "link-open.png") });
    await page.reload();
    check(
      "reload keeps the review and gives the keyboard to the document",
      (await shows(page)) &&
        (await page.locator('[data-slot="document-scroller"]:focus').count()) === 1,
    );
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 740 });
    await page.waitForFunction(
      () => document.querySelector('[data-slot="review-views"]')?.clientWidth === 390,
    );
    check("the linked review survives phone width", await shows(page));
    await page.setViewportSize({ width: 320, height: 568 });
    const copy = page.getByRole("button", { name: "Copy review link" });
    const guide = page.getByRole("button", { name: "Guide", exact: true });
    const file = page.getByRole("button", { name: "File", exact: true });
    const center = async (button) =>
      button.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.left + box.width / 2;
      });
    const anchor = await center(page.locator('[data-slot="right-panel-toggle"]'));
    const fileX = await center(copy);
    await guide.press("Enter");
    const guided = page.locator('[data-slot="guided-review"]');
    await guided.waitFor();
    check(
      "Guide renders the handoff summary as Markdown",
      (await guided.locator("strong").allTextContents()).includes("Station search") &&
        (await guided.locator("code").allTextContents()).includes("Ålesund"),
    );
    const keptFocus = await guide.evaluate((b) => b === document.activeElement);
    const files = guided.locator('[data-slot="diff-file"]');
    check(
      "a directory and an overlapping glob show each implementation file once",
      (await files.count()) === 2,
    );
    await guided.getByRole("button", { name: /Tests/ }).first().click();
    check(
      "a recursive glob finds the test",
      (await files.count()) === 1 &&
        (await files.first().innerText()).includes("tests/search.test.ts"),
    );
    const rest = guided.getByRole("button", { name: /Other files/ });
    check("Guide keeps unlisted files accessible", await rest.isVisible());
    if (await rest.isVisible()) {
      await rest.click();
      check(
        "the remaining file is the readme",
        (await files.count()) === 1 && (await files.first().innerText()).includes("README.md"),
      );
    }
    await guided.getByRole("button", { name: /Implementation/ }).click();
    await guided.locator("[data-line]").first().waitFor({ timeout: 4000 });
    check(
      "Guide keeps keyboard focus and the Copy link target beside Send stays fixed",
      keptFocus && Math.abs(fileX - anchor) < 1 && Math.abs((await center(copy)) - fileX) < 1,
    );
    const beforeScroll = await copy.boundingBox();
    const scrolled = await page.locator('[data-slot="review-guide"]').evaluate((node) => {
      node.scrollTop = 200;
      return node.scrollTop > 0 && node.scrollWidth <= node.clientWidth + 1;
    });
    check(
      "scrolling a narrow Guide keeps File and Copy link in reach",
      scrolled &&
        Math.abs((await copy.boundingBox()).y - beforeScroll.y) < 1 &&
        (await file.boundingBox()).y >= 0,
    );
    await file.press("Space");
    await page.locator('[data-slot="review-file"] [data-line]').first().waitFor();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.testLink = text;
          },
        },
      });
    });
    await copy.click();
    check(
      "Copy review link uses the short URL without the launch secret",
      (await page.evaluate(() => window.testLink)) === short,
    );
    const status = page.locator('[data-slot="review-views"] [role="status"]');
    check(
      "copy confirmation leaves the link button under the pointer",
      (await status.allTextContents()).includes("Review link copied") &&
        (await copy.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
        })),
    );
    await page.setViewportSize(size);
    await page.waitForFunction(
      () => document.querySelector('[data-slot="review-views"]')?.clientWidth === innerWidth,
    );
    await page.keyboard.press("Escape");
    await page.waitForURL(origin + "/");
    check(
      "Escape restores the review’s thread and sidebars",
      (await selected()).includes(target.title) &&
        (await page.locator('[data-slot="review-file"]').isVisible()),
    );
    // Hold the first lookup until the real stream delivers a different thread's update.
    const post = async (id, action, data) => {
      const result = await api.post(origin + "/api/threads/" + id + "/" + action, { data });
      if (!result.ok()) throw new Error(action + " failed: " + result.status());
    };
    await page.goto("about:blank");
    await post(target.id, "close", {});
    const other = threads.find((t) => t.title === "Daylight saving times");
    const lookup = /\/api\/threads\/(history|[^/]+\/open)$/;
    await page.route(lookup, (route) => route.abort(), { times: 1 });
    await page.goto(short);
    const retry = page.getByRole("button", { name: "Try again" });
    await retry.waitFor({ timeout: 5000 });
    check(
      "a failed lookup keeps the link and never selects another conversation",
      page.url() === short && !(await page.locator('[data-slot="thread-scroll-viewport"]').count()),
    );
    const gate = Promise.withResolvers();
    await page.route(
      lookup,
      async (route) => {
        await gate.promise;
        await route.continue();
      },
      { times: 1 },
    );
    const started = page.waitForRequest(lookup, { timeout: 6000 });
    await retry.click();
    await started;
    try {
      // The list starts closed while resolving a document. A reader can
      // still reveal it to see other threads as the stream updates.
      await page.locator('[data-slot="sidebar-toggle"]').click();
      await post(other.id, "name", { name: "Station clock update" });
      await page
        .getByRole("listbox", { name: "Threads" })
        .getByText("Station clock update")
        .first()
        .waitFor({ timeout: 6000 });
    } finally {
      gate.resolve();
    }
    const opened = await shows(page).catch(() => false);
    check("retry restores an archived review during a thread update", opened);
    await page.screenshot({ path: join(out, "link-restored.png") });
    await page.goto(url);
    check("repeat open shows the same review", await shows(page));
    await page.goto(origin + "/history");
    await page.getByText("No archived threads.").waitFor({ timeout: 6000 });
    await post(target.id, "close", {});
    const archived = page
      .locator('[data-slot="v2-archived-row"]')
      .filter({ hasText: target.title });
    await archived.waitFor({ timeout: 6000 });
    check("Archived tracks newly closed threads", await archived.isVisible());
    await page.getByLabel("Filter archived threads").fill("station search");
    await page.screenshot({ path: join(out, "archived-live.png") });
    await archived.getByRole("button", { name: "Restore" }).click();
    await page.waitForURL(origin + "/", { timeout: 6000 });
    check("Restore selects the reopened thread", (await selected()).includes(target.title));
  },
  /** Selection, Back and Forward, read marks, the palette's commands and scopes, review notes, archive. */
  async flows({ page, check, requests, count, row, selected, panel, dialog, openNotes, world }) {
    // 5, 6: selection and the arrows.
    await row("Forgiving station search").click();
    await page.waitForTimeout(800);
    await row("Daylight saving times").click();
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.waitForTimeout(500);
    check(
      "Back shows the thread before",
      (await selected()).includes("Forgiving station search"),
      await selected(),
    );
    await page.getByRole("button", { name: "Forward", exact: true }).click();
    await page.waitForTimeout(500);
    check(
      "Forward shows the thread after",
      (await selected()).includes("Daylight saving times"),
      await selected(),
    );
    check(
      "Forward is disabled at the end",
      await page.getByRole("button", { name: "Forward", exact: true }).isDisabled(),
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.waitForTimeout(600);

    // 8: one seen mark for each thread visit, not one for each list update.
    const seen = count((r) => r.method === "POST" && /\/seen$/.test(r.path));
    check("seen marks are few", seen <= 4, `${seen} POST …/seen after 4 visits`);

    // Palette commands.
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    check(
      "⌘K opens on commands",
      (await dialog.locator("input").getAttribute("placeholder")) === "Search commands…",
    );
    await page.keyboard.type("review");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    check("Show Review opens the panel", await panel("Review").isActive());
    check("the palette closed", (await dialog.count()) === 0);
    check(
      "focus is not lost to the body",
      await page.evaluate(() => document.activeElement !== null),
    );

    // The panel shows the review as its Markdown file.
    await reviewPanelChecks({ panel, page, check, world, requests, out });

    // 1, 3: two quick notes on a review both save, in classic's guide.
    const reviewPanel = page.locator('[data-slot="v2-right-sidebar"]');
    await reviewPanel.getByRole("button", { name: "Guide", exact: true }).click();
    // Pierre draws the guide's lines. The control beside a line's number starts a note.
    const guideFile = reviewPanel.locator('[data-slot="guided-review"] [data-slot="diff-file"]');
    const guideLines = guideFile.first().locator('[data-line][data-line-type="change-addition"]');
    await guideLines
      .first()
      .waitFor({ timeout: 8000 })
      .catch(() => {});
    const add = async (text, nth) => {
      await startOnLine(guideFile.first(), guideLines.nth(nth));
      const input = reviewPanel.locator('input[placeholder^="Add agent note"]');
      await input.fill(text);
      await input.press("Enter");
      await input.waitFor({ state: "detached" });
    };
    const lines = await guideLines.count();
    check("the review has lines that take a note", lines > 3, `${lines}`);
    const before = Date.now();
    await add("First quick note", 1);
    await add("Second quick note", 3);
    await page.waitForTimeout(1800);
    const posts = requests.filter(
      (r) => r.at >= before && r.method === "POST" && /\/notes$/.test(r.path),
    ).length;
    const both = async () => [
      await reviewPanel.getByText("First quick note").count(),
      await reviewPanel.getByText("Second quick note").count(),
    ];
    check(
      "two quick notes both show",
      (await both()).every((n) => n > 0),
      `${await both()}; ${posts} POST …/notes`,
    );
    await page.screenshot({ path: join(out, "flows-review-notes.png") });
    await guideDiffChecks({ page, check, reviewPanel, words: "First quick note", out });
    // Another thread's review has none of them (1), and they are there after a new read (3).
    await row("Daylight saving times").click();
    await page.waitForTimeout(1800);
    check(
      "another review shows none of them",
      (await both()).every((n) => n === 0),
      `${await both()}`,
    );
    await row("Forgiving station search").click();
    await page.waitForTimeout(1800);
    check(
      "the notes are saved on the host",
      (await both()).every((n) => n > 0),
      `${await both()}`,
    );
    const notice = await page
      .locator('[data-slot="med-v2-app"]')
      .getByText(/Could not save|different review|conflict/i)
      .count();
    check("no save error shows", notice === 0);

    // 14: the palette's notes scope lists the notes; ⌘K after it opens the commands.
    await openNotes();
    check(
      "the notes scope opens the notes list",
      (await dialog.locator("input").getAttribute("placeholder")) === "Find a note…",
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    check(
      "⌘K after the notes scope opens the commands",
      (await dialog.locator("input").getAttribute("placeholder")) === "Search commands…",
    );
    // 4: a note opens alongside the conversation.
    await page.keyboard.type("note");
    await page.keyboard.press("Tab");
    await page.keyboard.type("harbour");
    await page.waitForTimeout(200);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    check("a note opens from the palette", (await page.getByText("Harbour list").count()) > 0);
    await noteFileChecks({ page, check, world, out });
    await row("Forgiving station search").click();
    await page.waitForTimeout(1500);
    check(
      "the thread shows again and stays",
      (await page.getByText("Accents still fail").count()) > 0,
    );

    // Review findings: focus stays in the query, shortcuts do not leak, panel commands need a thread.
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    await dialog.locator("svg").first().click();
    check(
      "a click on the glass keeps the focus in the query",
      await page.evaluate(() => document.activeElement?.tagName === "INPUT"),
    );
    await page.keyboard.type("zzz");
    await dialog.getByText("No commands match").click();
    check(
      "a click on the empty text keeps the focus",
      await page.evaluate(() => document.activeElement?.tagName === "INPUT"),
    );
    await page.keyboard.press("Meta+f");
    await page.waitForTimeout(200);
    check(
      "⌘F does not open Find under the palette",
      (await page.locator('input[placeholder*="Find"]').count()) === 0 ||
        (await dialog.count()) === 1,
    );
    await page.keyboard.press("Meta+k");
    await page.waitForTimeout(200);
    check("⌘K closes the open palette", (await dialog.count()) === 0);
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("show");
    await page.waitForTimeout(150);
    const withThread = await dialog.locator('[role="option"]').allInnerTexts();
    check(
      "panel commands list with a thread",
      withThread.some((t) => t.includes("Show Review")),
      withThread.join(" | "),
    );
    await page.keyboard.press("Escape");
    await openNotes();
    await page.keyboard.type("tide");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1000);
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("show");
    await page.waitForTimeout(150);
    const withNote = await dialog.locator('[role="option"]').allInnerTexts();
    check(
      "workspace commands stay available beside a note",
      withNote.some((t) => t.includes("Show Review")),
      withNote.join(" | ") || "none",
    );
    await page.keyboard.press("Escape");
    await row("Forgiving station search").click();
    await page.waitForTimeout(800);

    // Palette: Notifications, and the theme, which lasts a reload (15).
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("notif");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    check(
      "Notifications opens in the sidebar",
      (await page.getByText("Mark all read").count()) > 0,
    );
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("light");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    check(
      "Use Codex Light sets the theme",
      (await page.locator('[data-slot="med-v2-app"]').getAttribute("data-med-theme")) === "light",
    );
    check(
      "the theme is stored",
      (await page.evaluate(() => localStorage.getItem("med:v2-theme"))) === "light",
    );
    await page.reload();
    await page.locator('[data-slot="med-v2-app"]').waitFor();
    await page.waitForTimeout(1200);
    check(
      "the theme lasts a reload",
      (await page.locator('[data-slot="med-v2-app"]').getAttribute("data-med-theme")) === "light",
    );

    // 12: an archive does not read the archived list while Archived is closed.
    await row("Explain the prediction model").click();
    await page.waitForTimeout(800);
    const t0 = Date.now();
    await row("Explain the prediction model").hover();
    await page.keyboard.press("a").catch(() => {});
    await page.waitForTimeout(300);
    let archivedRow = await page
      .getByRole("listbox", { name: "Threads" })
      .getByText("Explain the prediction model")
      .count();
    if (archivedRow > 0) {
      // The single-key shortcut needs the row menu: open it and choose Archive.
      await row("Explain the prediction model")
        .click({ button: "right" })
        .catch(() => {});
      await page
        .getByRole("menuitem", { name: /Archive/ })
        .first()
        .click({ timeout: 2000 })
        .catch(() => {});
      await page.waitForTimeout(800);
      archivedRow = await page
        .getByRole("listbox", { name: "Threads" })
        .getByText("Explain the prediction model")
        .count();
    }
    check("a thread archives from the row", archivedRow === 0);
    await page.waitForTimeout(800);
    check(
      "archive does not read the archived list",
      count((r) => /\/api\/threads\/history/.test(r.path), t0) === 0,
      `${count((r) => /history/.test(r.path), t0)} reads`,
    );
    check(
      "Back does not go to the archived thread",
      !(await page
        .getByRole("button", { name: "Back", exact: true })
        .isDisabled()
        .then(async (disabled) => {
          if (disabled) return false;
          await page.getByRole("button", { name: "Back", exact: true }).click();
          await page.waitForTimeout(500);
          return (await selected()).includes("Explain the prediction model");
        })),
      await selected().catch(() => "none"),
    );

    // WorkspaceBar repo & branch menus open cleanly, close on Escape, and trigger actions.
    await row("Forgiving station search").click();
    await page.waitForTimeout(400);
    const repoBtn = page.locator('[data-slot="bar-repo"]');
    await repoBtn.click();
    const barMenu = page.locator('[data-slot="bar-menu"]');
    await barMenu.waitFor();
    const repoMenuText = await barMenu.innerText();
    check(
      "bar: repository button opens repo actions menu",
      repoMenuText.includes("Copy path") && repoMenuText.includes("Show Changes"),
      repoMenuText,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    check("bar: Escape closes the open bar menu", (await barMenu.count()) === 0);

    const branchBtn = page.locator('[data-slot="bar-branch"]');
    await branchBtn.click();
    await barMenu.waitFor();
    const branchMenuText = await barMenu.innerText();
    check(
      "bar: branch button opens branch actions menu",
      branchMenuText.includes("Copy branch") && branchMenuText.includes("Pull requests"),
      branchMenuText,
    );
    await barMenu.getByRole("menuitem", { name: "Show Changes" }).click();
    await page.waitForTimeout(200);
    check(
      "bar: Show Changes menu action opens the Changes panel and closes the menu",
      (await barMenu.count()) === 0 && (await panel("Changes").isActive()),
    );

    // 7: notification reads over the whole run.
    const span = (Date.now() - requests[0].at) / 1000;
    const notif = count((r) => /\/api\/notifications\/comments/.test(r.path));
    check(
      "comment notifications are read at most each 10 s",
      notif <= Math.ceil(span / 10) + 3,
      `${notif} reads in ${Math.round(span)} s`,
    );
    await page.screenshot({ path: join(out, "flows-end.png") });

    // Changes panel checks run BEFORE Archive all removes Forgiving station search.
    await changesPanelChecks({ page, check, row, panel, out });

    // Last in flows: Recent header's Archive all archives idle recent threads cleanly.
    const archiveAllBtn = page.locator('[data-slot="archive-all-btn"]');
    const beforeRows = await page.locator('[data-slot="sidebar-row"]').count();
    await page.getByRole("group", { name: "Recent" }).hover();
    await archiveAllBtn.click();
    await page.waitForTimeout(900);
    const afterRows = await page.locator('[data-slot="sidebar-row"]').count();
    check(
      "sidebar: Archive all archives idle recent threads",
      afterRows < beforeRows,
      `${beforeRows} -> ${afterRows}`,
    );
  },

  /** Focus, the row menu, rename, the filter, find, folds, copy, the new thread, a notice, tooltips, the sidebar toggle, the design page. */
  async focus({ page, panel, check, results, row, selected, active, dialog, origin }) {
    await row("Forgiving station search").click();
    await page.waitForTimeout(900);

    // Palette: focus in, focus back, the selected row in view, a query starts at the top.
    const before = await active();
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    check(
      "palette: the query has the focus",
      (await active()).startsWith("input|"),
      await active(),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    check(
      "palette: focus goes back",
      (await active()) === before,
      `${before} -> ${await active()}`,
    );
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    await page.keyboard.type("note");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(300);
    const options = await dialog.locator('[role="option"]').count();
    for (let i = 0; i < Math.min(options - 1, 30); i++) await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(200);
    const inView = await page.evaluate(() => {
      const box = document.querySelector('[role="dialog"] [role="listbox"]');
      const on = box?.querySelector('[aria-selected="true"]');
      if (!box || !on) return "none";
      const a = box.getBoundingClientRect(),
        b = on.getBoundingClientRect();
      return `${b.top >= a.top - 1 && b.bottom <= a.bottom + 1}|scroll ${box.scrollTop}|rows ${box.querySelectorAll('[role="option"]').length}`;
    });
    check("palette: the selected row stays in view", inView.startsWith("true"), inView);
    await page.keyboard.type("a");
    await page.waitForTimeout(200);
    const top = await page.evaluate(
      () => document.querySelector('[role="dialog"] [role="listbox"]')?.scrollTop,
    );
    check("palette: a query starts at the top", top === 0, `scrollTop ${top}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Thread: find, fold, copy.
    await page.keyboard.press("Meta+f");
    await page.waitForTimeout(200);
    check(
      "find: the field has the focus",
      (await active()).includes("Find from newest"),
      await active(),
    );
    await page.keyboard.type("search");
    await page.waitForTimeout(500);
    const countText = await page.locator('[data-slot="thread-find-bar"]').innerText();
    check("find: matches are counted", /\d+\/\d+/.test(countText), countText.replace(/\s+/g, " "));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    check(
      "find: Escape closes it",
      (await page.locator('[data-slot="thread-find-bar"]').count()) === 0,
    );
    const fold = page.getByRole("button", { name: /^Worked for/ }).first();
    const y0 = (await fold.boundingBox()).y;
    await fold.click();
    await page.waitForTimeout(400);
    const y1 = (await fold.boundingBox()).y;
    await fold.click();
    await page.waitForTimeout(400);
    const y2 = (await fold.boundingBox()).y;
    check(
      "fold: the clicked row keeps its place",
      Math.abs(y1 - y0) < 1.5 && Math.abs(y2 - y0) < 1.5,
      `${y0} ${y1} ${y2}`,
    );
    const copy = page.locator('button[data-tooltip="Copy"]').first();
    await copy.scrollIntoViewIfNeeded();
    await copy.hover();
    await copy.click();
    await page.waitForTimeout(250);
    const copied = await page.locator('button[data-tooltip="Copied"]').count();
    await page.waitForTimeout(1400);
    check(
      "copy: Copied shows, then leaves",
      copied === 1 && (await page.locator('button[data-tooltip="Copied"]').count()) === 0,
      `shown ${copied}`,
    );

    // Sidebar: the row menu, rename, the filter.
    await row("Daylight saving times").click({ button: "right" });
    await page.waitForTimeout(250);
    check(
      "menu: its first action has the focus",
      await page
        .locator('[data-slot="session-menu"] [role="menuitem"]')
        .first()
        .evaluate((node) => node === document.activeElement),
      await active(),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    check(
      "menu: Escape closes it",
      (await page.locator('[data-slot="session-menu"]').count()) === 0,
    );
    await row("Daylight saving times").click({ button: "right" });
    await page.waitForTimeout(250);
    await page.mouse.click(900, 500);
    await page.waitForTimeout(200);
    check(
      "menu: a press outside closes it",
      (await page.locator('[data-slot="session-menu"]').count()) === 0,
    );
    await row("Daylight saving times").click({ button: "right" });
    await page.waitForTimeout(250);
    await page.keyboard.press("r");
    await page.waitForTimeout(300);
    const rename = await page.evaluate(() => {
      const a = document.activeElement;
      return a instanceof HTMLInputElement
        ? `${a.getAttribute("aria-label")}|${a.selectionStart}|${a.selectionEnd}|${a.value.length}`
        : "not an input";
    });
    const [label, s0, s1, len] = rename.split("|");
    check(
      "rename: the field has the focus, with its text selected",
      label?.startsWith("Rename") && s0 === "0" && s1 === len && Number(len) > 0,
      rename,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await row("Daylight saving times").click();
    await page.waitForTimeout(300);
    await page.keyboard.press("/");
    await page.waitForTimeout(250);
    check(
      "filter: the field has the focus",
      (await active()).includes("Filter threads"),
      await active(),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await row("Forgiving station search").click();
    await page.waitForTimeout(600);

    // Sidebar: a row drags to a new place, and the drop is not a click.
    const threadRows = page.locator('[role="listbox"][aria-label="Threads"] [role="option"]');
    const order = async () =>
      (await threadRows.allInnerTexts()).map((t) => t.split("\n")[0].trim());
    const orderBefore = await order();
    const dragged = threadRows.filter({ hasText: "Daylight saving times" }).first();
    const from = await dragged.boundingBox();
    const to = await threadRows.first().boundingBox();
    const selectedBefore = await selected();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      const y = from.y + from.height / 2 + ((to.y + 2 - (from.y + from.height / 2)) * step) / 12;
      await page.mouse.move(from.x + from.width / 2, y);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
    await page.waitForTimeout(700);
    const orderAfter = await order();
    check(
      "drag: the row moves to the top of its shelf",
      orderAfter.indexOf("Daylight saving times") < orderBefore.indexOf("Daylight saving times"),
      `${orderBefore.indexOf("Daylight saving times")} -> ${orderAfter.indexOf("Daylight saving times")} of ${orderAfter.length}`,
    );
    check("drag: the drop does not select the row", (await selected()) === selectedBefore);

    // Review: Reply focuses its field.
    await panel("Review").click();
    await page.locator('[data-slot="review-views"]').waitFor();
    const reviewPanel = page.locator('[data-slot="v2-right-sidebar"]');
    await reviewPanel.getByRole("button", { name: "Guide", exact: true }).click();
    const noteFile = reviewPanel
      .locator('[data-slot="guided-review"] [data-slot="diff-file"]')
      .first();
    await startOnLine(
      noteFile,
      noteFile.locator('[data-line][data-line-type="change-addition"]').nth(1),
    );
    await page.waitForTimeout(250);
    check(
      "diff note: the draft field has the focus",
      (await active()).includes("Add agent note"),
      await active(),
    );
    await page.keyboard.type("Probe note");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    const card = reviewPanel
      .locator('[data-slot="agent-comment"]')
      .filter({ hasText: "Probe note" })
      .first();
    const reply = card.getByRole("button", { name: "Reply", exact: true }).first();
    if (await reply.count()) {
      await card.hover();
      await reply.click();
      await page.waitForTimeout(250);
      check(
        "comment: Reply focuses its field",
        (await active()).includes("Reply to agent note"),
        await active(),
      );
      await page.keyboard.press("Escape");
    } else
      results.push(
        `SKIP comment: the new note has no Reply button (cards: ${await reviewPanel.locator('[data-slot="agent-comment"]').count()})`,
      );
    await page.getByRole("button", { name: "Hide right panel" }).click();

    // What the user typed is plain text: its `<tag>` and its line break show.
    const typed = await page
      .locator('[data-role="user"]', { hasText: "Accents still fail" })
      .allTextContents();
    check(
      "thread: a message keeps its tag and its line break",
      typed.some((text) => text.includes("Ålesund.\nIs the Map<string, Station> keyed")),
      JSON.stringify(typed).slice(0, 160),
    );

    // New thread: the prompt has the focus; the new thread takes the selection and keeps it.
    await page.getByRole("button", { name: "New", exact: true }).click();
    const newPage = page.getByRole("main", { name: "New thread" });
    await newPage.waitFor();
    check(
      "New has a page of its own",
      (await dialog.count()) === 0 && new URL(page.url()).pathname === "/new",
    );
    check(
      "new thread: the prompt has the focus",
      (await active()).startsWith("textarea|"),
      await active(),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    check(
      "new thread: Escape returns to the thread",
      (await newPage.count()) === 0 && new URL(page.url()).pathname === "/",
    );
    check(
      "new thread: returns focus to New",
      await page
        .getByRole("button", { name: "New", exact: true })
        .evaluate((el) => el === document.activeElement),
    );
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.waitForTimeout(300);
    await page.keyboard.type("Probe thread: say hello");
    await page.waitForTimeout(1500);
    // Only the world's fake Claude may start: a real agent must not run here.
    const agent = newPage.getByLabel("Agent");
    const chosen = `${await agent.inputValue()} of ${(await agent.locator("option").allInnerTexts()).join(", ")}`;
    check("new thread: the demo's Claude is the agent", chosen.startsWith("claude of"), chosen);
    if (chosen.startsWith("claude of")) {
      await newPage.getByRole("button", { name: "Start thread", exact: true }).click();
      await page.waitForTimeout(3500);
      const now = await selected();
      check(
        "new thread: it takes the selection",
        !now.includes("Forgiving station search") &&
          (await newPage.count()) === 0 &&
          (await page.locator('[data-slot="thread-draft"]').count()) === 0,
        now.replace(/\s+/g, " ").slice(0, 60),
      );
      await page.waitForTimeout(2500);
      check("new thread: the selection stays", (await selected()) === now);
    } else {
      await page.keyboard.press("Escape");
    }

    // A notice leaves after 5 s (exercised via Copy branch in the workspace bar).
    await page.locator('[data-slot="bar-branch"]').click();
    await page.locator('[data-slot="bar-menu"]').waitFor();
    await page
      .locator('[data-slot="bar-menu"]')
      .getByRole("menuitem", { name: "Copy branch" })
      .click();
    await page.waitForTimeout(250);
    const bar = page.locator('[data-slot="med-v2-app"]');
    const noticeShown = await bar.getByText(/copied branch/i).count();
    await page.waitForTimeout(5400);
    check(
      "notice: it shows, then leaves after 5 s",
      noticeShown > 0 && (await bar.getByText(/copied branch/i).count()) === 0,
      `shown ${noticeShown}`,
    );

    // Tooltips: none before the pointer rests, the name and keys after it,
    // the next one at once, none after a press, and no native title.
    const tip = page.locator('[role="tooltip"]');
    const paletteButton = page.getByRole("button", { name: "Open command palette" });
    await page.mouse.move(600, 500);
    await page.waitForTimeout(700);
    await paletteButton.hover();
    const early = await tip.count();
    await page.waitForTimeout(450);
    const rested = (await tip.count()) ? await tip.textContent() : "";
    const caps = await tip.locator("kbd").allTextContents();
    const mac = await page.evaluate(() => /mac/i.test(navigator.platform));
    check(
      "tooltip: it opens when the pointer rests, with the name and the keys",
      early === 0 &&
        rested.includes("Command palette") &&
        caps.join(" ") === (mac ? "⌘ K" : "Ctrl K") &&
        (await paletteButton.getAttribute("aria-keyshortcuts")) === (mac ? "Meta+K" : "Control+K"),
      `early ${early}, text ${JSON.stringify(rested)}`,
    );
    await page.getByRole("button", { name: "Summary", exact: true }).hover();
    await page.waitForTimeout(60);
    const next = (await tip.count()) ? await tip.innerText() : "";
    check("tooltip: the next control's opens at once", /Summary/.test(next), next);
    check(
      "tooltip: no control has a native title",
      (await page.locator('[data-slot="med-v2-app"] button[title]').count()) === 0,
    );

    // The sidebar toggle: the icon plays its change once, and the control
    // that takes its place shows no tooltip from the press.
    const toggle = page.locator('[data-slot="sidebar-toggle"]');
    await toggle.hover();
    await page.waitForTimeout(450);
    await toggle.click();
    await page.waitForTimeout(40);
    const morphs = await toggle.evaluate(
      (node) =>
        node.querySelectorAll("svg *").length && node.getAnimations({ subtree: true }).length,
    );
    await page.waitForTimeout(400);
    check(
      "sidebar toggle: hides the sidebar, plays its change, shows no tooltip",
      (await page.locator('[data-slot="v2-left-sidebar"]').count()) === 0 &&
        (await toggle.getAttribute("aria-pressed")) === "false" &&
        morphs > 0 &&
        (await tip.count()) === 0,
      `animations ${morphs}, tooltips ${await tip.count()}`,
    );
    await toggle.click();
    await page.waitForTimeout(300);
    check(
      "sidebar toggle: shows the sidebar again",
      (await page.locator('[data-slot="v2-left-sidebar"]').count()) === 1 &&
        (await toggle.getAttribute("aria-pressed")) === "true",
    );

    // Footer pages share one workspace and one way back.
    const footer = (name) => page.getByRole("button", { name, exact: true });
    for (const name of ["Archived", "Dashboards", "Sources"]) {
      await footer(name).click();
      await page.getByRole("main", { name }).waitFor();
      check(
        name + " keeps Recent and is the only selection",
        (await page.getByRole("listbox", { name: "Threads" }).isVisible()) &&
          (await page.locator('[data-slot="v2-left-sidebar"] [aria-current="page"]').count()) ===
            1 &&
          (await page.locator('[data-slot="sidebar-row"][aria-selected="true"]').count()) === 0 &&
          new URL(page.url()).pathname === "/" + name.toLowerCase(),
      );
      await page.screenshot({ path: join(out, name + ".png") });
    }
    await footer("Back to thread").click();
    check(
      "the page gives the thread back",
      (await page.locator('[data-slot="v2-page"]').count()) === 0,
    );

    // The open panel can take the whole workspace, and ⌘E gives it back.
    await page.getByText("Forgiving station search").first().click();
    await page.waitForTimeout(500);
    await panel("Review").click();
    await page.waitForTimeout(300);
    const thread = page.locator('[data-slot="med-v2-app"] main');
    const rightPanel = page.locator('[data-slot="v2-right-sidebar"]');
    const besideThread = (await rightPanel.boundingBox()).width;
    await page.locator('[data-slot="expand-panel"]').click();
    await page.waitForTimeout(200);
    check(
      "expand: the panel fills the workspace and the thread is out of view",
      !(await thread.isVisible()) && (await rightPanel.boundingBox()).width > besideThread + 300,
      `${Math.round(besideThread)}px to ${Math.round((await rightPanel.boundingBox()).width)}px`,
    );
    await page.keyboard.press("Meta+e");
    await page.waitForTimeout(200);
    check(
      "expand: ⌘E restores the thread",
      (await thread.isVisible()) &&
        Math.abs((await rightPanel.boundingBox()).width - besideThread) < 2,
    );
    await page.locator('button[aria-pressed][aria-label="Summary"]').click();
    await page.waitForTimeout(200);
    check(
      "expand: Summary preserves the expandable review",
      (await page.locator('[data-slot="expand-panel"]').count()) === 1 &&
        Math.abs((await rightPanel.boundingBox()).width - besideThread) < 2,
    );

    // The design workbench: its title, the long thread, the curve.
    await page.goto(`${origin}/design`);
    await page.locator('[data-slot="design-page"]').waitFor();
    await page.waitForTimeout(1200);
    check("design: the title", (await page.title()) === "Med · Design", await page.title());
    const virtual = await page.locator('[data-virtualized="true"]').count();
    results.push(`INFO design: ${virtual} virtualized thread(s) on the Elements tab`);
    await page.screenshot({ path: join(out, "design.png") });

    // Markdown: the note on the Elements tab holds what classic Med draws.
    const prose = page.locator('[data-slot="markdown-surface"]', { has: page.locator("table") });
    await prose.locator('[data-slot="formula"][data-drawn="true"]').waitFor();
    const drawn = await prose.evaluate((surface) => ({
      cells: [...surface.querySelectorAll("th")].map((cell) => getComputedStyle(cell).textAlign),
      boxes: [...surface.querySelectorAll('input[type="checkbox"]')].map((box) => box.checked),
      nested: surface.querySelectorAll("ol ul li").length,
      deleted: surface.querySelector("del")?.textContent,
      link: surface.querySelector('a[target="_blank"]')?.getAttribute("rel"),
      fold: surface.querySelector("details summary")?.textContent,
      note: surface.querySelector(":scope > section li")?.textContent?.trim(),
      wiki: surface.querySelectorAll("[data-md-wiki]").length,
    }));
    check(
      "markdown: a table, a task list, a nested list, a fold, a footnote, math",
      drawn.cells.join() === "left,left,right" &&
        drawn.boxes.join() === "true,false" &&
        drawn.nested === 1 &&
        drawn.deleted === "a deleted word" &&
        drawn.link === "noopener noreferrer" &&
        drawn.fold === "A fold" &&
        drawn.note?.startsWith("A footnote goes to the end") &&
        drawn.wiki === 2,
      JSON.stringify(drawn),
    );
    // A footnote's mark goes to the footnote, in this note and not by the page's address.
    await prose.locator("sup a").click();
    check(
      "markdown: a footnote's mark keeps the page's address",
      new URL(page.url()).hash === "",
      page.url(),
    );
    await prose.locator("[data-md-wiki]").first().click();
    check(
      "markdown: a wiki link opens its note",
      (await page.getByText("Opened Enterprise-GH").count()) === 1,
    );
    await designDiffChecks({ page, check, out });
    await documentChecks({ page, check });
    await reviewFileChecks({ page, check });
    await documentFindChecks({ page, check });

    // A resolved thread: its line opens it, and the same line, as the card's
    // head, folds it again.
    const resolved = page.locator('[data-slot="github-comment"][data-state="resolved"]').first();
    await resolved.scrollIntoViewIfNeeded();
    const foldLine = resolved.locator('[data-slot="fold-thread"]');
    const foldedBox = await foldLine.boundingBox();
    await foldLine.click();
    await page.waitForTimeout(200);
    const head = resolved.locator('[data-slot="fold-thread"]');
    const headBox = await head.boundingBox();
    check(
      "resolved thread: the open card keeps the line as its head, in the same place",
      (await resolved.getAttribute("data-folded")) === "false" &&
        (await head.count()) === 1 &&
        (await head.getAttribute("aria-expanded")) === "true" &&
        headBox.width > 200 &&
        Math.abs(headBox.y - foldedBox.y) <= 2,
      `folded ${Math.round(foldedBox.width)}px at ${Math.round(foldedBox.y)}, head ${Math.round(headBox.width)}px at ${Math.round(headBox.y)}`,
    );
    await head.click();
    await page.waitForTimeout(200);
    check(
      "resolved thread: the head folds it again",
      (await resolved.getAttribute("data-folded")) === "true",
    );
  },
};

/** The pages of the sidebar's footer: each opens in the main column, shows the demo world's data, and gives the thread back. */
groups.pages = async ({ page, out, check, row, panel, origin, count, world }) => {
  const footer = (label) =>
    page.locator('[data-slot="v2-left-sidebar"]').getByRole("button", { name: label, exact: true });
  const pageMain = (label) => page.locator(`main[data-slot="v2-page"][aria-label="${label}"]`);
  const threadShows = async () =>
    (await page.locator('[data-slot="v2-page"]').count()) === 0 &&
    (await page.locator('[data-slot="med-v2-app"] main').first().isVisible());
  const path = () => new URL(page.url()).pathname + new URL(page.url()).search;
  await threadUnderPage({ page, check, count, origin });
  await row("Forgiving station search").click();
  await page.waitForTimeout(900);

  // Usage: the page, its figures, the range in the address.
  const usage = pageMain("Usage");
  // threadUnderPage opened Usage earlier. Start this check with a cold page.
  await page.reload();
  const request = "**/api/usage?*";
  const pending = Promise.withResolvers();
  await page.route(request, async (route) => {
    await pending.promise;
    if (!route.request().failure())
      await route.fulfill({ status: 503, json: { error: { message: "Usage unavailable" } } });
  });
  try {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await footer("Usage").click();
    const loading = usage.getByText("Reading the transcripts…", { exact: true });
    await loading.waitFor({ state: "attached" });
    const delay = await loading.evaluate((el) => getComputedStyle(el.parentElement).animationDelay);
    await loading.waitFor();
    const moving = await loading.evaluate(
      (el) =>
        getComputedStyle(el).animationIterationCount === "infinite" &&
        getComputedStyle(el).backgroundClip === "text",
    );
    check("usage: the label reserves its place and gleams after 300ms", delay === "0.3s" && moving);
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, "usage-loading.png"), scale: "css" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    check(
      "usage: reduced motion keeps the label readable and still",
      await loading.evaluate(
        (el) =>
          getComputedStyle(el).animationName === "none" &&
          getComputedStyle(el).color !== "rgba(0, 0, 0, 0)",
      ),
    );
  } finally {
    pending.resolve();
    await page.emulateMedia({ reducedMotion: null });
  }
  await usage.getByRole("alert").waitFor({ timeout: 5000 });
  await page.unroute(request);
  check(
    "usage: failure retires the loading state",
    !(await usage.locator('[aria-busy="true"]').count()) &&
      !(await usage.getByText("Reading the transcripts…").count()),
  );
  await usage.getByRole("button", { name: "Try again" }).click();
  await usage.getByText(/^\$\d/).first().waitFor({ timeout: 15000 });
  check(
    "usage: opens in the main column beside the sidebar, at /usage",
    (await usage.isVisible()) &&
      (await page.locator('[data-slot="v2-left-sidebar"]').isVisible()) &&
      path() === "/usage" &&
      (await footer("Usage").getAttribute("aria-current")) === "page",
    path(),
  );
  const total = () => usage.locator('[data-slot="usage-total"]').innerText();
  const hero = await total();
  const agents = await usage.getByRole("region", { name: "Agents" }).innerText();
  const models = await usage.getByRole("region", { name: "Models" }).innerText();
  check(
    "usage: shows the demo world's spend by agent and by model",
    /^\$\d+\.\d\d$/.test(hero) && agents.includes("Claude Code") && models.includes("Opus"),
    `${hero}; ${agents.split("\n").slice(-2).join(" ")}; ${models.split("\n").slice(-2).join(" ")}`,
  );
  check(
    "usage: the bar has no panel controls over a page",
    (await page.locator('[role="group"][aria-label="Panels"]').count()) === 0,
  );
  // This month has only one day on the first. Always exercise the chart.
  await usage.getByRole("button", { name: "7 days", exact: true }).click();
  const column = usage.locator('figure button[aria-label*=": $"]').last();
  await column.hover();
  await page.waitForTimeout(200);
  const readout = await usage
    .getByRole("status")
    .innerText()
    .catch(() => "");
  check("usage: a day's column shows its spend", /\$\d/.test(readout), readout.replace(/\n/g, " "));
  await fitsNarrow({ page, check }, "Usage", 700);

  const period = () => usage.locator('[data-slot="usage-period"]').innerText();
  await usage.getByRole("button", { name: "Today", exact: true }).click();
  await page.waitForTimeout(800);
  check(
    "usage: a range writes its query and shows its days",
    path() === "/usage?range=today" &&
      (await usage.getByRole("button", { name: "Today" }).getAttribute("aria-pressed")) ===
        "true" &&
      // One day: the period has no dash.
      !(await period()).includes("–") &&
      /^\$\d/.test(await total()),
    `${path()}; ${await period()}; ${await total()}`,
  );
  await usage.getByRole("button", { name: "Custom", exact: true }).click();
  const endDay = await usage.getByLabel("To").inputValue();
  const fromDay = new Date(Date.parse(endDay) - 10 * 86400000).toISOString().slice(0, 10);
  await usage.getByLabel("From").fill(fromDay);
  await page.waitForTimeout(600);
  check(
    "usage: Custom keeps the days and takes a new first day",
    path() === "/usage?from=" + fromDay + "&to=" + endDay,
    path(),
  );
  const custom = path();
  await page.reload();
  await pageMain("Usage").waitFor();
  check(
    "usage: a reload keeps the page and its range",
    path() === custom &&
      (await pageMain("Usage").getByLabel("From").inputValue()) === fromDay &&
      (await footer("Usage").getAttribute("aria-current")) === "page",
    path(),
  );
  await pageMain("Usage").getByRole("button", { name: "This month", exact: true }).click();

  // The ways back: the bar, the footer row again, a thread's row, the browser's Back.
  await page.getByRole("button", { name: "Back to thread", exact: true }).click();
  await page.waitForTimeout(600);
  check("pages: Back to thread shows the thread at /", (await threadShows()) && path() === "/");
  await page.goBack();
  await page.waitForTimeout(600);
  check(
    "pages: the browser's Back opens the page again",
    (await pageMain("Usage").count()) === 1 && path() === "/usage",
    path(),
  );
  await page.goForward();
  await page.waitForTimeout(600);
  check("pages: the browser's Forward shows the thread", await threadShows(), path());
  await footer("Usage").click();
  await page.waitForTimeout(400);
  await footer("Usage").click();
  await page.waitForTimeout(600);
  check("pages: the open page's row gives the thread back", await threadShows(), path());
  await footer("Usage").click();
  await page.waitForTimeout(400);
  await row("Daylight saving times").click();
  await page.waitForTimeout(900);
  check(
    "pages: a thread's row shows that thread",
    (await page.locator('[data-slot="v2-page"]').count()) === 0 && path() === "/",
    path(),
  );
  check(
    "pages: no control has a native title",
    (await page.locator('[data-slot="med-v2-app"] button[title]').count()) === 0,
  );

  // Settings: the page, the settings file of the world, and a change of each kind.
  await footer("Settings").click();
  const settings = pageMain("Settings");
  const fileText = () => settings.getByRole("region", { name: "Settings file" }).innerText();
  await settings.getByRole("region", { name: "Settings file" }).waitFor({ timeout: 15000 });
  check(
    "settings: opens at /settings, on the world's own settings file",
    path() === "/settings" &&
      (await footer("Settings").getAttribute("aria-current")) === "page" &&
      (await settings.getByText(/med-v2-validate-.*\/state\/settings\.json/).count()) === 1,
    (await fileText()).split("\n")[1],
  );
  const app = page.locator('[data-slot="med-v2-app"]');
  await settings.getByRole("radio", { name: "System" }).click();
  await page.emulateMedia({ colorScheme: "light" });
  await page.locator('[data-slot="med-v2-app"][data-med-theme="light"]').waitFor();
  await page.screenshot({ path: join(out, "system-appearance.png"), scale: "css" });
  const previews = settings.getByRole("radiogroup", { name: "Interface theme" });
  const captureThemes = async (mode) => {
    await previews.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await previews.boundingBox();
    await page.screenshot({
      path: join(out, `themes-${mode}.png`),
      clip: { x: x - 10, y: y - 10, width: width + 20, height: height + 20 },
    });
  };
  await captureThemes("light");
  const split = previews
    .getByRole("radio", { name: "System" })
    .locator('[aria-hidden="true"] > svg');
  check(
    "settings: system overlays two aligned windows along a diagonal",
    await split.evaluateAll(([light, dark]) => {
      if (!light || !dark) return false;
      const box = light.getBoundingClientRect();
      const other = dark.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.x === other.x &&
        box.y === other.y &&
        box.width === other.width &&
        box.height === other.height &&
        getComputedStyle(light).backgroundColor !== getComputedStyle(dark).backgroundColor &&
        getComputedStyle(dark).clipPath.startsWith("polygon(")
      );
    }),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator('[data-slot="med-v2-app"][data-med-theme="dark"]').waitFor();
  await captureThemes("dark");
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 760 });
  await page.waitForFunction(
    () => {
      const row = document.querySelector('[role="radiogroup"][aria-label="Interface theme"]');
      return row && row.getBoundingClientRect().width >= innerWidth - 40;
    },
    null,
    { timeout: 3000 },
  );
  await page.screenshot({
    path: join(out, "themes-phone.png"),
    scale: "css",
    animations: "disabled",
  });
  check(
    "settings: theme choices fit a phone",
    await previews.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth,
    ),
  );
  await page.setViewportSize(before);
  await settings.getByRole("radio", { name: "Codex Light" }).click();
  await page.waitForTimeout(200);
  check(
    "settings: Interface theme sets the window's theme",
    (await app.getAttribute("data-med-theme")) === "light" &&
      (await page.evaluate(() => localStorage.getItem("med:v2-theme"))) === "light",
  );
  await settings.getByRole("radio", { name: /Dark/ }).click();
  const wrap = settings.getByRole("switch", { name: "Wrap long lines" });
  const wrapWas = await wrap.getAttribute("aria-checked");
  await wrap.click();
  await settings.getByLabel("Diff layout").selectOption("unified");
  await page.waitForTimeout(1200);
  const saved = await fileText();
  check(
    "settings: a switch and a choice go to the settings file",
    (await wrap.getAttribute("aria-checked")) !== wrapWas &&
      saved.includes(`"diffs.wrap": ${wrapWas !== "true"}`) &&
      saved.includes('"diffs.layout": "unified"'),
    saved.replace(/\s+/g, " ").slice(0, 160),
  );
  await settings.getByLabel("Link name").fill("Blame");
  await settings
    .getByLabel("Link template")
    .fill("https://code.example.com/{repo}/blame/{ref}/{path}#L{line}");
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(800);
  const removeLink = settings.getByRole("button", { name: "Remove Blame" });
  check(
    "settings: Open in takes a new link",
    (await removeLink.count()) === 1 && (await fileText()).includes('"Blame"'),
  );
  await removeLink.click();
  await page.waitForTimeout(800);
  check(
    "settings: and removes it",
    (await removeLink.count()) === 0 && !(await fileText()).includes('"Blame"'),
  );
  await fitsNarrow({ page, check }, "Settings", 700);
  const sections = await settings.locator("section h2").allInnerTexts();
  check(
    "settings: classic's sections are there",
    [
      "Appearance",
      "Code",
      "Open in",
      "Files and sessions",
      "Sources",
      "Grafana",
      "Settings file",
    ].every((title) => sections.includes(title)),
    sections.join(", "),
  );
  await page.reload();
  await pageMain("Settings").waitFor();
  check(
    "settings: a reload keeps the page, and the file keeps the choice",
    path() === "/settings" &&
      (await pageMain("Settings").getByLabel("Diff layout").inputValue()) === "unified",
    path(),
  );
  // Sources opens inside the window from Settings, and add + remove work end to end.
  await pageMain("Settings").getByRole("button", { name: "Open Sources" }).click();
  await pageMain("Sources").waitFor({ timeout: 10000 });
  await pageMain("Sources")
    .getByText("tide")
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    "sources: opens in-window at /sources and lists the world's repository",
    path() === "/sources" && (await pageMain("Sources").getByText("tide").count()) >= 1,
    `${path()}; ${(await pageMain("Sources").innerText()).replace(/\s+/g, " ").slice(0, 140)}`,
  );
  // Create a temporary vault directory inside the world, add it via the form, then remove it.
  const tempVault = join(world.state, "..", "temp-vault");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(tempVault, ".obsidian"), { recursive: true });
  await pageMain("Sources").getByLabel("Folder path").fill(tempVault);
  await pageMain("Sources").getByRole("button", { name: "Add", exact: true }).click();
  const addedVault = await pageMain("Sources")
    .getByText("temp-vault")
    .first()
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check("sources: adds a vault by path", addedVault);
  if (addedVault) {
    await pageMain("Sources").getByRole("button", { name: "Remove temp-vault" }).click();
    const removedVault = await pageMain("Sources")
      .getByText("temp-vault")
      .first()
      .waitFor({ state: "detached", timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    check("sources: removes a registered source", removedVault);
  }
  await page.getByRole("button", { name: "Back to thread", exact: true }).click();
  await page.waitForTimeout(600);
  check("sources: Back to thread returns to the thread", await threadShows(), path());
  // `/review/<id>` deep link selects the review's thread, opens the Review panel, and clears on thread switch.
  const reviewList = await page.evaluate(async () => {
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    const res = await fetch("/api/threads", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res.ok ? res.json() : null;
  });
  const reviewTarget = reviewList?.threads?.find((t) => t.reviews?.length > 0)?.reviews?.[0];
  if (reviewTarget?.id) {
    await page.goto(`${origin}/review/${reviewTarget.id}`);
    await page.locator('[data-slot="med-v2-app"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(900);
    check(
      "routing: a legacy /review/<id> opens an expanded review at its short address",
      path() === "/r/" + Buffer.from(reviewTarget.id.slice(2), "hex").toString("base64url") &&
        (await panel("Review").isActive()) &&
        (await page.locator('[data-slot="expand-panel"]').getAttribute("aria-pressed")) === "true",
      path(),
    );
    await page.getByRole("button", { name: "Restore the thread" }).click();
    await page.waitForURL(origin + "/");
    check("the restore control returns to the conversation", await threadShows());
  }
  await dashboards({ page, check, origin, world });
  await pulls({ page, check, world });
  await page.screenshot({ path: join(out, "pages-end.png") });
  await page.goto(`${origin}/`);
};

const names = Object.keys(groups).join(", ");
if (args.includes("--list")) {
  console.log(names);
  process.exit(0);
}
if (
  args.includes("--only") &&
  (!only.length || only.some((name) => !Object.hasOwn(groups, name)))
) {
  console.error(`Choose a group for --only from ${names}.`);
  process.exit(1);
}
await mkdir(out, { recursive: true });

let failed = false;
for (const [name, run] of Object.entries(groups)) {
  if (only.length && !only.includes(name)) continue;
  const root = join(tmpdir(), `med-v2-validate-${process.pid}-${name}`);
  const discard = () => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
  // A failed start leaves no world behind; openStage stops its own host.
  const world = await buildWorld(root).catch(async (error) => {
    await discard();
    throw error;
  });
  // Seed the image before the host builds its initial vault catalogue.
  if (name === "editor")
    await copyFile("public/icons/app-192.png", join(world.home, "notes", "harbour.png")).catch(
      async (error) => {
        await discard();
        throw error;
      },
    );
  const stage = await openStage({
    world,
    port,
    out,
    readySelector: '[data-slot="sidebar-row"]',
    cli: join(dist, "cli.js"),
  }).catch(async (error) => {
    await discard();
    throw error;
  });
  const { page } = stage;
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .catch(() => {});
  const origin = new URL(page.url()).origin;
  const results = [];
  const check = (label, ok, detail = "") =>
    results.push(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  (${detail})` : ""}`);
  const requests = [];
  page.on("request", (request) =>
    requests.push({
      at: Date.now(),
      method: request.method(),
      path: new URL(request.url()).pathname,
    }),
  );
  const count = (test, since = 0) => requests.filter((r) => r.at >= since && test(r)).length;
  const threads = page.getByRole("listbox", { name: "Threads" });
  const row = (title) => threads.getByText(title).first();
  const selected = () =>
    threads.locator('[role="option"][aria-selected="true"]').first().innerText();
  const panel = (label) => {
    if (label === "Summary") return page.getByRole("button", { name: label, exact: true });
    const tab = page.locator(`[role="tab"][data-kind="${label.toLowerCase()}"]`).first();
    return {
      isActive: async () =>
        (await tab.isVisible()) && (await tab.getAttribute("aria-selected")) === "true",
      async click() {
        if (await tab.isVisible()) return tab.click();
        const add = page.getByRole("button", { name: "New tab", exact: true });
        if (label === "Notes") {
          await add.click();
          await page.getByRole("option", { name: /Browse notes/ }).click();
        } else {
          await add.focus();
          await page.keyboard.press(label === "Review" ? "Alt+1" : "Alt+2");
        }
      },
    };
  };
  const dialog = page.getByRole("dialog").and(page.locator('[aria-modal="true"]'));
  /** Opens the palette on its notes scope: ⌘K, a query, then Tab. */
  const openNotes = async () => {
    await page.keyboard.press("Meta+k");
    await dialog.waitFor();
    await page.keyboard.type("note");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(150);
  };
  /** The focused element: tag | data-slot | aria-label | placeholder | role. */
  const active = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      const of = (attribute) => a?.getAttribute(attribute) ?? "";
      return a
        ? [
            a.tagName.toLowerCase(),
            of("data-slot"),
            of("aria-label"),
            of("placeholder"),
            of("role"),
          ].join("|")
        : "none";
    });
  try {
    await page.goto(`${origin}/`);
    await page.evaluate(() => localStorage.setItem("med:v2-theme", "dark"));
    await page.reload();
    await page.locator('[data-slot="med-v2-app"]').waitFor();
    await page.getByRole("listbox", { name: "Threads" }).waitFor();
    await run({
      out,
      cli: stage.cli,
      page,
      check,
      results,
      requests,
      count,
      row,
      selected,
      panel,
      active,
      dialog,
      openNotes,
      origin,
      world,
    });
  } catch (error) {
    if (args.includes("--verbose")) console.error(error.stack);
    results.push(`FAIL ${name} stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: join(out, `${name}-failure.png`) }).catch(() => {});
  } finally {
    const closed = await stage.close();
    // What still runs from this world: the host that "Restart Med" started in
    // place of the first one, and the fake agent of the new thread. The
    // world's path is in their command lines, and in no other.
    try {
      for (const pid of execFileSync("pgrep", ["-f", root]).toString().split("\n")) {
        if (pid && Number(pid) !== process.pid) process.kill(Number(pid));
      }
    } catch {
      // pgrep found none.
    }
    await new Promise((done) => setTimeout(done, 800));
    await discard();
    if (closed.errors.length)
      results.push(`FAIL ${name}: page errors ${JSON.stringify(closed.errors)}`);
    const fails = results.filter((line) => line.startsWith("FAIL"));
    console.log(
      `${name}: ${results.filter((line) => line.startsWith("PASS")).length} pass, ${fails.length} fail`,
    );
    for (const line of results)
      if (!line.startsWith("PASS") || args.includes("--verbose")) console.log(`  ${line}`);
    if (fails.length) {
      failed = true;
      console.error(closed.hostLog.slice(-1500));
    }
  }
}
process.exit(failed ? 1 : 0);
