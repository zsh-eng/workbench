import { expect, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { button, key, run, test } from "./steps";
import {
  browse,
  create,
  destination,
  doc,
  input,
  journal,
  send,
  stageJetty,
  title,
} from "./journal-steps";

async function download(page: Page, action: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent("download"), action()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(Buffer.from(chunk));
  return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

test("Files opens the original writer, preserves the message draft and stays out of Notes exports", async ({
  app,
}) => {
  await journal(app);
  await create(app, "Private memo", "cormorant-8943");
  await input(app).fill("Unsent draft");
  await browse(app, "Files");
  const files = app.getByRole("region", { name: "Journal files" });
  await expect(files).toBeVisible();
  const filter = files.getByLabel("Filter files");
  await filter.fill("nothing matches");
  await expect(files).toContainText("No matching files");
  await filter.fill("PRIVATE");
  const before = await download(app, () => button(app, "Download Private memo").click());
  expect(before.bytes.toString()).toBe("cormorant-8943");
  await button(app, "Open Private memo").click();
  await expect(doc(app)).toContainText("cormorant-8943");
  await title(app).fill("Renamed memo");
  await doc(app).focus();
  await key(app, "Mod+End");
  await app.keyboard.insertText(" edited");
  await button(app, "Back to Journal").click();
  const after = await download(app, () => button(app, "Download Renamed memo").click());
  expect(after.bytes.toString()).toBe("cormorant-8943 edited");
  expect(after.name.slice(-39)).toBe(before.name.slice(-39));
  await button(app, "Close files").click();
  await expect(input(app)).toHaveValue("Unsent draft");
  await destination(app, "Notes").click();
  await expect(app.getByRole("tree")).not.toContainText("Renamed memo");
  const zip = await download(app, () => run(app, "Export vault"));
  const contents = unzipSync(zip.bytes);
  expect(Object.keys(contents).length).toBeGreaterThan(0);
  for (const [path, data] of Object.entries(contents)) {
    expect(path).not.toContain("Renamed memo");
    expect(Buffer.from(data).includes("cormorant-8943")).toBe(false);
  }
  await app.reload();
  await journal(app);
  await button(app, "Open Renamed memo").click();
  await button(app, "Document history").click();
  await app
    .getByRole("region", { name: "Entry history" })
    .getByText("Private memo", { exact: true })
    .click();
  await expect(doc(app)).toHaveAttribute("contenteditable", "false");
  await expect(doc(app)).toHaveText("cormorant-8943");
});

test("daily Markdown stays inert and original photo downloads survive a narrow viewport", async ({
  app,
}) => {
  await journal(app);
  const png = await stageJetty(app);
  await input(app).fill("A quiet jetty");
  await button(app, "Send message").click();
  await expect(button(app, "Remove photo")).toHaveCount(0);
  await send(app, "<img src='https://outbound.invalid/no'>");
  await browse(app, "Files");
  await app.setViewportSize({ width: 390, height: 820 });
  const files = app.getByRole("region", { name: "Journal files" });
  await button(app, "Daily").click();
  await files
    .getByRole("button", { name: /^Open \d{4}-/ })
    .first()
    .click();
  const daily = files.getByRole("region", { name: "Daily Markdown" });
  await expect(daily).toContainText("A quiet jetty");
  await expect(daily).toContainText("outbound.invalid");
  await expect(daily).toContainText("../Attachments/");
  await expect(daily.locator("img,a,[contenteditable]")).toHaveCount(0);
  await key(app, "Escape");
  await expect(daily).toHaveCount(0);
  await button(app, "Attachments").click();
  const photo = await download(app, () => button(app, "Download Jetty.png").click());
  expect(photo.bytes.equals(Buffer.from(png, "base64"))).toBe(true);
  await button(app, "Close files").click();
  await expect(input(app)).toBeEditable();
});

test("a newly saved document appears live in another window and the two writers retain their branches", async ({
  app,
  context,
}) => {
  await journal(app);
  await browse(app, "Files");
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await create(peer, "Tide", "First");
  await button(app, "Open Tide").click();
  await button(peer, "Open Tide").click();
  await expect(doc(app)).toHaveText("First");
  await expect(doc(peer)).toHaveText("First");
  await title(peer).fill("Upstream");
  await button(peer, "Back to Journal").click();
  await expect(button(peer, "Open Upstream")).toBeVisible();
  await title(app).fill("Downstream");
  await button(app, "Back to Journal").click();
  await button(app, "Open Downstream").click();
  await button(app, "Document history").click();
  const history = app.getByRole("region", { name: "Entry history" });
  await expect(history).toContainText("Two edits were made independently");
  await expect(history).toContainText("Upstream");
  await expect(history).toContainText("Downstream");
  await peer.close();
});
