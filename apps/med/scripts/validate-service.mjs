import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:net";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { openClassic } from "./validate-workspace.mjs";
import { removeGitEnvironment } from "./git-environment.mjs";
import { installFakeGh } from "./fake-gh.mjs";

removeGitEnvironment();
// Med must never reach GitHub here: gh is a stand-in (scripts/fake-gh.mjs).
const fakeGh = installFakeGh();
const exec = promisify(execFile),
  dir = await mkdtemp(join(tmpdir(), "med-service-check-"));
const state = join(dir, "state"),
  vault = join(dir, "vault"),
  repo = join(dir, "repo");
const socket = createServer();
await new Promise((r) => socket.listen(0, "127.0.0.1", r));
const port = socket.address().port;
await new Promise((r) => socket.close(r));
const app = resolve(import.meta.dirname, "..");
const binary = process.env.MED_EXECUTABLE,
  cli = join(app, "dist/cli.js");
const run = async (...args) =>
  (
    await exec(
      binary ? resolve(binary) : process.execPath,
      [...(binary ? [] : [cli]), ...args, "--state-dir", state, "--port", String(port)],
      { cwd: dir, timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
    )
  ).stdout.trim();
const until = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Condition timed out");
};
let browser;
try {
  await mkdir(join(vault, ".obsidian"), { recursive: true });
  await mkdir(join(vault, "Assets"));
  await mkdir(join(vault, "Notes"));
  await writeFile(join(vault, "Notes", "Nested.md"), "# Nested note\n\nA note inside a folder.\n");
  await writeFile(join(vault, "Notes", "Other.md"), "# Other note\n");
  await writeFile(
    join(vault, "Home.md"),
    "# Home\n\nA small vault for the service check.\n\n[[Target|Open target]]\n\n[Relative note](Notes/Nested.md)\n\n![[pixel.png|120]]\n\n`[[Not a link]]`\n",
  );
  await writeFile(join(vault, "Target.md"), "# Target\n\nThis is the linked note.\n");
  await writeFile(
    join(vault, "Assets", "pixel.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq1sAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  await mkdir(repo);
  await exec("git", ["init", "-b", "main", repo]);
  const commitAll = (message) =>
    exec("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-m",
      message,
    ]);
  // A commit before the one that the check opens, so it has a parent to compare with.
  await commitAll("base");
  await writeFile(join(repo, "a.txt"), "a\n");
  await exec("git", ["-C", repo, "add", "."]);
  await commitAll("initial");
  const [addedText, url] = await Promise.all([
    run("add", vault, "--wait"),
    run("web", "--no-open"),
  ]);
  const added = JSON.parse(addedText).source;
  assert.match(url, /\/sources#token=/);
  const initial = JSON.parse(await run("status", "--json"));
  assert.equal(initial.sources.length, 1);
  await run("add", repo);
  assert.equal(JSON.parse(await run("status", "--json")).pid, initial.pid);
  const conn = JSON.parse(await readFile(join(state, "connections", `${port}.json`), "utf8"));
  const api = async (action, body = {}) => {
    const r = await fetch(`${conn.origin}/api/service/${action}`, {
      method: "POST",
      headers: { authorization: `Bearer ${conn.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data));
    return data;
  };
  const repositoryRequest = async (method, suffix = "", body) => {
    const response = await fetch(`${conn.origin}/api/repositories${suffix}`, {
      method,
      headers: { authorization: `Bearer ${conn.token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const registered = (await repositoryRequest("GET")).repositories[0];
  await repositoryRequest("DELETE", `?id=${registered.id}`);
  assert.equal((await api("status")).sources.length, 1);
  await repositoryRequest("POST", "", { path: repo });
  assert.equal((await api("status")).sources.length, 2);
  assert.equal((await api("backlinks", { id: added.id, path: "Target.md" })).backlinks.length, 1);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  // Exercise the normal Git viewer through the managed host, not just saved reviews.
  const reviewResponse = () =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/review" &&
        response.request().method() === "POST",
    );
  const openingReview = reviewResponse();
  await openClassic(page);
  assert.equal((await openingReview).status(), 200, "managed host must open working changes");
  await page.locator('[data-review-status="ready"]').waitFor();
  // A commit opens as a revision range, from the command palette.
  const command = async (name) => {
    await page.keyboard.press("Meta+k");
    await page.getByRole("dialog").getByRole("combobox", { name: "Search commands" }).fill(name);
    await page.keyboard.press("Enter");
  };
  await command("Compare branches or revisions");
  await page.getByRole("textbox", { name: "Base revision", exact: true }).fill("HEAD~1");
  await page.getByRole("textbox", { name: "Head revision", exact: true }).fill("HEAD");
  const commitReview = reviewResponse();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const commitResponse = await commitReview;
  assert.equal(commitResponse.status(), 200, "managed host must open commit diffs");
  const commit = await commitResponse.json();
  assert.equal(commit.files[0].path, "a.txt");
  assert.match(commit.patch, /\+a/);
  await page.locator('[data-review-status="ready"]').waitFor();
  const workingReview = reviewResponse();
  await command("Review working changes");
  assert.equal((await workingReview).status(), 200);
  await page.locator('[data-review-status="ready"]').waitFor();
  const changedReview = page.waitForResponse(
    async (response) =>
      new URL(response.url()).pathname === "/api/review" &&
      response.status() === 200 &&
      (await response.json()).patch.includes("+watched change"),
  );
  await writeFile(join(repo, "a.txt"), "a\nwatched change\n");
  await changedReview;
  await page.locator('[data-review-status="ready"]').waitFor();
  await page.goto(`${conn.origin}/sources`);
  await openClassic(page, "/sources");
  await page.locator(`a[href="/vault/${added.id}"]`).click();
  const tree = page.getByRole("complementary", { name: "Vault files", exact: true });
  const sidebarBox = await page
    .getByRole("complementary", { name: "Workspace files", exact: true })
    .boundingBox();
  const mainBox = await page.locator(".med-vault-main").boundingBox();
  // Workspaces and files keep the review sidebar's place on the left.
  assert.ok(sidebarBox.x + sidebarBox.width <= mainBox.x + 1, "Vault files stay on the left");
  const resizer = page.getByRole("separator", { name: "Resize vault files", exact: true });
  await resizer.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(Number(await resizer.getAttribute("aria-valuenow")), sidebarBox.width + 16);
  await page.keyboard.press("ArrowLeft");
  assert.equal(Number(await resizer.getAttribute("aria-valuenow")), sidebarBox.width);
  await tree.getByRole("treeitem", { name: "Nested.md", exact: true }).click();
  await page.getByRole("tab", { name: "Nested.md", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("view"), "classic");
  await page.reload();
  await page.getByRole("tab", { name: "Nested.md", exact: true }).waitFor();
  await tree.getByRole("treeitem", { name: "Other.md", exact: true }).click();
  await page.getByRole("tab", { name: "Other.md", exact: true }).waitFor();
  // Every open keeps its tab, and a second open shows the same tab.
  assert.equal(await page.getByRole("tab", { name: "Nested.md", exact: true }).count(), 1);
  await tree.getByRole("treeitem", { name: "Other.md", exact: true }).click();
  await tree.getByRole("treeitem", { name: "Home.md", exact: true }).click();
  await page.getByRole("tab", { name: "Home.md", exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Other.md", exact: true }).count(), 1);
  await page.getByRole("button", { name: "Close Notes/Other.md", exact: true }).click();
  assert.equal(await page.getByRole("tab", { name: "Other.md", exact: true }).count(), 0);
  // A note opens rendered; ⌘⇧V shows its source in its place, and back.
  await page.locator(".med-markdown").waitFor();
  await page.locator(".med-markdown img").waitFor();
  await until(() =>
    page.locator(".med-markdown img").evaluate((img) => img.complete && img.naturalWidth === 1),
  );
  await tree.getByRole("button", { name: "Files options", exact: true }).focus();
  await page.keyboard.press("Meta+Shift+v");
  assert.equal(await page.locator(".med-markdown").count(), 0);
  await page.keyboard.press("Meta+Shift+v");
  await page.getByRole("link", { name: "Relative note", exact: true }).click();
  await page.getByRole("tab", { name: "Nested.md", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Home.md", exact: true }).click();
  await page.getByRole("link", { name: "Open target", exact: true }).click();
  await page
    .getByRole("region", { name: "Backlinks" })
    .getByRole("button", { name: /Home.md/ })
    .waitFor();
  await page
    .getByRole("region", { name: "Backlinks" })
    .getByRole("button", { name: /Home.md/ })
    .click();
  await page.locator(".med-markdown h1").filter({ hasText: "Home" }).waitFor();
  await page.keyboard.press("Meta+k");
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Search commands" })
    .fill("Find file");
  await page
    .getByRole("option", { name: /^Find file/ })
    .first()
    .click();
  await page.getByRole("combobox", { name: "Find file", exact: true }).fill("Nested");
  await page
    .getByLabel("File preview", { exact: true })
    .getByText("Nested note", { exact: false })
    .waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Nested.md", exact: true }).waitFor();
  await page.locator(".med-markdown").waitFor();
  await page.keyboard.press("Meta+Shift+v");
  await page.locator(".cm-content").focus();
  await page.keyboard.type("gg0iDraft from Med\n");
  await page.keyboard.press("Escape");
  // The unsaved dot is beside the tab's name, in the same tab strip.
  await page
    .getByRole("tablist", { name: "Open files" })
    .getByLabel("Unsaved changes", { exact: true })
    .first()
    .waitFor();
  await page.getByRole("button", { name: "Close Notes/Nested.md", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Save or discard" }).waitFor();
  await tree.getByRole("treeitem", { name: "Target.md", exact: true }).click();
  await page.getByRole("tab", { name: /Nested.md/ }).click();
  assert.match(await page.locator(".cm-content").innerText(), /Draft from Med/);
  // The header has no Save: Vim's :w saves, as ⌘S does.
  await page.locator(".cm-content").focus();
  await page.keyboard.type(":w");
  await page.keyboard.press("Enter");
  await until(async () =>
    (await readFile(join(vault, "Notes", "Nested.md"), "utf8")).startsWith("Draft from Med\n"),
  );
  await page.getByRole("img", { name: "Saved", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close Notes/Nested.md", exact: true }).click();
  // Files toggles beside the tabs, as in a repository; ⌘B is the window's sidebar.
  const files = page.getByRole("button", { name: "Toggle files sidebar", exact: true });
  await files.click();
  assert.equal(await tree.isVisible(), false);
  await files.click();
  await tree.waitFor();
  await page.keyboard.press("Meta+o");
  await page.getByRole("combobox", { name: "Find file", exact: true }).fill("Target");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Target.md", exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Changes", exact: true }).count(), 0);
  const revision = (await api("status")).sources.find((s) => s.id === added.id).index.revision;
  await writeFile(join(vault, "Home.md"), "# Home\n\nNo outgoing links now.\n");
  await until(async () => {
    const s = (await api("status")).sources.find((s) => s.id === added.id);
    return s.index.state === "ready" && s.index.revision > revision;
  });
  assert.equal((await api("backlinks", { id: added.id, path: "Target.md" })).backlinks.length, 0);
  await page.getByRole("tab", { name: "Target.md", exact: true }).click();
  await page.locator(".med-markdown h1").filter({ hasText: "Target" }).waitFor();
  await until(() =>
    page
      .getByRole("region", { name: "Backlinks" })
      .getByRole("button")
      .count()
      .then((n) => n === 0),
  );
  const output = join(app, ".benchmarks/service");
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, binary ? "standalone-vault.png" : "vault.png") });
  await run("remove", added.id);
  assert.equal((await api("status")).sources.length, 1);
  await stat(join(vault, "Home.md"));
  await browser.close();
  browser = undefined;
  await run("stop");
  assert.equal(JSON.parse(await run("status", "--json")).running, false);
  await run("web", "--no-open");
  assert.equal(JSON.parse(await run("status", "--json")).sources.length, 1);
  await run("stop");
  assert.deepEqual(errors, []);
  // No gh call went past the stand-in.
  fakeGh.check();
  console.log(
    JSON.stringify({
      passed: true,
      standalone: Boolean(binary),
      checks: [
        "concurrent-start",
        "single-owner",
        "registration",
        "commit-diff",
        "working-diff-watch",
        "wiki-links",
        "images",
        "backlinks",
        "watch-update",
        "commands",
        "file-tree",
        "permanent-tabs",
        "file-picker-preview",
        "sidebar-toggle",
        "dirty-tab-preservation-and-save",
        "remove-preserves-files",
        "stop",
        "restart",
      ],
      screenshot: join(output, binary ? "standalone-vault.png" : "vault.png"),
    }),
  );
} catch (error) {
  console.error(await readFile(join(state, "service.log"), "utf8").catch(() => ""));
  if (browser) {
    const page = browser.contexts()[0]?.pages()[0];
    if (page) {
      console.error((await page.locator("body").innerText()).slice(0, 4000));
      await page.screenshot({ path: "/private/tmp/med-service-failure.png" });
    }
  }
  throw error;
} finally {
  await browser?.close();
  await run("stop").catch(() => {});
  await rm(dir, { recursive: true, force: true });
}
