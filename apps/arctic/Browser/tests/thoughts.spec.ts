import { test, expect } from "@playwright/test";
import { addText, article, phone, signUp, paragraphs } from "./phone";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
const essay = article("https://example.org/field-notes/along-the-river", {
  title: "A river in the city",
});
const line = "The same bend in the river is never quite the same place.";
const thought =
  "I want to try walking the same route for a month. What would I notice on the thirtieth day?";
test.beforeEach(async ({ context, page }) => {
  await signUp(context);
  await phone(context.request).push(essay.records);
  await addText(
    context.request,
    essay,
    paragraphs(14) +
      "<p>The path follows the river for nearly a mile before it disappears under the railway. On my first walk I was in a hurry. I remember the trains, and very little else.</p>" +
      "<p>For the next year I took the longer way home.</p>" +
      "<p>Each morning on the way to the station I stopped for a few minutes on the bridge. By November I could tell how much it had rained in the hills by the colour of the water.</p>" +
      "<p>" +
      line +
      " In winter, when the leaves are down, you can see the old ferry steps on the far bank.</p>" +
      "<p>I had lived here for nine years before I saw them.</p>",
    { byline: "Alice Lin" },
  );
  await phone(context.request, "arctic-annotations").push([
    {
      key: "annotation/73FB89D7-1802-449D-B9A4-D797631DA549",
      value: JSON.stringify({
        id: "73FB89D7-1802-449D-B9A4-D797631DA549",
        articleURL: essay.url,
        note: "",
        isHighlighted: true,
        colour: "yellow",
        quote: { exact: line, start: 0, prefix: "", suffix: "" },
        createdAt: 800000000,
        updatedAt: 800000000,
      }),
    },
  ]);
  await page.goto("/?article=" + essay.id);
  await expect(page.locator(".study-sheet .prose")).toContainText(line);
});
test("reflect alongside a passage, edit, remove and undo across the notebook", async ({
  page,
  context,
}, info) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Article note" });
  const start = button("What stayed with you?");
  const record = async () =>
    [...(await phone(context.request, "arctic-annotations").records()).values()]
      .map((r) => JSON.parse(r.value))
      .filter((r) => !r.quote && !r.deletedAt);
  await expect(button("1 highlight")).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(button("Finish")).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("end.png"),
    animations: "disabled",
  });
  await button("1 highlight").tap();
  await expect(page.locator(".thought-passages")).toHaveText(line);
  await start.tap();
  await expect(editor).toBeFocused();
  await editor.fill(thought);
  await expect(page.locator(".thought-tools")).toContainText("Saved");
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.screenshot({
    path: info.outputPath("writing.png"),
    animations: "disabled",
  });
  await editor.press("Meta+Enter");
  await expect(editor).toHaveCount(0);
  await expect
    .poll(record)
    .toMatchObject([
      { note: thought, isHighlighted: false, articleURL: essay.url },
    ]);
  const [saved] = await record();
  await page.goto("/highlights");
  await page.getByRole("searchbox").fill("thirtieth");
  await page.getByText(thought).tap();
  await expect(page.locator(".thought-entry")).toBeInViewport();
  await page.locator(".thought-entry").tap();
  await editor.fill("Walk it again in January.");
  await button("Done").tap();
  await expect
    .poll(record)
    .toMatchObject([{ id: saved.id, note: "Walk it again in January." }]);
  await page.locator(".thought-entry").tap();
  await button("Remove note").tap();
  await expect(page.locator(".thought-entry")).toHaveCount(0);
  await button("Undo").tap();
  await expect(page.locator(".thought-entry")).toHaveText(
    "Walk it again in January.",
  );
  await page.reload();
  await expect(page.locator(".thought-entry")).toHaveText(
    "Walk it again in January.",
  );
});
test("immediate offline Finish keeps the last keystroke and syncs one note", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1220, height: 880 });
  await context.setOffline(true);
  await page.getByText("What stayed with you?").click();
  await page.getByRole("textbox", { name: "Article note" }).fill(thought);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page.locator(".shelf-feedback")).toContainText("Finished");
  await page.getByRole("button", { name: "View, Inbox" }).click();
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  await expect(page.getByText(thought)).toBeVisible();
  await context.setOffline(false);
  await expect
    .poll(
      async () =>
        [
          ...(
            await phone(context.request, "arctic-annotations").records()
          ).values(),
        ].filter((r) => JSON.parse(r.value).note === thought).length,
    )
    .toBe(1);
});
test("copy and open the publisher URL at the top and from mid-article", async ({
  page,
  context,
  browserName,
}, info) => {
  const menu = page.getByRole("button", { name: "Article actions" });
  const source = page.locator(".study-source");
  await expect(source.getByRole("link")).toHaveAttribute("href", essay.url);
  await page.screenshot({
    path: info.outputPath("source.png"),
    animations: "disabled",
  });
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await source.getByRole("button", { name: "Copy link" }).tap();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(essay.url);
    await page.evaluate(() => navigator.clipboard.writeText(""));
  }
  await page.evaluate(() => scrollBy(0, 660));
  await expect(page.locator(".study-bar")).toHaveAttribute("data-hidden", "");
  await page.evaluate(() => scrollBy(0, -56));
  await menu.tap();
  const actions = page.locator(".article-links");
  await expect(actions).toBeVisible();
  await expect(actions.locator("button").first()).toHaveCSS(
    "font-size",
    "12px",
  );
  await page.screenshot({
    path: info.outputPath("links.png"),
    animations: "disabled",
  });
  if (browserName === "chromium") {
    await actions.getByRole("button", { name: "Copy link" }).tap();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(essay.url);
    await expect(actions).toBeHidden();
    await menu.tap();
  }
  const y = await page.evaluate(() => scrollY);
  await context.route(essay.url, (route) =>
    route.fulfill({ body: "Publisher page" }),
  );
  const opened = context.waitForEvent("page");
  await actions.getByRole("button", { name: "Open original" }).tap();
  const tab = await opened;
  await expect(tab).toHaveURL(essay.url);
  await tab.close();
  await expect(actions).toBeHidden();
  expect(await page.evaluate(() => scrollY)).toBe(y);
});

