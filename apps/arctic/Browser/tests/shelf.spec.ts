import { expect, test } from "@playwright/test";
import {
  eventually,
  article,
  signUp,
  phone,
  addText,
  paragraphs,
} from "./phone";

test("queue and resume articles with synced progress", async ({
  page,
  context,
}) => {
  await signUp(context);
  const one = article("https://example.com/one", { title: "First morning" });
  const two = article("https://example.com/two", { title: "Second morning" });
  const three = article("https://example.com/three", {
    title: "Third morning",
  });
  const reading = phone(context.request, "arctic-reading");
  await phone(context.request).push([
    ...one.records,
    ...two.records,
    ...three.records,
  ]);
  for (const a of [one, two, three])
    await addText(context.request, a, paragraphs(90));
  await page.setViewportSize({ width: 1240, height: 850 });
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(3);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const queue = page.locator(".shelf-queue li strong");
  await expect(queue).toHaveCount(0);
  for (const a of ["First", "Second", "Third"])
    await button("Add to queue: " + a + " morning").click();
  await expect(queue).toHaveText([
    "First morning",
    "Second morning",
    "Third morning",
  ]);
  await page
    .locator(".shelf-handle")
    .first()
    .dragTo(page.locator(".shelf-queue li").nth(1));
  await expect(queue).toHaveText([
    "Second morning",
    "First morning",
    "Third morning",
  ]);
  await page.locator(".shelf-queue .shelf-link").last().press("Alt+ArrowUp");
  await expect(queue).toHaveText([
    "Second morning",
    "Third morning",
    "First morning",
  ]);
  await page.reload();
  await expect(queue).toHaveText([
    "Second morning",
    "Third morning",
    "First morning",
  ]);
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox");
  await expect(search).toBeFocused();
  await search.fill("third");
  await expect(page.locator(".shelf-row")).toHaveCount(1);
  await search.press("Escape");
  await button("Start queue").click();
  await expect(page.locator(".study-sheet h1")).toHaveText("Second morning");
  const paragraph = page.locator(".prose p").nth(28);
  await paragraph.evaluate((n) =>
    scrollBy(0, n.getBoundingClientRect().top - 52),
  );
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -12));
  await expect(page.locator(".study-bar")).toHaveCSS("translate", "none");
  await button("Back to library").click();
  await expect(page.locator(".shelf-resume")).toContainText("Second morning");
  await expect(page.locator(".shelf-excerpt")).toContainText("Paragraph 29.");
  await page.locator(".shelf-resume").click();
  await expect
    .poll(() =>
      paragraph.evaluate((n) => Math.abs(n.getBoundingClientRect().top - 64)),
    )
    .toBeLessThan(2);
  // Finish while the end control is visible but the page is still below 98%.
  await page.evaluate(() =>
    scrollTo(0, document.documentElement.scrollHeight - innerHeight - 90),
  );
  await expect(page.locator(".shelf-next")).toBeInViewport();
  await page.locator(".shelf-next").click();
  await expect(page.locator(".study-sheet h1")).toHaveText("Third morning");
  await button("Back to library").click();
  await expect(queue).toHaveText(["Third morning", "First morning"]);
  await expect(page.locator(".shelf-resume")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 820 });
  await button("Queue 2").click();
  await button("Reorder Third morning").click();
  await button("Move down Third morning").click();
  await expect(queue).toHaveText(["First morning", "Third morning"]);
  await button("Remove First morning").click();
  await button("Library").click();
  await expect(button("Queue 1")).toBeVisible();
  await eventually(async () =>
    [...(await reading.records()).keys()].some((k) =>
      k.startsWith("session/position/"),
    ),
  ).toBe(true);
});

