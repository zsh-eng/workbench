// Synthetic, isolated accounts, storage and browser profiles. From the root,
// run bun run heavy bun apps/damai/scripts/hosted-smoke.ts after build:packages.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, expect, type Page } from "@playwright/test";
import { addNote, button, editor, key, open, run } from "../e2e/steps";

const app = join(import.meta.dir, "..");
const server = join(app, "../sync-server");
const state = mkdtempSync(join(tmpdir(), "damai-hosted-"));
const ports = new Set<number>();
function port() {
  for (;;) {
    const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const value = listener.port!;
    void listener.stop(true);
    if (!ports.has(value)) {
      ports.add(value);
      return String(value);
    }
  }
}
const webPort = port(),
  apiPort = port();
const web = "http://127.0.0.1:" + webPort,
  api = "http://127.0.0.1:" + apiPort;
const email = crypto.randomUUID() + "@example.test";
const password = randomBytes(18).toString("hex");
const vaultKey = Buffer.alloc(32, 7).toString("base64");
const env = {
  PATH: process.env.PATH,
  HOME: state,
  WRANGLER_SEND_METRICS: "false",
  CI: "true",
};
const wrangler = ["./node_modules/.bin/wrangler"];
const local = ["--local", "--persist-to", state];
const children: ReturnType<typeof Bun.spawn>[] = [];

async function start(cwd: string, command: string[], address: string) {
  const child = Bun.spawn(command, { cwd, env, stdout: "inherit", stderr: "inherit" });
  children.push(child);
  await expect
    .poll(
      async () => {
        if (child.exitCode !== null) throw Error("Server stopped early.");
        const response = await fetch(address).catch(() => undefined);
        await response?.body?.cancel();
        return response?.status;
      },
      { timeout: 45_000 },
    )
    .toBe(200);
}

// A desktop workspace loads the formatter on idle. Wait before navigating
// away from the sample and before going offline. WebKit can otherwise
// abort a pending worker module fetch when the document goes away.
async function ready(page: Page) {
  await expect
    .poll(
      async () => {
        const worker = page.workers().find((w) => w.url().includes("format.worker"));
        return worker?.evaluate(() => typeof self.onmessage === "function").catch(() => false);
      },
      { timeout: 15000 },
    )
    .toBe(true);
}
async function connect(page: Page, first: boolean) {
  page.setDefaultTimeout(15_000);
  await page.goto(api + "/login?returnTo=" + encodeURIComponent(web));
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await button(page, first ? "Create local account" : "Sign in").click();
  await page.waitForURL(web + "/**");
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await ready(page);
  await run(page, "New vault");
  await page.getByRole("textbox", { name: "New vault" }).fill("Local sandbox");
  await Promise.all([page.waitForURL("**/?vault=*"), key(page, "Enter")]);
  await button(page, "Vault menu").click();
  await page.getByRole("menuitem", { name: "Sync and agents", exact: true }).click();
  await button(page, "Workbench").click();
  await page.getByLabel("Workbench address").fill(api);
  await page.getByLabel("Vault name").fill("test-vault");
  if (!first) {
    await page.getByLabel("Vault key").fill(Buffer.alloc(32, 9).toString("base64"));
    await button(page, "Check connection").click();
    await expect(page.getByText(/Wrong vault key/)).toBeVisible();
    await expect(button(page, "Connect this vault")).toHaveCount(0);
  }
  await page.getByLabel("Vault key").fill(vaultKey);
  await button(page, "Check connection").click();
  await button(page, "Connect this vault").click();
  await expect(button(page, "Sync now")).toBeEnabled();
  await key(page, "Escape");
}

