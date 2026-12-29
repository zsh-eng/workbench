import { expect, test } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp } from "./phone";

// The production project: a build with its service worker.
test("downloads saved text for reading offline", async ({ page, context }) => {
  await signUp(context);
  const floe = article("https://example.com/floe", { title: "A floe at dawn" });
  const tundra = article("https://example.com/tundra", {
    title: "The tundra in winter",
  });
  await phone(context.request).push([...floe.records, ...tundra.records]);
  // Different texts, so two files.
  for (const item of [floe, tundra])
    await addText(
      context.request,
      item,
      `<h2>${item.url}</h2>${paragraphs(12)}`,
    );

  // After the first sync, both texts come in one request
  // (packages/file-batch), without the Offline setting.
  const files: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/apps\/arctic-content\/files\//.test(request.url()))
      files.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await page.goto("/settings");
  await expect(page.locator(".offline-status")).toContainText(
    "2 of 2 texts on this device",
  );
  expect(files).toEqual(["POST /api/apps/arctic-content/files/batch"]);
  await expect(
    page.getByRole("button", { name: "All text is on this device" }),
  ).toBeDisabled();

  // Neither article was opened before. The service worker keeps the app.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.goto("/");
  // The shelf is lazy and its search worker is one level deeper.
  await page
    .getByRole("searchbox", { name: "Search articles" })
    .fill('"sea ice"');
  await page
    .getByRole("button", { name: "Search inside all articles" })
    .click();
  await expect(page.locator(".shelf-row .find-excerpt")).toHaveCount(4);
  await page.locator(".shelf-row strong", { hasText: "The tundra" }).click();
  const sheet = page.getByRole("dialog", { name: "Passage preview" });
  await expect(sheet.locator("mark")).toHaveText(/sea ice/i);
  await expect(sheet).toContainText("1 of 12 passages");
  await sheet.getByRole("button", { name: "Open article" }).click();
  await expect(page.locator(".article-find")).toContainText("1 / 12");
  await expect(page.locator(".prose")).toContainText("Paragraph 12.");
});