test("favourite independently, stop and undo, then resume a DNF from tag search", async ({
  page,
  context,
}) => {
  await signUp(context);
  const first = article("https://example.com/wood", {
    title: "Wood and stone",
    tags: ["Craft", "History"],
  });
  const other = article("https://example.com/glass", {
    title: "Glass",
    tags: ["Craft"],
  });
  const none = article("https://example.com/rain", { title: "Rain" });
  await phone(context.request).push([
    ...first.records,
    ...other.records,
    ...none.records,
  ]);
  for (const a of [first, other, none])
    await addText(context.request, a, paragraphs(80));
  await page.setViewportSize({ width: 1120, height: 820 });
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(3);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const act = async (name: string) =>
    page
      .locator(".decision-menu")
      .getByRole("button", { name, exact: true })
      .click();
  const queue = page.locator(".shelf-queue li");
  const rows = page.locator(".shelf-row");
  const search = page.getByRole("searchbox");
  await button("Add to queue: Wood and stone").click();
  await button("Add to queue: Rain").click();
  await button("Start queue").click();
  const p = page.locator(".prose p").nth(23);
  await p.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 48));
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -16));
  await expect(page.locator(".study-bar")).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await expect(page.locator(".decision-menu")).toHaveCSS("opacity", "1");
  await act("Favourite");
  await act("Didn’t finish");
  await expect(queue).toHaveCount(1);
  await expect(page.locator(".shelf-resume")).toHaveCount(0);
  await button("Undo").click();
  await expect(queue).toHaveCount(2);
  await expect(queue.first()).toContainText("Wood and stone");
  await expect(page.locator(".shelf-resume")).toContainText("Paragraph 24.");
  await page.locator(".shelf-resume").click();
  await expect(page).toHaveURL("/shelf?article=" + first.id);
  await expect(page.locator(".study-bar")).toHaveAttribute("data-hidden", "");
  await expect
    .poll(() => p.evaluate((n) => Math.abs(n.getBoundingClientRect().top - 64)))
    .toBeLessThan(2);
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -14));
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "1");
  await expect(page.locator(".study-bar")).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await expect(page.locator(".decision-menu")).toHaveCSS("opacity", "1");
  await act("Didn’t finish");
  await expect(queue).toHaveCount(1);
  await page.reload();
  await button("View, Inbox").click();
  await act("Didn’t finish");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Wood and stone");
  await button("View, Didn’t finish").click();
  await act("Favourites");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Didn’t finish");
  await button("Move to Inbox: Wood and stone").click();
  await expect(rows).toContainText("min left");
  await button("View, Favourites").click();
  await act("Inbox");
  await page.keyboard.press("/");
  await search.fill("#cr");
  await expect(rows).toHaveCount(2);
  await button("Craft").click();
  await button("History").click();
  await expect(rows).toHaveCount(1);
  await search.fill("glass");
  await expect(rows).toHaveCount(0);
  await search.fill("wood");
  await expect(rows).toHaveCount(1);
  await search.press("Escape");
  await search.click();
  await button("Untagged").click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Rain");
  await button("Done").click();
  await page.locator(".shelf-resume").click();
  await expect(page).toHaveURL("/shelf?article=" + first.id);
  await expect(page.locator(".study-bar")).toHaveAttribute("data-hidden", "");
  await expect
    .poll(() => p.evaluate((n) => Math.abs(n.getBoundingClientRect().top - 78)))
    .toBeLessThan(2);
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -14));
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "1");
  await expect(page.locator(".study-bar")).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await expect(page.locator(".decision-menu")).toHaveCSS("opacity", "1");
  await act("History");
  await expect(rows).toHaveCount(1);
  await expect(button("History")).toHaveAttribute("aria-pressed", "true");
  await rows.first().locator(".shelf-link").click();
  const footer = page.locator(".reading-choices");
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -14));
  await expect(page.locator(".study-bar")).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await act("Remove from Favourites");
  await page.keyboard.press("Escape");
  await footer.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(rows).toContainText("Finished");
  await button("Done").click();
  await button("View, Inbox").click();
  await act("Favourites");
  await expect(rows).toHaveCount(0);
  await button("View, Favourites").click();
  await act("Finished");
  await expect(rows).toHaveCount(1);
});

