import { expect, type Page } from "@playwright/test";
import { button, key, run, test } from "./steps";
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

test("a vault switch waits for the last recording bytes before unloading Journal", async ({
  app,
}) => {
  await journal(app);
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
