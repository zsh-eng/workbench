/// <reference types="node" />
/// <reference lib="es2024.promise" />

import { writeFile, readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const origin = "http://localhost:" + (process.env.SHARED_APP_PORT ?? "5291");
test.skip(
  !!process.env.SHARED_APPS && !process.env.SHARED_APPS.split(",").includes("papers"),
  "Papers needs its own client",
);

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Library settings" }).click();
}
async function signIn(page: Page, email: string, create = false, waitForFiles = true) {
  await page.goto(origin);
  await openSettings(page);
  await page.getByRole("button", { name: "Sign in to Workbench" }).click();
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill("local-papers-test-credential");
  await page
    .getByRole("button", { name: create ? "Create local account" : "Sign in", exact: true })
    .click();
  await page.waitForURL(origin + "/");
  if (waitForFiles)
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 30000 },
    );
}
const add = async (page: Page, title: string) => {
  await page.locator("#file-input").setInputFiles({
    name: title + ".md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# " + title + "\n\nThis paragraph must remain available without a network connection.",
    ),
  });
  await expect(page.locator(".paper-link")).toHaveCount(1);
};

test("Papers separates local and account items and restores offline annotations and files", async ({
  page,
  browser,
  context,
}) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  try {
    await page.goto(origin);
    await add(page, "Local only");
    await signIn(page, address, true);
    await expect(page.locator(".paper-link")).toHaveCount(0);
    await add(page, "Across devices");
    await openSettings(page);
    await expect(page.getByText(/1 file synced/)).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".paper-link").click();
    await expect(page.locator(".prose")).toContainText("remain available");
    await page.getByRole("button", { name: "Highlights and notes" }).click();
    await page.getByRole("button", { name: "New note" }).click();
    // The shared development server runs without a service worker. Load the
    // editor here. The installed-app suite also opens it entirely offline.
    await expect(page.getByRole("textbox", { name: "Note", exact: true })).toBeVisible();
    await context.setOffline(true);
    await page.getByRole("textbox", { name: "Note", exact: true }).fill("An offline thought");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.locator(".rail-entry")).toContainText("An offline thought");
    await page.getByRole("link", { name: "Back to library" }).click();
    await context.setOffline(false);
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    const second = await other.newPage();
    await signIn(second, address);
    await expect(second.locator(".paper-link")).toHaveCount(1);
    await second.locator(".paper-link").click();
    await expect(second.locator(".prose")).toContainText("remain available");
    await second.getByRole("button", { name: "Highlights and notes" }).click();
    await expect(second.locator(".rail-entry")).toContainText("An offline thought");
    await openSettings(page);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".paper-link")).toHaveAttribute("title", "Local only", {
      timeout: 15000,
    });
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /On this device/,
    );
  } finally {
    await other.close();
  }
});

test("Papers opens a late file in place and restores a second batch of articles", async ({
  page,
  browser,
}) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  const hold = Promise.withResolvers<void>();
  try {
    await signIn(page, address, true);
    await page.route("**/api/apps/papers/files/*", async (route) => {
      if (route.request().method() === "PUT") await hold.promise;
      await route.continue();
    });
    await page.context().setOffline(true);
    const uploading = page.waitForRequest(
      (r) => r.method() === "PUT" && r.url().includes("/api/apps/papers/files/"),
    );
    await page.locator("#file-input").setInputFiles(
      Array.from({ length: 52 }, (_, i) => ({
        name: "Essay " + i + ".md",
        mimeType: "text/markdown",
        buffer: Buffer.from("# Essay " + i + "\n\nComplete text for article number " + i),
      })),
    );
    await expect(page.locator(".paper-link")).toHaveCount(52);
    await page.context().setOffline(false);
    await uploading;
    const second = await other.newPage();
    let downloaded = 0;
    second.on("response", (response) => {
      if (
        response.request().method() === "POST" &&
        response.url().endsWith("/papers/files/batch") &&
        response.ok()
      )
        downloaded++;
    });
    await signIn(second, address, false, false);
    await expect(second.locator(".paper-link")).toHaveCount(52, { timeout: 20000 });
    await second.locator(".paper-link").first().click();
    await expect(second.getByText(/hasn’t downloaded yet/)).toBeVisible();
    await other.setOffline(true);
    hold.resolve();
    await openSettings(page);
    await expect(page.getByText(/52 of 52 files synced/)).toBeVisible({ timeout: 35000 });
    // Reconnect is itself a wakeup. The retry button can legitimately disappear
    // before a click as soon as the file arrives.
    await other.setOffline(false);
    await expect(second.locator(".prose")).toContainText("Complete text for article", {
      timeout: 20000,
    });
    await second.getByRole("link", { name: "Back to library" }).click();
    await openSettings(second);
    await expect(second.getByText(/52 of 52 files synced/)).toBeVisible({ timeout: 20000 });
    expect(downloaded).toBeGreaterThan(1);
  } finally {
    hold.resolve();
    await other.close();
  }
});

