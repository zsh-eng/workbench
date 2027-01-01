import { expect, test } from "@playwright/test";
import { article, addText, paragraphs, phone, signUp } from "./phone";

test.beforeEach(async ({ context }) => {
  await signUp(context);
});

function visit(daysAgo: number, hour: number) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 30, 0, 0);
  return (date.getTime() - 978307200000) / 1000;
}

test("Settings opens shelf History and keeps a search when returning from the reader", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const recent = article("https://example.com/new", {
    title: "Across the sound",
    lastVisitedAt: visit(0, 10),
    saved: false,
  });
  const older = article("https://example.com/old", {
    title: "The ferry",
    lastVisitedAt: visit(1, 11),
    archived: true,
    tags: ["water"],
  });
  const never = article("https://example.com/never", { title: "Still unread" });
  await phone(context.request).push([
    ...older.records,
    ...never.records,
    ...recent.records,
  ]);
  await addText(context.request, older, paragraphs(8));
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL("/history");
  await expect(page.locator(".shelf-history h2")).toHaveText([
    "Today",
    "Yesterday",
  ]);
  await expect(page.locator(".shelf-link strong")).toHaveText([
    "Across the sound",
    "The ferry",
  ]);
  await expect(page.locator(".shelf-tabs [aria-current]")).toHaveAccessibleName(
    "Settings",
  );
  const search = page.getByRole("searchbox", { name: "Search history" });
  await search.pressSequentially("water");
  await expect(page).toHaveURL("/history?q=water");
  await expect(page.locator(".shelf-link strong")).toHaveText(["The ferry"]);
  await page.getByText("The ferry", { exact: true }).click();
  await expect(page.locator(".study-sheet .prose")).toContainText(
    "Paragraph 8.",
  );
  await page.getByRole("button", { name: "Back to library" }).click();
  await expect(search).toHaveValue("water");
  await search.fill("nothing here");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(".shelf-link strong")).toHaveCount(2);
  await page.getByRole("button", { name: "Back to settings" }).click();
  await expect(page.locator(".shelf-settings")).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await page.getByRole("button", { name: "Inbox", exact: true }).click();
  await expect(page).toHaveURL("/");
});

test("a bookmarked topic supports shelf actions and stepping in visit order", async ({
  page,
  context,
}) => {
  const items = ["One", "Two", "Three"].map((title, n) =>
    article("https://example.com/" + n, {
      title,
      saved: false,
      tags: ["water"],
      lastVisitedAt: visit(1, 10 - n),
    }),
  );
  await phone(context.request).push(items.flatMap((item) => item.records));
  for (const item of items) await addText(context.request, item, paragraphs(6));
  await page.goto("/history?topic=water");
  await expect(page.locator(".shelf-link strong")).toHaveText([
    "One",
    "Two",
    "Three",
  ]);
  await page.getByText("Two", { exact: true }).click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Save to library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Remove from library" }),
  ).toHaveClass(/danger/);
  await page.keyboard.press("Escape");
  await page.getByText("Two", { exact: true }).click();
  await expect(page.locator(".study-sheet .prose")).toBeVisible();
  await page.keyboard.press("j");
  await expect(page).toHaveURL("/read/" + items[2].id);
  await page.keyboard.press("k");
  await expect(page).toHaveURL("/read/" + items[1].id);
  await page.goBack();
  await expect(page).toHaveURL("/history?topic=water");
});

test("empty history has a way home", async ({ page }) => {
  await page.goto("/history");
  await expect(page.locator(".shelf-history [role=status]")).toContainText(
    "Articles you open",
  );
  await page.getByRole("button", { name: "Back to library" }).click();
  await expect(page).toHaveURL("/");
});

test("older visits stay in reach after opening an article", async ({
  page,
  context,
}) => {
  const visits = Array.from({ length: 56 }, (_, i) =>
    article("https://example.com/visit-" + i, {
      title: "Visit " + i,
      lastVisitedAt: visit(3, 10) - i * 60,
      saved: false,
    }),
  );
  await phone(context.request).push(visits.flatMap((a) => a.records));
  await addText(context.request, visits[53], paragraphs(8));
  await page.goto("/history");
  await page.getByRole("button", { name: "Show older articles" }).click();
  await page.getByText("Visit 53", { exact: true }).click();
  await expect(page.locator(".study-sheet .prose")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Visit 55", { exact: true })).toBeInViewport();
});

test("archiving the last match returns to the existing History entry and G 4 clears the filter", async ({
  page,
  context,
}) => {
  const item = article("https://example.com/coast", {
    title: "The coast",
    lastVisitedAt: visit(1, 9),
  });
  await phone(context.request).push(item.records);
  await addText(context.request, item, paragraphs(5));
  await page.goto("/shelf?article=settings");
  await page.getByRole("link", { name: "History" }).click();
  const search = page.getByRole("searchbox", { name: "Search history" });
  await search.fill("coast");
  await page.getByText("The coast", { exact: true }).click();
  await expect(page.locator(".study-sheet .prose")).toBeVisible();
  await page.keyboard.press("e");
  await expect(
    page.getByRole("button", { name: "Back to settings" }),
  ).toBeVisible();
  await expect(search).toHaveValue("coast");
  await page.keyboard.press("g");
  await page.keyboard.press("4");
  await expect(page).toHaveURL("/history");
  await expect(search).toHaveValue("");
  await page.goBack();
  await expect(search).toHaveValue("coast");
});
