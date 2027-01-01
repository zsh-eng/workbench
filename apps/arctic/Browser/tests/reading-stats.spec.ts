import { expect, test } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp, sorted } from "./phone";

test("counts nearby returns and skips accidental opens in article totals", async ({
  page,
  context,
}) => {
  await signUp(context);
  const ice = article("https://example.com/ice", { title: "Sea ice" });
  await phone(context.request).push(ice.records);
  await addText(context.request, ice, paragraphs(12));

  const now = (Date.now() - Date.UTC(2001, 0, 1)) / 1000;
  function visit(ago: number, seconds: number, articleURL = ice.url) {
    const id = crypto.randomUUID().toUpperCase();
    const startedAt = now - ago;
    return {
      key: `session/${id}`,
      value: sorted({
        articleURL,
        id,
        seconds,
        startedAt,
        updatedAt: startedAt + seconds,
      }),
    };
  }
  const reading = phone(context.request, "arctic-reading");
  const records = [
    visit(600, 50),
    visit(370, 10), // Exactly three minutes since the last activity.
    visit(310, 17),
    visit(290, 17),
    visit(270, 17),
    visit(250, 17),
    visit(590, 19, "https://example.com/other"),
  ];
  await reading.push(records);

  await page.goto("/reading");
  await expect(page.locator(".read-rows li")).toHaveText([/Sea ice\s*1 min/]);
  await expect(page.locator(".week-total")).toHaveText("1 min");
  await expect(page.locator(".metrics dd").last()).toHaveText("1 min");
  await page.getByRole("link", { name: "Sea ice" }).click();
  await page.getByRole("button", { name: "Article actions" }).click();
  await expect(page.locator(".reader-details")).toContainText("Read for 1 min");
  await page.keyboard.press("Escape");
  const saved = await reading.records();
  for (const { key, value } of records)
    expect(saved.get(key)?.value).toBe(value);
});
