import { expect, type Page } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";
import {
  attach,
  doc,
  editing,
  input,
  journal,
  rows,
  send,
  tabs,
  title,
  track,
} from "./journal-steps";

async function switchVault(p: Page, name = "South") {
  await run(p, "New vault");
  await p.getByRole("textbox", { name: "New vault" }).fill(name);
  await key(p, "Enter");
}

for (const kind of ["message", "edit", "document"] as const) {
  test(`switching vaults returns to the only copy of a conflicting ${kind}`, async ({
    app,
    context,
  }) => {
    await journal(app);
    if (kind !== "document") await send(app, "First entry");
    const peer = await context.newPage();
    await peer.goto("/");
    await journal(peer);
    const field = kind === "message" ? input : kind === "edit" ? editing : title;
    for (const page of [app, peer]) {
      if (kind === "edit") await track(page);
      if (kind === "document") await button(page, "New document").click();
      await expect(field(page)).toBeEditable();
    }
    await field(peer).fill("Their draft");
    if (kind === "message") {
      await tabs(peer, "Notes").click();
      await Promise.all([peer.waitForURL("**/?vault=*"), switchVault(peer, "North")]);
      await journal(peer);
      await expect(input(peer)).toHaveValue("Their draft");
    } else {
      if (kind === "edit") await key(peer, "Escape");
      else await button(peer, "Back to Journal").click();
      await expect(field(peer)).not.toBeVisible();
    }
    await field(app).fill("Keep this draft");
    await expect(app.getByText(/another window/).first()).toBeVisible();
    if (kind === "message") {
      await track(app);
      await editing(app).fill("Parked edit");
    }
    if (kind !== "document") {
      await button(app, "New document").click();
      await title(app).fill("Parked document");
    }
    const before = app.url();
    await tabs(app, "Notes").click();
    await switchVault(app);
    await expect(field(app)).toHaveValue("Keep this draft");
    expect(app.url()).toBe(before);
    if (kind === "message") {
      // Sending the local copy resolves the block without clearing the peer's draft.
      await button(app, "Send message").click();
      await expect(rows(app).last()).toContainText("Keep this draft");
      await tabs(app, "Notes").click();
      await Promise.all([app.waitForURL("**/?vault=*"), switchVault(app)]);
      await journal(app);
      await expect(input(app)).toHaveValue("Their draft");
      await track(app);
      await expect(editing(app)).toHaveValue("Parked edit");
      await button(app, "New document").click();
      await expect(title(app)).toHaveValue("Parked document");
    }
    await peer.close();
  });
}

test("a vault switch keeps the message, edit and open document unsent", async ({ app }) => {
  await journal(app);
  await send(app, "Original");
  await input(app).fill("New thought");
  await track(app);
  await editing(app).fill("Revised thought");
  await button(app, "New document").click();
  await title(app).fill("Harbour");
  await doc(app).click();
  await app.keyboard.insertText("The last crossing.");
  await tabs(app, "Notes").click();
  await Promise.all([app.waitForURL("**/?vault=*"), switchVault(app)]);
  await journal(app);
  await expect(input(app)).toHaveValue("New thought");
  await expect(rows(app)).toHaveCount(1);
  await expect(rows(app)).toContainText("Original");
  await track(app);
  await expect(editing(app)).toHaveValue("Revised thought");
  await button(app, "New document").click();
  await expect(title(app)).toHaveValue("Harbour");
  await expect(doc(app)).toContainText("The last crossing.");
});

async function record(app: Page) {
  await app.evaluate(() => {
    // A synthetic microphone and a held Blob read put the switch between Stop and save.
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const context = new AudioContext();
          const tone = context.createOscillator();
          const output = context.createMediaStreamDestination();
          tone.connect(output);
          await context.resume();
          tone.start();
          tone.stop(context.currentTime + 12);
          tone.onended = () => void context.close();
          return output.stream;
        },
      },
    });
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      if (this.type.startsWith("audio/")) {
        Blob.prototype.arrayBuffer = read;
        document.body.dataset.audio = "held";
        await new Promise<void>((resolve) =>
          window.addEventListener("release-audio", () => resolve(), { once: true }),
        );
      }
      return read.call(this);
    };
  });
  await attach(app, "Voice");
  await expect(app.locator("[data-composer]")).toContainText(/0:0[1-9]/);
}

test("a vault switch waits for the last recording bytes before unloading Journal", async ({
  app,
}) => {
  await journal(app);
  await record(app);
  await tabs(app, "Notes").click();
  await expect(app.locator("body")).toHaveAttribute("data-audio", "held");
  await switchVault(app);
  await expect(button(app, "Create")).toBeDisabled();
  await app.evaluate(() => window.dispatchEvent(new Event("release-audio")));
  await app.waitForURL("**/?vault=*");
  await journal(app);
  await expect(button(app, "Play recording")).toBeEnabled();
  await expect(rows(app)).toHaveCount(0);
});

async function fallback(app: Page) {
  // Block only the next Notes launch. Retry will have a working vault.
  await app.addInitScript(() => {
    if (sessionStorage.getItem("retry-ready")) return;
    sessionStorage.setItem("retry-ready", "yes");
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      if (!name.startsWith("damai.personal.journal.")) throw Error("Test vault unavailable");
      return open.call(this, name, version);
    };
  });
  await app.reload();
  await button(app, "Open Journal").click();
  await expect(input(app)).toBeEditable();
}

test("Retry Notes stops and keeps a live fallback recording before reloading", async ({ app }) => {
  await fallback(app);
  await record(app);
  await button(app, "Retry Notes").click();
  await expect(app.locator("body")).toHaveAttribute("data-audio", "held");
  await app.evaluate(() => window.dispatchEvent(new Event("release-audio")));
  await expect(editor(app)).toBeVisible();
  await journal(app);
  await expect(button(app, "Play recording")).toBeEnabled();
  await expect(rows(app)).toHaveCount(0);
});

test("writing during Retry Notes cancels that reload without losing the clip", async ({ app }) => {
  await fallback(app);
  await record(app);
  await button(app, "New document").click();
  await expect(app.locator("body")).toHaveAttribute("data-audio", "held");
  await title(app).fill("Before retry");
  await button(app, "Retry Notes").click();
  await title(app).fill("Still writing");
  await app.evaluate(() => window.dispatchEvent(new Event("release-audio")));
  await expect(app.locator('[aria-label="Play recording"]')).toBeEnabled();
  await expect(title(app)).toHaveValue("Still writing");
  await button(app, "Retry Notes").click();
  await expect(editor(app)).toBeVisible();
  await journal(app);
  await expect(button(app, "Play recording")).toBeEnabled();
  await button(app, "New document").click();
  await expect(title(app)).toHaveValue("Still writing");
});

test("the phone Retry Notes menu keeps a conflicting fallback message editable", async ({
  app,
  context,
}) => {
  await app.setViewportSize({ width: 390, height: 840 });
  await fallback(app);
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await input(peer).fill("Other window");
  await tabs(peer, "Notes").click();
  await Promise.all([peer.waitForURL("**/?vault=*"), switchVault(peer)]);
  await input(app).fill("Keep this one");
  await expect(app.getByText(/another window/).first()).toBeVisible();
  await button(app, "Journal").click();
  await button(app, "Retry Notes").click();
  const warning = app.getByRole("alert").getByRole("button", { name: /another window/ });
  await expect(warning).toBeVisible();
  await expect(input(app)).toHaveValue("Keep this one");
  await expect(input(app)).toBeEditable();
  await peer.close();
});