test("clearing a saved thought and finishing removes it with Undo", async ({
  page,
  context,
}) => {
  await page.getByText("What stayed with you?").tap();
  const field = page.getByRole("textbox", { name: "Article note" });
  await field.fill(thought);
  await expect(page.locator(".thought-tools")).toContainText("Saved");
  await field.fill("");
  await page.getByRole("button", { name: "Finish", exact: true }).tap();
  await expect(page.locator(".toast")).toContainText("Note removed");
  const notes = async () =>
    [...(await phone(context.request, "arctic-annotations").records()).values()]
      .map((r) => JSON.parse(r.value))
      .filter((r) => !r.quote);
  await expect
    .poll(notes)
    .toMatchObject([{ note: thought, deletedAt: expect.any(Number) }]);
  await page.locator(".toast").getByText("Undo").tap();
  await expect
    .poll(async () => (await notes()).filter((r) => !r.deletedAt))
    .toMatchObject([{ note: thought }]);
});
test("another tab removing a note leaves the current editor usable", async ({
  page,
  context,
}) => {
  const records = async () =>
    [...(await phone(context.request, "arctic-annotations").records()).values()]
      .map((r) => JSON.parse(r.value))
      .filter((r) => !r.quote);
  const field = page.getByRole("textbox", { name: "Article note" });
  await page.getByText("What stayed with you?").tap();
  await field.fill(thought);
  await page.getByRole("button", { name: "Done", exact: true }).tap();
  await expect.poll(records).toHaveLength(1);
  await page.locator(".thought-entry").tap();
  const other = await context.newPage();
  await other.goto(page.url());
  await other.locator(".thought-entry").tap();
  await other.getByRole("button", { name: "Remove note" }).tap();
  await expect
    .poll(records)
    .toMatchObject([{ note: thought, deletedAt: expect.any(Number) }]);
  await page.bringToFront();
  await expect(field).toHaveValue(thought);
  await field.fill("A second thought.");
  await page.getByRole("button", { name: "Done", exact: true }).tap();
  await expect(page.locator(".thought-entry")).toHaveText("A second thought.");
  await expect.poll(records).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        note: thought,
        deletedAt: expect.any(Number),
      }),
      expect.objectContaining({ note: "A second thought." }),
    ]),
  );
  await other.close();
});
