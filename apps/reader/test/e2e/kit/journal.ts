import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

// For a private comparison, leave the file outside the Vite server root.
export default async function journal({ page }: { page: Page }) {
  const file = process.env.READER_JOURNAL;
  if (!file) throw Error("Set READER_JOURNAL to the local history file");
  page.setDefaultTimeout(10000);
  const nav = page.getByRole("navigation", { name: "Places" });
  await nav.getByRole("link", { name: "Journal" }).click();
  const sources = page.getByLabel("Sources", { exact: true });
  await sources.selectOption("manage");
  await page.getByLabel("Import history").setInputFiles(file);
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 8000 });
  await expect(page.locator(".jr-item").first()).toBeVisible();
  await page.reload();
  await sources.selectOption("Goodreads");
  await page.getByRole("button", { name: "Books", exact: true }).click();
  const { books }: { books: { goodreads?: { shelf: string } }[] } = JSON.parse(
    await readFile(file, "utf8"),
  );
  const shelves = books.flatMap((b) =>
    b.goodreads ? [b.goodreads.shelf] : [],
  );
  const count = shelves.filter((s) => s === shelves[0]).length;
  await page.getByLabel("Reading status").selectOption("gr:" + shelves[0]);
  await expect(page.locator(".jr-count")).toHaveText(
    count + (count === 1 ? " book" : " books"),
  );
  await sources.selectOption("All sources");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await page.locator(".jr-item").first().click();
  await expect(page.locator(".jr-detail h2")).toBeVisible();
  if (page.viewportSize()!.width < 820)
    await page.getByRole("button", { name: "Journal", exact: true }).click();
  await expect(nav).toBeVisible();
}