try {
  const migration = Bun.spawn(
    [...wrangler, "d1", "migrations", "apply", "workbench-sync-local", ...local],
    { cwd: server, env, stdout: "inherit", stderr: "inherit" },
  );
  if (await migration.exited) throw Error("Failed to migrate local test state.");
  await Promise.all([
    start(
      server,
      [
        ...wrangler,
        "dev",
        ...local,
        "--port",
        apiPort,
        "--inspector-port",
        port(),
        "--var",
        "BASE_URL:" + api,
        "--var",
        "DAMAI_ORIGINS:" + web,
      ],
      api + "/health",
    ),
    start(
      app,
      ["./node_modules/.bin/vp", "dev", "--host", "127.0.0.1", "--port", webPort, "--strictPort"],
      web,
    ),
  ]);
  const engine = process.argv.includes("--webkit") ? webkit : chromium;
  const browser = await engine.launch();
  try {
    const errors: string[] = [];
    const pushes: string[] = [];
    const hints: number[] = [];
    const a = await browser.newPage(),
      b = await browser.newPage();
    for (const page of [a, b]) {
      page.on("pageerror", (error) => errors.push(page.url() + " · " + error.message));
      page.on("websocket", (socket) => {
        if (!socket.url().includes("/api/damai/test-vault/events?")) return;
        socket.on("framereceived", ({ payload }) => {
          const event = JSON.parse(String(payload));
          if (Object.keys(event).length !== 1 || !Number.isSafeInteger(event.head))
            errors.push("WebSocket carried something other than the head");
          hints.push(event.head);
        });
      });
      page.on("request", (request) => {
        if (request.url().startsWith(api + "/api/damai/") && request.method() === "POST")
          pushes.push(request.postData() ?? "");
      });
    }
    await connect(a, true);
    const text = "A private lighthouse on the shore.";
    await addNote(a, "Lighthouse", text);
    await expect.poll(() => pushes.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await connect(b, false);
    await expect(b.getByRole("tree").getByText("Lighthouse", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await open(b, "Lighthouse");
    await expect(editor(b)).toContainText(text, { timeout: 15_000 });
    await editor(b).focus();
    await expect(editor(b)).toBeFocused();
    const start = performance.now();
    await key(b, "Mod+End");
    await b.keyboard.insertText(" Second device.");
    await expect(editor(b)).toContainText(text + " Second device.");
    await key(b, "Mod+s");
    await expect(editor(a)).toContainText(text + " Second device.", { timeout: 20_000 });
    const deliveryMs = Math.round(performance.now() - start);
    await expect.poll(() => hints.length).toBeGreaterThanOrEqual(2);
    await Promise.all([ready(a), ready(b)]);
    // Both devices edit offline. Lose the reply to A's first committed
    // push, then require an exact ciphertext replay after reconnecting.
    for (const page of [a, b]) await page.context().setOffline(true);
    await editor(a).focus();
    await key(a, "Mod+Home");
    await a.keyboard.insertText("First. ");
    await key(a, "Mod+s");
    await editor(b).focus();
    await key(b, "Mod+End");
    await b.keyboard.insertText(" Last.");
    await key(b, "Mod+s");
    const target = "First. " + text + " Second device. Last.";
    let lost: string | undefined;
    await a.route(api + "/api/damai/test-vault/changes", async (route) => {
      if (route.request().method() !== "POST" || lost) return route.continue();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      lost = route.request().postData() ?? "";
      await route.abort("connectionreset");
    });
    await a.context().setOffline(false);
    await expect.poll(() => !!lost, { timeout: 15_000 }).toBe(true);
    await b.context().setOffline(false);
    await expect
      .poll(() => pushes.filter((body) => body === lost).length, { timeout: 20_000 })
      .toBeGreaterThan(1);
    for (const page of [a, b])
      await expect(editor(page)).toContainText(target, { timeout: 20_000 });
    if (process.argv.includes("--bench")) {
      // Measure across both real browser contexts, including the editor,
      // local durability, WebCrypto, Worker, DO, hint and receiver render.
      const samples: number[] = [];
      let value = target;
      for (let i = 0; i < 13; i++) {
        const [writer, reader] = i % 2 ? [a, b] : [b, a];
        await editor(writer).focus();
        await key(writer, "Mod+End");
        const token = " e" + i + ".";
        value += token;
        const t = performance.now();
        await writer.keyboard.insertText(token);
        await key(writer, "Mod+s");
        await reader.waitForFunction(
          (expected) =>
            document.querySelector("[data-pane][data-focused] .cm-content")?.textContent ===
            expected,
          value,
          { timeout: 15000 },
        );
        if (i >= 2) samples.push(Math.round(performance.now() - t));
      }
      console.log(
        JSON.stringify({
          engine: engine.name(),
          scenario: "local-worker-edit-to-render",
          samplesMs: samples,
          medianMs: [...samples].sort((a, b) => a - b)[5],
        }),
      );
    }
    // R2-backed attachment through Damai import, encrypted upload and
    // digest-checked download into the second profile.
    const media = randomBytes(267_123);
    await a
      .locator("#pick-files")
      .setInputFiles({ name: "opaque.bin", mimeType: "application/octet-stream", buffer: media });
    await expect(b.getByRole("tree").getByText("opaque.bin", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    for (const data of pushes) {
      expect(data).not.toContain("Lighthouse");
      expect(data).not.toContain("private lighthouse");
      expect(data).not.toContain(vaultKey);
      expect(data).not.toContain("opaque.bin");
    }
    expect(errors).toEqual([]);
    console.log(
      JSON.stringify({
        engine: engine.name(),
        profiles: 2,
        wrongKeyRejected: true,
        retried: true,
        mediaBytes: media.length,
        auth: "local Better Auth",
        pushes: pushes.length,
        hints: hints.length,
        deliveryMs,
        verified: true,
      }),
    );
  } finally {
    await browser.close();
  }
} finally {
  for (const child of children) child.kill();
  await Promise.all(children.map((child) => child.exited));
  rmSync(state, { recursive: true, force: true });
}
