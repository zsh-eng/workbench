import { test, expect } from "@playwright/test";
import { phone, article, signUp, addText, paragraphs } from "./phone";
test("magazines browse without saving and share a single copy with Inbox", async ({
  context,
  page,
}) => {
  await signUp(context);
  await page.setViewportSize({ width: 390, height: 844 });
  const story = article("https://asteriskmag.com/issues/06/morning", {
    title: "Golden hills",
  });
  const issue = {
    id: "asterisk-06",
    publisher: "asterisk",
    edition: "California",
    url: "https://asteriskmag.com/issues/06",
    stories: [
      {
        id: story.id,
        url: story.url,
        title: "Golden hills",
      },
    ],
  };
  await addText(context.request, story, paragraphs(26), {
    byline: "Eden Brooks",
  });
  await phone(context.request, "arctic-content").push([
    { key: "magazine/" + issue.id, value: JSON.stringify(issue) },
  ]);
  await page.goto("/");
  const tab = (name: string) =>
    page.locator(".shelf-tabs").getByRole("button", { name, exact: true });
  await tab("Magazines").click();
  await page.locator(".issue-grid button").click();
  await page.locator(".issue-title").click();
  await expect(page.locator(".study-sheet .prose p")).toHaveCount(26);
  await page.goBack();
  await tab("Inbox").click();
  await expect(page.locator(".shelf-row")).toHaveCount(0);
  await tab("Magazines").click();
  await page.getByLabel("Search magazines").click();
  await page.getByLabel("Search all issues").fill("Eden");
  await page.getByLabel("Save to Inbox · Golden hills").click();
  await expect(page.getByLabel("In Inbox · Golden hills")).toBeDisabled();
  await tab("Inbox").click();
  await expect(page.locator(".shelf-row")).toHaveCount(1);
  await page.locator(".shelf-link").first().click();
  await expect(page.locator(".study-sheet .prose p")).toHaveCount(26);
});
