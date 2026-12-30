// Run against the packaged folder with bun run heavy node. The launcher must
// own 4292 so we can stop it for a genuine offline cold start.
import { strict as assert } from "node:assert";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { addNote, button, editor, key } from "../e2e/steps.ts";

if (process.argv.length !== 3) throw Error("Choose a packaged Damai folder.");
const pkg = resolve(process.argv[2]);
const launch = join(pkg, "Open Damai.command");
const cli = join(pkg, "damai");
const url = "http://localhost:4292/";
const scratch = mkdtempSync(join(tmpdir(), "damai-delivery-"));
const opts = {
  cwd: scratch,
  env: { ...process.env, SSR: "", DAMAI_HOME: join(scratch, "Synthetic hub"), DAMAI_NO_OPEN: "1" },
};
const errors: string[] = [];
const run = (...args: string[]) =>
  JSON.parse(execFileSync(cli, args, { ...opts, encoding: "utf8", timeout: 5000 }));

async function serving(command: string, args: string[], test: (info: string) => Promise<void>) {
  const server = spawn(command, args, { ...opts, stdio: ["ignore", "pipe", "inherit"] });
  let info = "";
  server.stdout.on("data", (data) => (info += data));
  try {
    await expect.poll(() => info).toContain("http://");
    assert(!info.includes("already running"), "Stop the previous preview before testing.");
    await test(info);
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server, "exit", { signal: AbortSignal.timeout(5000) });
      server.kill();
      await done;
    }
  }
}

async function visit(
  origin: string,
  test: (page: Page, allowHub: () => void) => Promise<void>,
  offline = false,
) {
  const context = await chromium.launchPersistentContext(join(scratch, "Browser"), {
    headless: true,
    channel: "chromium",
    acceptDownloads: true,
    offline,
  });
  try {
    let checked = false;
    context.on("request", (request) => {
      const target = new URL(request.url());
      if (target.protocol.startsWith("http") && target.origin !== new URL(origin).origin)
        errors.push("Unexpected external connection");
      if (!checked && target.pathname.startsWith("/api/")) errors.push("Unexpected API connection");
    });
    const page = context.pages()[0];
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto(origin);
    if (offline) assert(response?.fromServiceWorker(), "Expected the installed service worker");
    await expect(editor(page)).toBeVisible();
    await test(page, () => {
      checked = true;
    });
  } finally {
    await context.close();
  }
}

try {
  await serving(launch, [], async () => {
    const second = execFileSync(launch, [], { ...opts, encoding: "utf8", timeout: 5000 });
    assert.match(second, /already running/);
    for (const path of ["api/hub", ".damai/static.json", "damai", "PREVIEW.md"])
      assert.equal((await fetch(url + path)).status, 404);
    assert.equal((await fetch("http://127.0.0.1:4292/")).status, 403);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
    await visit(url, async (page) => {
      await expect
        .poll(
          () =>
            page.evaluate(
              async () => (await navigator.serviceWorker.getRegistration())?.active?.state,
            ),
          { timeout: 15000 },
        )
        .toBe("activated");
      assert((await page.reload())?.fromServiceWorker(), "Service worker did not take control");
      await expect(editor(page)).toBeVisible();
    });
  });
  const text = "A tide note, written offline. 🌊";
  await visit(
    url,
    async (page) => {
      await addNote(page, "Overnight", text);
      const pending = page.waitForEvent("download");
      await key(page, "Mod+Shift+e");
      const files = unzipSync(readFileSync(await (await pending).path()));
      assert.equal(strFromU8(files["Overnight.md"]), text);
      assert(Object.keys(files).some((name) => name.endsWith("Soundings.svg")));
      console.log("Offline ZIP verified", Object.keys(files).length, "files");
    },
    true,
  );
  await serving(launch, [], () =>
    visit(url, async (page) => {
      await expect(editor(page)).toContainText(text);
    }),
  );

  const first = run("new", "Postcard.md", "--text", "Low tide at noon.");
  run("patch", first.id, "--if-revision", first.revision, "--find", "noon", "--replace", "sunset");
  const stale = spawnSync(
    cli,
    ["append", first.id, "--if-revision", first.revision, "--text", "!"],
    { ...opts, encoding: "utf8", timeout: 5000 },
  );
  assert.equal(stale.status, 1);
  assert.equal(JSON.parse(stale.stderr).status, 409);
  assert.equal(run("read", first.id).text, "Low tide at sunset.");
  assert.equal(run("search", "sunset").items[0].id, first.id);

  await serving(cli, ["serve", "--port", "0"], async (info) => {
    const hub = JSON.parse(info);
    await visit(hub.url, async (page, allowHub) => {
      await key(page, "Mod+,");
      await button(page, "Vaults").click();
      await button(page, "New vault").click();
      await page.getByPlaceholder("Vault name").fill("Synthetic vault");
      await button(page, "Create").click();
      await page.getByText("Synthetic vault", { exact: true }).first().waitFor();
      await key(page, "Mod+,");
      await page.locator("dialog").getByRole("button", { name: "Sync and agents" }).click();
      allowHub();
      await button(page, "Check connection").click();
      await expect(page.locator("dialog")).toContainText(hub.hub.id);
      await button(page, "Connect this vault").click();
      await button(page, "Sync now").waitFor();
      await key(page, "Escape");
      await expect(editor(page)).toContainText("Low tide at sunset.");
      await addNote(page, "Reply", "From the browser");
      await expect.poll(() => run("list").items.length).toBe(2);
      await expect.poll(() => run("read", "Reply.md").text).toBe("From the browser");
    });
  });
  assert.deepEqual(errors, []);
  console.log("Damai launch, offline restart, persistence, CLI revisions and browser sync passed.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
