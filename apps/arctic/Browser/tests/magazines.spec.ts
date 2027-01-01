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

test("latest covers stay on the shelf and an issue opens in its archive", async ({
  context,
  page,
}) => {
  await signUp(context);
  await page.setViewportSize({ width: 320, height: 700 });
  const editions = ["02", "10"].map((n) => {
    const url = "https://asteriskmag.com/issues/" + n;
    const title = "Story " + n;
    const story = article(url + "/story", { title });
    return {
      id: "asterisk-" + n,
      publisher: "asterisk",
      edition: "Issue " + n,
      url,
      stories: [{ id: story.id, url: story.url, title }],
    };
  });
  await addText(
    context.request,
    article(editions[0]!.stories[0]!.url, { title: "Story 02" }),
    paragraphs(12),
  );
  await phone(context.request, "arctic-content").push(
    editions.map((i) => ({
      key: "magazine/" + i.id,
      value: JSON.stringify(i),
    })),
  );
  await page.goto("/?view=magazines");
  const covers = page.locator(".issue-grid .issue-open");
  await expect(covers).toHaveText([/Issue 10/]);
  const all = page.getByRole("button", { name: "All 2 issues of Asterisk" });
  await all.click();
  await expect(covers).toHaveText([/Issue 10/, /Issue 02/]);
  await expect(page).toHaveURL(/archive=asterisk/);
  await covers.last().click();
  await page.locator(".issue-title").click();
  await expect(page.locator(".study-sheet .prose p")).toHaveCount(12);
  await page.goBack();
  await all.click();
  await expect(covers).toHaveCount(2);
  await page.locator(".issue-tools button").first().click();
  await expect(covers).toHaveCount(1);
  await covers.click();
  await all.click();
  await expect(covers).toHaveCount(2);
  await page.reload();
  await expect(covers).toHaveCount(2);
});
