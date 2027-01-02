import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Page } from "@playwright/test";
import { button, editor, key, test } from "./steps";
import { journal, send, rows, create, track, editing, doc, attach, browse } from "./journal-steps";

// Use two separate origins for transport and UI, plus two separate browser
// profiles. In-memory server tests cannot catch CORS and service worker bugs.
async function withHub(origin: string, run: (address: string, token: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "damai-browser-"));
  const token = randomBytes(32).toString("base64url");
  const config = join(root, "test-key");
  try {
    await writeFile(config, token, { mode: 0o600 });
    const child = spawn(
      "bun",
      [
        "--no-env-file",
        "scripts/journal-hub.ts",
        "--home",
        join(root, "home"),
        "--token-file",
        config,
        "--allow-origin",
        origin,
        "--port",
        "0",
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const lines = createInterface({ input: child.stdout });
    const stopped = new Promise<void>((resolve) => child.once("close", () => resolve()));
    try {
      const address = await new Promise<string>((yes, no) => {
        child.once("error", no);
        lines.once("line", (s) => {
          const url = s.match(/^\{"url":"(http:\/\/127\.0\.0\.1:\d+)"\}$/)?.[1];
          if (url) yes(url);
          else no(Error("Invalid test hub address"));
        });
        void stopped.then(() => no(Error("Test hub exited")));
      });
      await run(address, token);
    } finally {
      lines.close();
      child.kill("SIGTERM");
      await stopped;
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const openSync = async (p: Page) => {
  await p.bringToFront();
  await browse(p, "Sync & backup");
  return p.getByRole("region", { name: "Sync & backup" });
};
const disconnect = async (p: Page) => {
  const panel = await openSync(p);
  await button(p, "Disconnect").click();
  await expect(panel).toContainText("On this device");
  await button(p, "Close").click();
};
const connect = async (p: Page, address: string, token: string) => {
  const panel = await openSync(p);
  await button(p, "Connect to a hub").click();
  await panel.getByLabel("Journal hub").fill(address);
  await panel.getByLabel("Pairing key").fill(token);
  await button(p, "Review connection").click();
  await button(p, "Connect and sync").click();
  await expect(panel).toContainText("Up to date");
  await expect(panel).not.toContainText(/to (upload|download)/);
  await button(p, "Close").click();
};
async function edit(p: Page, text: string) {
  await track(p);
  await editing(p).fill(text);
  await button(p, "Save edit").click();
  await expect(rows(p).first()).toContainText(text);
}

test("two offline writers reconcile in place and keep documents and original media on both sides", async ({
  app,
  browser,
}) => {
  test.setTimeout(45000);
  const source = new URL(app.url()).origin;
  await withHub(source, async (address, token) => {
    const other = await browser.newContext({ baseURL: source });
    try {
      const second = await other.newPage();
      const errors: string[] = [];
      second.on("pageerror", (e) => errors.push(e.message));
      await second.goto("/");
      await expect(editor(second)).toBeVisible();
      await journal(app);
      await send(app, "Before the tide.");
      const date = await rows(app).first().locator("time").getAttribute("datetime");
      const detail = "One grey heron beyond the pier.";
      await create(
        app,
        "Boardwalk",
        "## Morning\n\n" + "Across the channel. ".repeat(55) + "\n\n" + detail,
      );
      const raw = await app.evaluate(() => {
        const el = document.createElement("canvas");
        el.width = 400;
        el.height = 300;
        const ctx = el.getContext("2d")!;
        ctx.fillStyle = "#067661";
        ctx.fillRect(0, 0, 400, 300);
        return el.toDataURL().split(",")[1];
      });
      const [file] = await Promise.all([app.waitForEvent("filechooser"), attach(app, "Photos")]);
      await file.setFiles({
        name: "Green.png",
        buffer: Buffer.from(raw, "base64"),
        mimeType: "image/png",
      });
      await expect(button(app, "Remove photo")).toBeVisible();
      await send(app, "The green water.");
      await connect(app, address, token);
      await disconnect(app);
      await journal(second);
      await expect(rows(second)).toHaveCount(0);
      await connect(second, address, token);
      await expect(rows(second)).toHaveCount(3);
      await disconnect(second);
      await other.setOffline(true);
      await app.context().setOffline(true);
      await expect(button(second, "View Green.png")).toBeEnabled();
      await button(second, "View Green.png").click();
      await expect(second.getByRole("dialog", { name: "Green.png" }).locator("img")).toBeVisible();
      await button(second, "Close image").click();
      await key(second, "Mod+f");
      const query = second.getByRole("textbox", { name: "Search journal entries" });
      await expect(query).toBeFocused();
      await second.keyboard.insertText("grey heron");
      await expect(query).toHaveValue("grey heron");
      await expect(second.getByRole("search")).toContainText("grey heron");
      await second
        .getByRole("search")
        .getByText(/grey heron/)
        .first()
        .click();
      await button(second, "Open Boardwalk").click();
      await expect(doc(second)).toContainText(detail);
      await doc(second).click();
      await second.keyboard.insertText("Afternoon. ");
      await button(second, "Back to Journal").click();
      await expect(rows(second).nth(1)).toContainText("Edited");
      await edit(second, "From the jetty.");
      await edit(app, "From the ferry.");
      await app.context().setOffline(false);
      await connect(app, address, token);
      await disconnect(app);
      await other.setOffline(false);
      await connect(second, address, token);
      await disconnect(second);
      await connect(app, address, token);
      for (const p of [app, second]) {
        await expect(rows(p)).toHaveCount(3);
        await expect(rows(p).first().locator("time")).toHaveAttribute("datetime", date!);
        await button(p, "Concurrent edits · Entry history").click();
        const versions = p.getByRole("region", { name: "Entry history" });
        for (const text of ["Before the tide.", "From the jetty.", "From the ferry."])
          await expect(versions).toContainText(text);
        if (p === app) await button(p, "Close").click();
      }
      await button(second, "Edit from here").first().click();
      await editing(second).fill("Both sides of the channel.");
      await button(second, "Save edit").click();
      await expect(rows(second).first()).toContainText("Both sides of the channel.");
      await connect(second, address, token);
      const panel = await openSync(app);
      await button(app, "Sync now").click();
      await expect(panel).toContainText("Up to date");
      await button(app, "Close").click();
      await expect(rows(app).first()).toContainText("Both sides of the channel.");
      await rows(app).first().getByRole("button", { name: "Edited · Entry history" }).click();
      await button(app, "History").click();
      for (const text of [
        "Before the tide.",
        "From the jetty.",
        "From the ferry.",
        "Both sides of the channel.",
      ])
        await expect(app.getByRole("region", { name: "Entry history" })).toContainText(text);
      await button(app, "Close").click();
      await button(app, "Open Boardwalk").click();
      await expect(doc(app)).toContainText("Afternoon.");
      await expect(doc(app)).toContainText(detail);
      expect(errors).toEqual([]);
    } finally {
      await other.close();
    }
  });
});

test("a restored page cannot reconnect a pairing disconnected in the same tab", async ({ app }) => {
  const origin = new URL(app.url()).origin;
  await withHub(origin, async (address, token) => {
    await journal(app);
    await connect(app, address, token);
    const seen: string[] = [];
    app.on("request", (r) => {
      if (r.url().startsWith(address)) seen.push(r.method());
    });
    await app.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      sessionStorage.removeItem("damai.journal.session.1");
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await send(app, "In this window only");
    const panel = await openSync(app);
    await expect(panel).toContainText("On this device");
    expect(await app.evaluate(() => sessionStorage.getItem("damai.journal.session.1"))).toBeNull();
    await button(app, "Close").click();
    expect(seen).toEqual([]);
  });
});