test("a stale archive cannot overwrite edits or deletions during the first restore", async ({
  page,
  browser,
}, info) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  const dormant = await browser.newContext({ serviceWorkers: "block" });
  const gate = Promise.withResolvers<void>();
  const fileGate = Promise.withResolvers<void>();
  const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const back = (p: Page) => p.getByRole("link", { name: "Back to library" }).click();
  const backup = info.outputPath("older.papers");
  const addNote = async (text: string) => {
    await button(page, "New note").click();
    await page.getByLabel("Note", { exact: true }).fill(text);
    await button(page, "Save note").click();
    await expect(page.locator(".rail-entry").filter({ hasText: text.slice(0, 9) })).toBeVisible();
  };
  try {
    await signIn(page, address, true);
    // A profile which finished its first pull while the library was empty.
    const stale = await dormant.newPage();
    await signIn(stale, address);
    // The stack serves Vite source modules with service workers disabled.
    // Warm the exact modules the production service worker precaches.
    await stale.evaluate(async () => {
      const base = location.origin + "/src/notes/";
      const [engine] = await Promise.all([
        import(base + "document.ts"),
        import(base + "replica.ts"),
      ]);
      await engine.Writing.prepare();
    });
    await dormant.setOffline(true);
    const body =
      "# A long essay\n\n" +
      Array.from(
        { length: 110 },
        (_, i) => "Paragraph " + i + " about reading on several devices.",
      ).join("\n\n");
    await page
      .locator("#file-input")
      .setInputFiles({ name: "Long.md", mimeType: "text/markdown", buffer: Buffer.from(body) });
    await page.locator(".paper-link").click();
    await button(page, "Highlights and notes").click();
    await addNote("Earlier draft");
    // Enough entropy to force a binary history file, even after compression.
    await addNote("To delete " + Array.from({ length: 1750 }, () => crypto.randomUUID()).join(" "));
    await back(page);
    await openSettings(page);
    const done = page.waitForEvent("download");
    await button(page, "Export library").click();
    await (await done).saveAs(backup);
    await button(page, "Close").click();
    await page.locator(".paper-link").click();
    await button(page, "Highlights and notes").click();
    const draft = page.locator(".rail-entry").filter({ hasText: "Earlier draft" });
    await draft.getByRole("button", { name: "Entry actions" }).click();
    await draft.getByRole("button", { name: "Edit note" }).click();
    await page.getByLabel("Note", { exact: true }).fill("Latest draft");
    await button(page, "Save note").click();
    const oldNote = page.locator(".rail-entry").filter({ hasText: "To delete" });
    await oldNote.getByRole("button", { name: "Entry actions" }).click();
    await oldNote.getByRole("button", { name: "Remove entry" }).click();
    await button(page, "Remove").click();
    await expect(page.locator(".rail-entry")).toHaveCount(1);
    await button(page, "Close panel").click();
    await page.locator(".article-scroll").evaluate((el) => {
      el.scrollTop = el.scrollHeight * 0.6;
    });
    await expect
      .poll(() => page.locator(".article-scroll").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(1000);
    await back(page);
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    // An offline import should work immediately. It must not become a
    // fresh edit that resurrects the note on either device on reconnect.
    await stale.locator("#file-input").setInputFiles(backup);
    await expect(stale.locator(".paper-link")).toHaveCount(1);
    await stale.getByRole("link", { name: "Highlights & notes" }).click();
    await expect(stale.locator(".history-entry")).toHaveCount(2);
    await expect(
      stale.locator(".history-entry").filter({ hasText: "Earlier draft" }),
    ).toBeVisible();
    await dormant.setOffline(false);
    await expect(stale.locator(".history-entry")).toHaveCount(1, { timeout: 20000 });
    await expect(stale.locator(".history-entry")).toContainText("Latest draft");
    await expect(stale.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    const second = await other.newPage();
    await second.route("**/api/apps/papers/files/*", async (route) => {
      await fileGate.promise;
      await route.continue();
    });
    await second.route("**/sync/v3/pull-stream?*", async (r) => {
      if (!new URL(r.request().url()).searchParams.has("prefix")) await gate.promise;
      await r.continue();
    });
    await signIn(second, address, false, false);
    await expect(second.locator(".paper-link")).toHaveCount(1, { timeout: 15000 });
    await openSettings(second);
    await expect(button(second, "Export library")).toBeDisabled();
    await button(second, "Close").click();
    await second.locator("#file-input").setInputFiles(backup);
    await expect(second.getByRole("alert")).toContainText("still restoring");
    await button(second, "Close").click();
    await second.locator(".paper-link").click();
    await expect(second.getByText(/Waiting for your notes/)).toBeVisible();
    gate.resolve();
    await expect(second.getByText(/hasn’t downloaded yet/)).toBeVisible();
    await back(second);
    await openSettings(second);
    await expect(second.getByText(/0 of 2 files synced/)).toBeVisible();
    await expect(button(second, "Export library")).toBeDisabled();
    fileGate.resolve();
    await expect(button(second, "Export library")).toBeEnabled({ timeout: 20000 });
    await button(second, "Close").click();
    await second.locator(".paper-link").click();
    await expect(second.locator(".prose")).toContainText("Paragraph 109", { timeout: 20000 });
    await expect
      .poll(() => second.locator(".article-scroll").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(1000);
    await second.locator("#file-input").setInputFiles(backup);
    await expect(second.getByText("Already in your library")).toBeVisible();
    await button(second, "Highlights and notes").click();
    await expect(second.locator(".rail-entry")).toHaveCount(1);
    await expect(second.locator(".rail-entry")).toContainText("Latest draft");
  } finally {
    gate.resolve();
    fileGate.resolve();
    await dormant.close();
    await other.close();
  }
});

test("a rejected file does not block another upload", async ({ page, context }) => {
  await signIn(page, crypto.randomUUID() + "@example.test", true);
  await context.setOffline(true);
  let blocked = "";
  await page.route("**/api/apps/papers/files/*", async (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.continue();
    blocked ||= request.url();
    if (request.url() !== blocked) return route.continue();
    return route.fulfill({
      status: 413,
      body: '{"error":"Large file"}',
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Expose-Headers": "X-Sync-Scope",
        "X-Sync-Scope": request.headers()["x-sync-scope"] ?? "",
      },
    });
  });
  await page.locator("#file-input").setInputFiles(
    ["One", "Two", "Three", "Four"].map((title) => ({
      name: title + ".md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# " + title + "\n\nSaved text."),
    })),
  );
  await expect(page.locator(".paper-link")).toHaveCount(4);
  await context.setOffline(false);
  await openSettings(page);
  await expect(page.getByText(/3 of 4 files synced/)).toBeVisible({ timeout: 20000 });
  await expect(page.getByText("Sync needs attention").last()).toBeVisible();
});

