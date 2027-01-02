import { expect, type Page } from "@playwright/test";
import { button, editor } from "./steps";

export const input = (p: Page) => p.getByRole("textbox", { name: "Journal message" });
export const editing = (p: Page) => p.getByRole("textbox", { name: "Edit entry" });
export const doc = (p: Page) => p.getByRole("textbox", { name: "Document body" });
export const title = (p: Page) => p.getByRole("textbox", { name: "Document title" });
export const rows = (p: Page) => p.locator("[data-message]");
export function destination(p: Page, name: "Notes" | "Journal") {
  const phone = p
    .getByRole("group", { name: "Workspaces" })
    .getByRole("button", { name, exact: true });
  const desktop =
    name === "Journal"
      ? p.getByRole("complementary", { name: "Files" }).getByRole("button", { name, exact: true })
      : button(p, "Back to Notes");
  return desktop.or(phone);
}
export async function browse(p: Page, name: string) {
  await button(p, "Browse Journal").click();
  await p
    .getByRole("group", { name: "Browse Journal" })
    .getByRole("button", { name, exact: true })
    .click();
}
export async function journal(p: Page) {
  await destination(p, "Journal").click();
  await expect(input(p)).toBeEditable();
  await expect(editor(p)).not.toBeVisible();
}
export async function attach(p: Page, name: string) {
  await button(p, "Add to Journal").click();
  await p.locator("[data-composer]").getByRole("button", { name, exact: true }).click();
}
export async function send(p: Page, text: string) {
  await input(p).fill(text);
  await button(p, "Send message").click();
  await expect(input(p)).toHaveValue("");
}
export async function track(p: Page, label = "Edit") {
  await rows(p).first().getByRole("button", { name: "Entry actions" }).click();
  await button(p, label).click();
  await expect(editing(p)).toBeEditable();
}
export async function create(p: Page, name: string, text: string) {
  await attach(p, "Document");
  await title(p).fill(name);
  await doc(p).click();
  await p.keyboard.insertText(text);
  await button(p, "Back to Journal").click();
  await expect(button(p, "Open " + name)).toBeVisible();
}

export async function stageJetty(app: Page) {
  const png = await app.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 720;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#217f70";
    ctx.fillRect(0, 0, 1080, 720);
    return canvas.toDataURL().split(",")[1];
  });
  const [chooser] = await Promise.all([app.waitForEvent("filechooser"), attach(app, "Photos")]);
  await chooser.setFiles({
    name: "Jetty.png",
    buffer: Buffer.from(png, "base64"),
    mimeType: "image/png",
  });
  await expect(button(app, "Remove photo")).toBeVisible();
  return png;
}

// Leave an uncommitted recovery draft, as a mobile web writer would.
export async function parkDocument(p: Page) {
  const viewport = p.viewportSize()!;
  await p.setViewportSize({ width: 390, height: 840 });
  await expect(button(p, "Send").or(button(p, "Save"))).toBeVisible();
  await button(p, "Back to Journal").click();
  await expect(doc(p)).not.toBeVisible();
  await p.setViewportSize(viewport);
}
