import { expect, type Page } from "@playwright/test";
import { button, editor } from "./steps";

export const input = (p: Page) => p.getByRole("textbox", { name: "Journal message" });
export const editing = (p: Page) => p.getByRole("textbox", { name: "Edit entry" });
export const doc = (p: Page) => p.getByRole("textbox", { name: "Document body" });
export const title = (p: Page) => p.getByRole("textbox", { name: "Document title" });
export const rows = (p: Page) => p.locator("[data-message]");
export const tabs = (p: Page, name: string) =>
  p.getByRole("group", { name: "Workspaces" }).getByRole("button", { name, exact: true });
export async function journal(p: Page) {
  await tabs(p, "Journal").click();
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
  await button(p, "Send").click();
  await expect(button(p, "Open " + name)).toBeVisible();
}