test("a file bigger than a sync pass uploads, restores and exports byte for byte", async ({
  page,
  browser,
}, info) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  try {
    await signIn(page, address, true);
    const path = info.outputPath("large.txt");
    const data = Buffer.alloc(25 * 1024 * 1024 + 3, "A");
    data.write("First line\n");
    data.write("end", data.length - 3);
    await writeFile(path, data);
    await page.locator("#file-input").setInputFiles(path);
    await expect(page.locator(".paper-link")).toHaveCount(1);
    await openSettings(page);
    await expect(page.getByText(/1 file synced/)).toBeVisible({ timeout: 30000 });
    const second = await other.newPage();
    await signIn(second, address, false, false);
    await openSettings(second);
    await expect(second.getByText(/1 file synced/)).toBeVisible({ timeout: 30000 });
    const done = second.waitForEvent("download");
    await second.getByRole("button", { name: "Export library" }).click();
    const restored = await readFile(await (await done).path());
    expect(restored.subarray(-data.length).equals(data)).toBe(true);
  } finally {
    await other.close();
  }
});

test("two offline writers merge at opposite ends of the same note without losing undo", async ({
  page,
  browser,
  context,
}) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const box = (p: Page) => p.getByRole("textbox", { name: "Note", exact: true });
  const back = (p: Page) => p.getByRole("link", { name: "Back to library" }).click();
  const enter = async (p: Page) => {
    await p.locator(".paper-link").click();
    await button(p, "Highlights and notes").click();
  };
  const edit = async (p: Page) => {
    await button(p, "Entry actions").click();
    await button(p, "Edit note").click();
    await expect(box(p)).toContainText("A 🌱 garden");
    await box(p).focus();
  };
  try {
    await signIn(page, address, true);
    await add(page, "Some observations");
    await enter(page);
    await button(page, "New note").click();
    await box(page).fill("A 🌱 garden");
    await button(page, "Save note").click();
    await expect(page.locator(".rail-entry")).toContainText("A 🌱 garden");
    await back(page);
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    const second = await other.newPage();
    await signIn(second, address);
    await Promise.all([enter(page), enter(second)]);
    await Promise.all([edit(page), edit(second)]);
    await Promise.all([context.setOffline(true), other.setOffline(true)]);
    await page.keyboard.press("Home");
    await page.keyboard.insertText("North. ");
    await second.keyboard.press("End");
    await second.keyboard.insertText(" South.");
    await button(page, "Save note").click();
    await expect(page.locator(".rail-entry")).toContainText("North. A 🌱 garden");
    await back(page);
    await second.keyboard.press("ControlOrMeta+s");
    await expect(box(second)).toHaveText("A 🌱 garden South.");
    await context.setOffline(false);
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    await other.setOffline(false);
    const joined = "North. A 🌱 garden South.";
    await expect(box(second)).toHaveText(joined, { timeout: 20000 });
    await enter(page);
    await expect(page.locator(".rail-entry")).toContainText(joined, { timeout: 20000 });
    await second.keyboard.insertText(" End.");
    await expect(box(second)).toHaveText(joined + " End.");
    await second.keyboard.press("ControlOrMeta+z");
    await expect(box(second)).toHaveText(joined);
    await second.keyboard.press("ControlOrMeta+z");
    await expect(box(second)).toHaveText("North. A 🌱 garden");
    await button(second, "Save note").click();
    await expect(page.locator(".rail-entry .clipped")).toHaveText("North. A 🌱 garden", {
      timeout: 20000,
    });
  } finally {
    await other.close();
  }
});