test("archive from mid-article without finishing, undo and reopen from Archive", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(context);
  const first = article("https://example.com/halfway", { title: "Halfway" });
  await phone(context.request).push(first.records);
  await addText(context.request, first, paragraphs(80));
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(1);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Add to queue: Halfway").click();
  await page.locator(".shelf-row .shelf-link").click();
  const paragraph = page.locator(".prose p").nth(35);
  await paragraph.evaluate((n) =>
    scrollBy(0, n.getBoundingClientRect().top - 48),
  );
  const bar = page.locator(".study-bar");
  await expect(bar).toHaveCSS("opacity", "0");
  const before = await page.evaluate(() => scrollY);
  await paragraph.click({ position: { x: 6, y: 14 } });
  await expect(bar).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await expect(bar).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await expect(button("Didn’t finish")).toBeVisible();
  await button("Archive").click();
  await expect(button("Queue 0")).toBeVisible();
  await expect(page.locator(".shelf-resume")).toHaveCount(0);
  await button("Undo").click();
  await expect(button("Queue 1")).toBeVisible();
  await expect(page.locator(".shelf-resume")).toContainText("Paragraph 36.");
  await page.locator(".shelf-resume").click();
  await expect(bar).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -14));
  await expect(bar).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await button("Archive").click();
  await expect(button("Queue 0")).toBeVisible();
  await page.reload();
  await button("View, Inbox").click();
  await expect(button("Finished")).toContainText("0");
  await expect(button("Didn’t finish")).toContainText("0");
  await button("Archive").click();
  await expect(page.locator(".shelf-row")).toContainText("Halfway");
  await page.locator(".shelf-link").click();
  await expect(paragraph).toBeInViewport();
  await expect(bar).toHaveCSS("opacity", "0");
  await page.evaluate(() => scrollBy(0, -16));
  await expect(bar).toHaveCSS("translate", "none");
  await button("Article actions").click();
  await button("Move to Inbox").click();
  await button("View, Archive").click();
  await page
    .locator(".shelf-view-menu")
    .getByRole("button", { name: "Inbox", exact: true })
    .click();
  await expect(page.locator(".shelf-resume")).toContainText("Halfway");
});

