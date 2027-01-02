import { expect, type Page } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";
import {
  parkDocument,
  attach,
  doc,
  editing,
  input,
  journal,
  rows,
  send,
  destination,
  title,
  track,
} from "./journal-steps";

async function switchVault(p: Page, name = "South") {
  await run(p, "New vault");
  await p.getByRole("textbox", { name: "New vault" }).fill(name);
  await key(p, "Enter");
}

test("Journal can return to an empty vault with the sidebar hidden", async ({ app }) => {
  await Promise.all([app.waitForURL("**/?vault=*"), switchVault(app)]);
  await journal(app);
  await button(app, "Hide sidebar").click();
  await destination(app, "Notes").click();
  await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
  await button(app, "Show sidebar").click();
  await expect(app.getByRole("tree").getByRole("button", { name: "Import folder" })).toBeVisible();
});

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
      await destination(peer, "Notes").click();
      await Promise.all([peer.waitForURL("**/?vault=*"), switchVault(peer, "North")]);
      await journal(peer);
      await expect(input(peer)).toHaveValue("Their draft");
    } else {
      if (kind === "edit") await key(peer, "Escape");
      else await parkDocument(peer);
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
    await destination(app, "Notes").click();
    if (kind !== "message") {
      // Disabling a parked plugin must never hide a failed draft.
      await key(app, "Mod+,");
      const modal = app.getByRole("complementary", { name: "Settings" });
      await modal.getByRole("button", { name: "Plugins", exact: true }).click();
      await modal.getByRole("switch", { name: "Journal" }).click();
      await key(app, "Escape");
    }
    await switchVault(app);
    await expect(field(app)).toHaveValue("Keep this draft");
    expect(app.url()).toBe(before);
    if (kind === "message") {
      // Sending the local copy resolves the block without clearing the peer's draft.
      await button(app, "Send message").click();
      await expect(rows(app).last()).toContainText("Keep this draft");
      await destination(app, "Notes").click();
      await Promise.all([app.waitForURL("**/?vault=*"), switchVault(app)]);
      await journal(app);
      await expect(input(app)).toHaveValue("Their draft");
      await track(app);
      await expect(editing(app)).toHaveValue("Parked edit");
      await button(app, "Open Parked document").click();
      await expect(title(app)).toHaveValue("Parked document");
    }
    await peer.close();
  });
}

test("a vault switch saves the document and keeps the message and edit unsent", async ({ app }) => {
  await journal(app);
  await send(app, "Original");
  await input(app).fill("New thought");
  await track(app);
  await editing(app).fill("Revised thought");
  await button(app, "New document").click();
  await title(app).fill("Harbour");
  await doc(app).click();
  await app.keyboard.insertText("The last crossing.");
  await destination(app, "Notes").click();
  await Promise.all([app.waitForURL("**/?vault=*"), switchVault(app)]);
  await journal(app);
  await expect(input(app)).toHaveValue("New thought");
  await expect(rows(app)).toHaveCount(2);
  await expect(rows(app).first()).toContainText("Original");
  await track(app);
  await expect(editing(app)).toHaveValue("Revised thought");
  await button(app, "Open Harbour").click();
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
  await destination(app, "Notes").click();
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
  await button(app, "Open Still writing").click();
  await expect(title(app)).toHaveValue("Still writing");
});

test("a drop into a conflicting document cancels Retry Notes during audio staging", async ({
  app,
  context,
}) => {
  await fallback(app);
  await record(app);
  await button(app, "New document").click();
  await expect(app.locator("body")).toHaveAttribute("data-audio", "held");
  await title(app).fill("Original title");
  await button(app, "Retry Notes").click();

  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await button(peer, "Open Original title").click();
  await expect(title(peer)).toHaveValue("Original title");
  await title(peer).fill("Their title");
  await parkDocument(peer);
  await expect(title(peer)).not.toBeVisible();

  // An external drop dispatches a CodeMirror transaction without a pointer
  // or key event in this window. The peer now owns the stored draft.
  await doc(app).evaluate((body) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "The last crossing.");
    const line = body.querySelector(".cm-line")!.getBoundingClientRect();
    body.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer,
        bubbles: true,
        cancelable: true,
        clientX: line.left + 2,
        clientY: line.top + line.height / 2,
      }),
    );
  });
  await expect(doc(app)).toContainText("The last crossing.");
  await expect(app.getByText(/another window/).first()).toBeVisible();
  await app.evaluate(() => window.dispatchEvent(new Event("release-audio")));
  await expect(app.locator('[aria-label="Play recording"]')).toBeEnabled();

  // Wait for the other window to read the persisted clip before checking
  // that the interrupted reload left this window's only copy editable.
  await peer.reload();
  await journal(peer);
  await expect(button(peer, "Play recording")).toBeEnabled();
  await expect(doc(app)).toBeEditable();
  await expect(doc(app)).toContainText("The last crossing.");
  await button(peer, "Open Original title").click();
  await expect(title(peer)).toHaveValue("Their title");
  await peer.close();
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
  await destination(peer, "Notes").click();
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

test.describe("phone title editing", () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
  test("visiting Journal parks a rename until it is saved or cancelled", async ({ app }) => {
    const name = app.getByRole("textbox", { name: "Filename" });
    await key(app, "F2");
    await expect(name).toHaveValue("The shape of silence");
    await name.fill("Harbour notes");
    await destination(app, "Journal").tap();
    await expect(input(app)).toBeEditable();
    await destination(app, "Notes").tap();
    await expect(name).toHaveValue("Harbour notes");
    await button(app, "Cancel rename").tap();
    await key(app, "F2");
    await expect(name).toHaveValue("The shape of silence");
  });
});