test("a slow note attachment does not hide a third writer’s edits in an open editor", async ({
  page,
  browser,
}) => {
  const email = crypto.randomUUID() + "@example.test";
  const second = await browser.newContext({ serviceWorkers: "block" });
  const third = await browser.newContext({ serviceWorkers: "block" });
  const hold = Promise.withResolvers<void>();
  const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const box = (p: Page) => p.getByRole("textbox", { name: "Note", exact: true });
  const open = async (p: Page) => {
    await p.locator(".paper-link").click();
    await button(p, "Write in this note").click();
    await expect(box(p)).toHaveText("A quiet garden");
    await box(p).focus();
  };
  try {
    await signIn(page, email, true);
    await button(page, "New note").click();
    await box(page).fill("A quiet garden");
    await button(page, "Save note").click();
    await page.getByRole("link", { name: "Back to library" }).click();
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 20000 },
    );
    const b = await second.newPage(),
      c = await third.newPage();
    await Promise.all([signIn(b, email), signIn(c, email)]);
    await Promise.all([open(page), open(b), open(c)]);
    await page.route("**/api/apps/papers/files/*", async (r) => {
      if (r.request().method() === "PUT") await hold.promise;
      await r.continue();
    });
    const lines = Array.from({ length: 1600 }, () => crypto.randomUUID()).join("\n");
    await page.keyboard.press("End");
    await page.keyboard.insertText("\n\n" + lines);
    await button(page, "Save note").click();
    await expect(c.locator(".desk-error")).toContainText("haven’t downloaded", { timeout: 20000 });
    await b.keyboard.press("Home");
    await b.keyboard.insertText("Morning. ");
    await button(b, "Save note").click();
    await expect(c.locator(".desk-error")).toContainText("haven’t downloaded");
    await expect(box(c)).toHaveText("Morning. A quiet garden", { timeout: 15000 });
    await c.keyboard.press("End");
    await c.keyboard.insertText(" in June.");
    await c.keyboard.press("ControlOrMeta+s");
    await expect(b.locator(".note-page")).toContainText("Morning. A quiet garden in June.", {
      timeout: 20000,
    });
    hold.resolve();
    await expect(c.locator(".desk-error")).toHaveCount(0, { timeout: 20000 });
    // The long paste and " in June." were inserted concurrently at the
    // same offset. Loro orders the runs by operation identity. Neither
    // arrival sequence nor the order of the test's keystrokes dictates it.
    for (const p of [page, b]) {
      await expect(p.locator(".note-page")).toContainText("Morning.", { timeout: 20000 });
      await expect(p.locator(".note-page")).toContainText("in June.", { timeout: 20000 });
      await expect(p.locator(".note-page")).toContainText(lines.slice(-36), { timeout: 20000 });
      await button(p, "Write in this note").click();
      await expect(box(p)).toBeVisible();
    }
    const copies = await Promise.all(
      [page, b, c].map(async (p) => {
        const done = p.waitForEvent("download");
        await button(p, "Editor options").click();
        await button(p, "Download Markdown").click();
        return readFile(await (await done).path(), "utf8");
      }),
    );
    expect(new Set(copies).size).toBe(1);
    expect(
      [
        "Morning. A quiet garden in June.\n\n" + lines,
        "Morning. A quiet garden\n\n" + lines + " in June.",
      ].includes(copies[0]),
    ).toBe(true);
  } finally {
    hold.resolve();
    await Promise.all([second.close(), third.close()]);
  }
});