test("settings preserve the library view and update the reader", async ({
  page,
  context,
}) => {
  await signUp(context);
  const post = article("https://example.com/news", { title: "Morning news" });
  await phone(context.request).push(post.records);
  await addText(context.request, post, paragraphs(40));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(1);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  await button("Settings").click();
  await page.getByText("Dark", { exact: true }).click();
  await button(/^Theme/).click();
  await button("Folio").click();
  await expect(page.locator(".edition-preview")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await button("Done").click();
  await button(/^Typography/).click();
  await button("Larger text").click();
  await expect(page.locator(".reading-sample")).toHaveCSS("font-size", "22px");
  await page.keyboard.press("Escape");
  await expect(button(/^Typography/)).toHaveAttribute("aria-expanded", "false");
  await expect(button(/^Typography/)).toBeFocused();
  await page.getByRole("switch", { name: "Compact list" }).click();
  await page.keyboard.press("Escape");
  await expect(button("Settings")).toBeFocused();
  await expect(page.locator(".shelf-study")).toHaveAttribute(
    "data-compact",
    "true",
  );
  await expect(page.locator("body")).toHaveCSS("color-scheme", "dark");
  await page.locator(".shelf-row .shelf-link").first().click();
  await expect(page.locator(".type-study")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await expect(page.locator(".prose")).toHaveCSS("font-size", "22px");
  await button("Back to library").click();
  await expect(button("Settings")).toBeVisible();
  await page.keyboard.press("Control+,");
  await expect(button(/^Typography/)).toContainText("22px");
  await page.reload();
  await expect(
    page.getByRole("switch", { name: "Compact list" }),
  ).toBeChecked();
  await button("Back to library").click();
  await expect(button("Settings")).toBeVisible();
});

test("the last paragraph stays parked until Finish, including after a reload", async ({
  page,
  context,
}, info) => {
  await signUp(context);
  const post = article("https://example.com/watch", {
    title: "The last watch",
  });
  await phone(context.request).push(post.records);
  await addText(context.request, post, paragraphs(80));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/shelf");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.locator(".shelf-row .shelf-link").click();
  const title = page.locator(".running-title");
  await expect(title).toHaveCSS("opacity", "0");
  const last = page.locator(".study-sheet .prose p").last();
  await last.waitFor();
  await button("Typography").click();
  await button("Themes").click();
  await button("Folio").click();
  await expect(page.locator(".type-study")).toHaveAttribute(
    "data-edition",
    "Folio",
  );
  await page.screenshot({
    path: info.outputPath("reader-themes.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await last.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(title).toHaveCSS("opacity", "1");
  await expect(title).toHaveText("The last watch");
  await button("Back to library").click();
  await expect(page.locator(".shelf-resume")).toContainText("Almost done");
  await page.reload();
  await expect(page.locator(".shelf-resume")).toContainText("Almost done");
  await page.locator(".shelf-resume").click();
  await expect(last).toBeInViewport();
  await button("Finish").click();
  await expect(page.locator(".shelf-resume")).toHaveCount(0);
  await expect(page.locator(".shelf-feedback")).toContainText("Finished");
  await page.goto("/read/" + post.id);
  await page.locator(".prose p").last().waitFor();
  await expect(page.locator(".prose p").first()).toBeInViewport();
});

test("Archive includes both reading decisions and preserves Favourites on return to Inbox", async ({
  page,
  context,
}, info) => {
  await signUp(context);
  const stories = [
    "Morning light",
    "The river path",
    "Last train",
    "Daybreak",
  ].map((title, i) =>
    article("https://example.org/notes/" + i, {
      title,
      savedAt: Date.now() - i * 1000,
      archived: i !== 0,
      favourite: i === 1,
    }),
  );
  await phone(context.request).push(stories.flatMap((story) => story.records));
  await phone(context.request, "arctic-reading").push(
    ["finished", "dnf"].map((outcome, i) => ({
      key: "session/decision/" + stories[i + 1]!.id,
      value: JSON.stringify({ outcome }),
    })),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const rows = page.locator(".shelf-row");
  const menu = page.locator(".shelf-view-menu");
  const select = (name: string) =>
    menu.getByRole("button", { name, exact: true }).click();
  await expect(rows.locator("strong")).toHaveText(["Morning light"]);
  await page.locator(".shelf-view").click();
  await expect(menu.locator("button span")).toHaveText([
    "1",
    "1",
    "0",
    "1",
    "1",
    "3",
    "4",
  ]);
  await page.screenshot({
    path: info.outputPath("inbox-menu.png"),
    animations: "disabled",
  });
  await select("Archive");
  await expect(rows.locator("strong")).toHaveText([
    "The river path",
    "Last train",
    "Daybreak",
  ]);
  await expect(rows.locator("small")).toHaveText([
    /Finished/,
    /Didn’t finish/,
    /Archived/,
  ]);
  await page.screenshot({
    path: info.outputPath("archive.png"),
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Move to Inbox: The river path" })
    .click();
  await expect(rows).toHaveCount(2);
  await page.locator(".shelf-view").click();
  await expect(menu.locator("button span")).toHaveText([
    "2",
    "1",
    "0",
    "0",
    "1",
    "2",
    "4",
  ]);
  await select("Favourites");
  await expect(rows.locator("strong")).toHaveText(["The river path"]);
  await expect(
    rows.getByRole("button", { name: /Add to queue/ }),
  ).toBeVisible();
});
