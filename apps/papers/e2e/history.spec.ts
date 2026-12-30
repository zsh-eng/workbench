import { expect, test, type Page } from "@playwright/test";
import { pack } from "../src/archive";
import { empty, newRow } from "../src/model";
import { stage } from "../src/files";

async function history(page: Page) {
  const data = empty();
  const files = new Map<string, Blob>();
  const text = await stage(
    files,
    new Blob(["A little context.\n"], { type: "text/plain" }),
    "source.txt",
  );
  for (const id of ["Signal", "Noise"]) {
    data.papers.push({ ...newRow(id), title: id, authors: [], tags: [] });
    data.editions.push({ ...newRow(id), paperId: id, title: id, text });
  }
  for (let i = 0; i < 85; i++) {
    const paperId = i % 2 ? "Noise" : "Signal";
    data.marks.push({
      ...newRow("entry" + i, Date.UTC(2024, 9, 12) - i * 86400000),
      paperId,
      editionId: paperId,
      origin: { app: "Zotero", key: "Z" + i, author: "Morgan" },
      kind: "highlight",
      color: "yellow",
      quote:
        i === 60
          ? "A passage about distributed systems. ".repeat(6) + "Where the ferry meets the shore."
          : "Sample " + i,
      comment: i === 60 ? "Try the evening crossing." : "",
      tags: [],
      pageLabel: String(i + 1),
      anchors: [],
    });
  }
  const blob = await pack(data, async (ref) => files.get(ref.id)!);
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Index.papers",
    mimeType: blob.type,
    buffer: Buffer.from(await blob.arrayBuffer()),
  });
  await expect(page.locator(".paper-item")).toHaveCount(2);
  await page.getByRole("link", { name: "Highlights & notes" }).click();
  await page.evaluate(async () => await document.fonts.ready);
}

test("the history index keeps its tracks and search steady while filtering, previewing and following a result", async ({
  page,
}) => {
  await history(page);
  const hits = page.locator(".history-entry");
  const field = page.getByRole("textbox", { name: "Search highlights and notes" });
  const origin = await field.boundingBox();
  await expect(hits.first()).toContainText("Sample 0");
  const height = await hits.first().evaluate((el) => el.clientHeight);
  expect(height).toBeLessThanOrEqual(41);
  expect((await hits.first().locator(".entry-paper").boundingBox())!.x).toBeCloseTo(
    (await page.locator(".order-paper").boundingBox())!.x,
  );
  await page.getByRole("button", { name: "Paper", exact: true }).click();
  await expect(hits.first().locator(".entry-paper")).toHaveText("Noise");
  await page.getByRole("button", { name: "Date", exact: true }).click();
  await expect(hits.first()).toContainText("Sample 0");
  await page.keyboard.press("/");
  await expect(field).toBeFocused();
  await field.fill("ferry");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator("mark")).toHaveText("ferry");
  expect(await field.boundingBox()).toEqual(origin);
  await field.press("ArrowDown");
  await expect(hits).toBeFocused();
  await page.keyboard.press("Space");
  await expect(hits).toHaveAttribute("data-preview", "true");
  await expect(hits).toContainText("A passage about distributed systems");
  await page.keyboard.press("Escape");
  await expect(hits).not.toHaveAttribute("data-preview");
  await expect(field).toHaveValue("ferry");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/mark=entry60/);
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(field).toHaveValue("ferry");
  await field.press("Escape");
  await expect(hits.first()).toContainText("Sample 0");
  await page.setViewportSize({ width: 375, height: 720 });
  await expect(page.locator(".history-head")).toBeHidden();
  expect(await page.locator(".library").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});