test("an image added to an offline notebook syncs to another writer and survives a second edit", async ({
  page,
  context,
  browser,
}) => {
  const address = crypto.randomUUID() + "@example.test";
  const other = await browser.newContext({ serviceWorkers: "block" });
  const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const box = (p: Page) => p.getByRole("textbox", { name: "Note", exact: true });
  const image = async (p: Page, selector = ".note-page img") => {
    const img = p.locator(selector).first();
    await expect(img).toHaveAttribute("src", /^blob:/, { timeout: 20000 });
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toEqual(90);
  };
  try {
    await signIn(page, address, true);
    // This shared dev stack blocks service workers. Load the editor
    // modules before disconnecting. Papers' PWA tests use a cold start.
    await page.keyboard.press("Shift+n");
    await expect(box(page)).toBeFocused();
    await context.setOffline(true);
    await page.keyboard.insertText("# Paper notebook");
    const encoded = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 90;
      canvas.height = 60;
      canvas.getContext("2d")!.fillRect(0, 0, 90, 60);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await button(page, "Insert block").click();
    const chooser = page.waitForEvent("filechooser");
    await button(page, "Image…").click();
    await (
      await chooser
    ).setFiles({
      name: "Before.png",
      mimeType: "image/png",
      buffer: Buffer.from(encoded, "base64"),
    });
    await image(page, ".live-block img");
    await box(page).press("ControlOrMeta+s");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await context.setOffline(false);
    // Restart from local storage. The dev server cannot preload the reader offline.
    await page.reload();
    await page.locator(".paper-link").click();
    await image(page);
    await page.getByRole("link", { name: "Back to library" }).click();
    await expect(page.getByRole("button", { name: "Library settings" })).toHaveAttribute(
      "data-hint",
      /Synced/,
      { timeout: 25000 },
    );
    const second = await other.newPage();
    await signIn(second, address);
    await expect(second.locator(".paper-link")).toHaveCount(1);
    await second.locator(".paper-link").click();
    await image(second);
    await button(second, "Write in this note").click();
    await image(second, ".live-block img");
    await box(second).focus();
    await second.keyboard.press("ControlOrMeta+End");
    await second.keyboard.insertText("\n\nA second reading.");
    await button(second, "Save note").click();
    await image(second);
    await page.locator(".paper-link").click();
    await expect(page.locator(".note-page")).toContainText("A second reading.", { timeout: 20000 });
    await image(page);
  } finally {
    await other.close();
  }
});
