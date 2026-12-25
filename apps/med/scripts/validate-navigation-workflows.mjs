import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, realpath, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { openClassic } from "./validate-workspace.mjs";
import { removeGitEnvironment } from "./git-environment.mjs";
import { installFakeGh } from "./fake-gh.mjs";

removeGitEnvironment();
// Med must never reach GitHub here: gh is a stand-in (scripts/fake-gh.mjs).
const fakeGh = installFakeGh();

// Exercise the built CLI, host and browser together against isolated Git repositories.
// MED_EXECUTABLE runs a standalone executable instead of dist/cli.js.
const executable = process.env.MED_EXECUTABLE;
const directory = await realpath(await mkdtemp(join(tmpdir(), "med-multi-repo-")));
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Med validation",
      GIT_AUTHOR_EMAIL: "validation@example.invalid",
      GIT_COMMITTER_NAME: "Med validation",
      GIT_COMMITTER_EMAIL: "validation@example.invalid",
    },
  }).trim();
let host;
let browser;
try {
  const longPath =
    "src/main/java/com/example/services/platform/integration/network/internal/ConcurrentHashMapSynchronizationController.java";
  const repositories = [];
  for (const name of ["frontend", "backend service", "unregistered"]) {
    const path = join(directory, name);
    await mkdir(path);
    git(path, "init", "-b", "main");
    git(path, "config", "commit.gpgsign", "false");
    await writeFile(join(path, "same.ts"), `export const project = "${name}";\n`);
    await mkdir(join(path, "src", "test", "java"), { recursive: true });
    await mkdir(join(path, "docs"));
    await mkdir(join(path, longPath, ".."), { recursive: true });
    await writeFile(join(path, longPath), "class Controller {}\n");
    for (const [file, contents] of Object.entries({
      "src/test/java/Payment Test.java": "class PaymentTest {}\n",
      "src/Contest.java": "class Contest {}\n",
      "src/testimony.ts": "export const testimony = true;\n",
      "src/main.spec.ts": "export const spec = true;\n",
      "docs/Notes here.md": "# Notes\n",
      "long.ts": Array.from(
        { length: 180 },
        (_, i) => `export const line${i + 1} = ${i + 1};`,
      ).join("\n"),
    }))
      await writeFile(join(path, file), contents);
    git(path, "add", ".");
    git(path, "commit", "-m", `${name} initial commit`);
    git(path, "branch", "release");
    await writeFile(join(path, "same.ts"), `export const project = "${name} working";\n`);
    await writeFile(join(path, longPath), "class Controller { int version = 2; }\n");
    repositories.push(path);
  }
  host = spawn(
    executable ? resolve(executable) : process.execPath,
    [
      ...(executable ? [] : ["dist/cli.js"]),
      ...repositories.slice(0, 2),
      "--no-open",
      "--port",
      "0",
      "--state-dir",
      join(directory, "state"),
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        MED_SEARCH_CACHE: join(directory, "search-cache"),
        MED_ZOEKT_BIN:
          process.env.MED_VALIDATION_ZOEKT_BIN ?? join(directory, "no-search-binaries"),
      },
    },
  );
  let errors = "";
  host.stderr.on("data", (chunk) => {
    errors += chunk;
  });
  const url = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Host startup timed out: ${errors}`)), 30000);
    host.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+[^\s]*/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    host.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Host exited ${code}: ${errors}`));
    });
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // Quiet chrome, the default, names the checkout in the band above the
  // workspace.
  const checkout = page
    .getByRole("banner", { name: "Workspace", exact: true })
    .getByRole("button", { name: "frontend. Copy the path", exact: true });
  await page.goto(url);
  await openClassic(page);
  await page.locator('[data-review-status="ready"]:visible').waitFor();
  await checkout.waitFor();

  const original = await Promise.all(
    repositories.map((repo) => readFile(join(repo, "same.ts"), "utf8")),
  );
  const originalDiffs = repositories.map((repo) => git(repo, "diff", "--binary"));
  const listed = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/browse/list")) listed.push(request.postDataJSON().source.repo);
  });
  const picker = page.getByRole("dialog", { name: "Find file" });
  const input = page.getByRole("combobox", { name: "Find file" });
  const openPicker = async () => {
    await page.keyboard.press("Meta+o");
    await input.waitFor();
  };
  await openPicker();
  await input.fill("bksrv type:tests ext:java");
  await picker.getByRole("option", { name: /Repository backend service/ }).waitFor();
  await page.keyboard.press("Tab");
  await picker.getByRole("button", { name: "Back to current repository" }).waitFor();
  assert.equal(await input.inputValue(), "type:tests ext:java");
  assert.match(
    await picker.getByRole("button", { name: "Back to current repository" }).innerText(),
    /backend service/,
  );
  await picker.getByRole("option", { name: /Payment Test.java/ }).waitFor();
  assert.equal(await picker.getByRole("option").count(), 1);
  assert.equal(await picker.locator('[title="Test file"]').count(), 1);
  await picker.screenshot({ path: "/private/tmp/med-scoped-picker.png" });
  await input.fill("type:tests ext:java Payment Test.java");
  await page.keyboard.press("Enter");
  await page
    .getByRole("textbox", { name: "Edit src/test/java/Payment Test.java", exact: true })
    .waitFor();
  // A file of another repository opens in this workspace's tabs; the band
  // still names this workspace's checkout.
  await checkout.waitFor();
  assert.ok(listed.some((repo) => repo === repositories[1]));
  assert.ok(listed.every((repo) => repositories.slice(0, 2).includes(repo)));

  // Reopen from the editor, then back out of a repo scope without losing focus.
  await openPicker();
  await input.fill("backend service");
  await page.keyboard.press("Tab");
  await input.fill("");
  await page.keyboard.press("Backspace");
  await picker.getByRole("button", { name: "Choose repository" }).waitFor();
  assert.equal(await input.evaluate((element) => document.activeElement === element), true);
  await input.fill("unregistered");
  assert.equal(await picker.getByRole("option", { name: /Repository/ }).count(), 0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("textbox", { name: "Edit src/test/java/Payment Test.java", exact: true })
    .waitFor();

  assert.equal(
    await page
      .getByRole("textbox", { name: "Edit src/test/java/Payment Test.java", exact: true })
      .evaluate((element) => document.activeElement === element),
    true,
  );

  // Categories are ORed; extensions are ANDed. Ordinary names are not tests.
  await openPicker();
  await input.fill("type:code type:docs ext:java,md");
  await picker.getByRole("option", { name: /Contest.java/ }).waitFor();
  assert.equal(await picker.getByRole("option").count(), 3);
  await picker.getByRole("button", { name: "Docs", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[role="dialog"] [role="option"]').length === 2,
  );
  await picker.getByRole("option", { name: /Contest.java/ }).waitFor();
  await picker.getByRole("button", { name: "Remove .java filter", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[role="dialog"] [role="option"]').length === 0,
  );
  await picker.getByRole("button", { name: "Clear filters", exact: true }).click();
  await input.fill("testimony.ts");
  await picker.getByRole("option", { name: /testimony.ts/ }).waitFor();
  assert.equal(await picker.locator('[title="Test file"]').count(), 0);
  await input.fill("type:docs Notes here.md");
  await page.keyboard.press("Enter");
  // A Markdown file opens rendered.
  await page.getByRole("tab", { name: "Notes here.md", exact: true, selected: true }).waitFor();
  await page.locator(".med-md-prose h1").filter({ hasText: "Notes" }).waitFor();

  // Same filename in separate repos remains separate tabs and retains its bytes.
  await openPicker();
  await input.fill("same.ts");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Edit same.ts", exact: true }).waitFor();
  await openPicker();
  await input.fill("backend service");
  await page.keyboard.press("Tab");
  await input.fill("same.ts");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.textContent?.includes("backend service working"),
  );
  assert.equal(await page.getByRole("tab", { name: /same.ts$/ }).count(), 2);
  await page.getByRole("tab", { name: /frontend.*same.ts$/ }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.textContent?.includes("frontend working"),
  );

  // Cursor stays on the same glyph while scroll coordinates change.
  await openPicker();
  await input.fill("long.ts");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Edit long.ts", exact: true }).waitFor();
  await page.keyboard.type("40G");
  await page.waitForTimeout(150);
  const motion = await page.evaluate(async () => {
    const scroller = document.querySelector(".cm-scroller");
    const values = [];
    for (let i = 0; i < 8; i++) {
      scroller.scrollTop += 7;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const row = [...document.querySelectorAll(".cm-line")].find(
        (line) => line.textContent === "export const line40 = 40;",
      );
      const caret = document.querySelector(".cm-fat-cursor");
      if (row && caret)
        values.push(caret.getBoundingClientRect().top - row.getBoundingClientRect().top);
    }
    return values;
  });
  assert.equal(motion.length, 8);
  assert.ok(Math.max(...motion) - Math.min(...motion) < 1.5, JSON.stringify(motion));

  // Slash belongs to the diff, and to text inputs while a palette is open.
  await page.getByRole("radio", { name: "Changes", exact: true }).click();
  await page.keyboard.press("/");
  const find = page.getByRole("textbox", { name: "Find in changes" });
  await find.waitFor();
  await find.fill("working");
  await page.keyboard.press("Escape");
  await openPicker();
  await input.fill("/");
  assert.equal(await input.inputValue(), "/");
  assert.equal(await find.count(), 0);
  await page.keyboard.press("Escape");

  // In a narrow window without the sidebar, the long path does not fit in its
  // file's header, but its basename does.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.getByRole("button", { name: "Hide sidebar", exact: true }).click();
  await page.getByRole("complementary", { name: "Sidebar", exact: true }).waitFor({
    state: "hidden",
  });
  const longLink = page.getByRole("link", { name: longPath, exact: true });
  await longLink.scrollIntoViewIfNeeded();
  await page
    .waitForFunction(
      (link) => {
        const directory = link.firstElementChild;
        const name = link.lastElementChild;
        return (
          directory.scrollWidth > directory.clientWidth + 1 &&
          name.scrollWidth <= name.clientWidth + 1 &&
          name.getBoundingClientRect().right <= link.getBoundingClientRect().right + 1
        );
      },
      await longLink.elementHandle(),
      { timeout: 5000 },
    )
    .catch((error) => {
      throw new Error("Keep the full basename visible before directory components", {
        cause: error,
      });
    });
  await longLink.screenshot({ path: "/private/tmp/med-long-filename.png" });

  // ⌘⇧O finds a declaration in the checkout's working files with no index
  // (this host has no Zoekt binaries), and Enter opens it at its line.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+Shift+O");
  const symbolPicker = page.getByRole("dialog", { name: /Find symbol/ });
  await page.getByRole("combobox", { name: "Find symbol in project" }).fill("line42");
  await symbolPicker.getByRole("option", { name: /^line42 \w+ long\.ts Line 42$/ }).waitFor();
  assert.match(await symbolPicker.innerText(), /Working files · with uncommitted changes/);
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Edit long.ts", exact: true }).waitFor();

  assert.deepEqual(
    await Promise.all(repositories.map((repo) => readFile(join(repo, "same.ts"), "utf8"))),
    original,
  );
  assert.deepEqual(
    repositories.map((repo) => git(repo, "diff", "--binary")),
    originalDiffs,
  );
  assert.deepEqual(pageErrors, []);
  await page.screenshot({ path: "/private/tmp/med-navigation-workflows.png" });
  // No gh call went past the stand-in.
  fakeGh.check();
  console.log(
    JSON.stringify({
      checks:
        "fuzzy repo Tab, spaces, filters, test icons, back/Escape/focus, cross-repo tabs, unchanged files, cursor scroll geometry, diff slash contexts, project symbols without an index",
      cursorOffsets: motion,
      pageErrors,
    }),
  );
} finally {
  await browser?.close();
  if (host && host.exitCode === null) {
    const exited = once(host, "exit");
    host.kill("SIGTERM");
    await exited;
  }
  await rm(directory, { recursive: true, force: true });
}
