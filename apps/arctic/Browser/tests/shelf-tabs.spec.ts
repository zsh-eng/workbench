import { expect, test } from "@playwright/test";
import { signUp, article, addText, phone, paragraphs } from "./phone";

test("switching tabs keeps the article, text anchor and library query", async ({
  page,
  context,
}, info) => {
  await signUp(context);
  const post = article("https://example.com/harbour", {
    title: "Harbour walls",
  });
  await phone(context.request).push(post.records);
  await addText(context.request, post, paragraphs(70));
  await page.setViewportSize({ width: 390, height: 844 });
  // The inbox can be searched before the first reading positions arrive.
  let release!: () => void;
  const journal = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/arctic-reading/sync/v3/pull**", async (route) => {
    await journal;
    await route.continue();
  });
  await page.goto("/shelf");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const tabs = page.locator(".shelf-tabs");
  await expect(button("Inbox")).toHaveAttribute("aria-current", "page");
  const search = page.getByRole("searchbox");
  await search.fill("Harbour");
  await page.locator(".shelf-row .shelf-link").click();
  try {
    await expect(page.getByText("Finding your place…")).toBeVisible();
  } finally {
    release();
  }
  const text = page.locator(".study-sheet .prose p").nth(21);
  await expect(text).toBeAttached();
  await text.evaluate((p) => p.scrollIntoView({ block: "start" }));
  await expect(tabs).toBeHidden();
  await page.evaluate(() => scrollBy(0, -40));
  await expect(tabs).toBeVisible();
  await expect(button("Article")).toHaveAttribute("aria-current", "page");
  await page.screenshot({
    path: info.outputPath("reading-tab.png"),
    animations: "disabled",
  });
  await button("Settings").click();
  await expect(button("Settings")).toHaveAttribute("aria-current", "page");
  await button(/^Typography/).click();
  await button("Larger text").click();
  await button("Done").click();
  await button("Back to article").click();
  await expect(text).toBeInViewport();
  await expect.poll(async () => (await text.boundingBox())?.y).toBeLessThan(70);
  await expect(tabs).toBeVisible();
  await button("Inbox").click();
  await expect(search).toHaveValue("Harbour");
  await button("Article").click();
  await expect(text).toBeInViewport();
  const later = page.locator(".study-sheet .prose p").nth(42);
  await later.evaluate((p) => p.scrollIntoView({ block: "start" }));
  await expect(tabs).toBeHidden();
  await page.goBack();
  await expect(search).toHaveValue("Harbour");
  await button("Settings").click();
  await button("Article").click();
  await expect(later).toBeInViewport();
  await expect(tabs).toBeVisible();
  await button("Settings").click();
  await button("Inbox").click();
  await expect(search).toHaveValue("Harbour");
});

test("desktop settings expose adjustments in place and narrow windows use sheets", async ({
  page,
  context,
}, info) => {
  await signUp(context);
  await page.goto("/shelf?article=settings");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const checkButtons = async () => {
    const errors = await page
      .locator(".type-actions > div")
      .evaluateAll((trays) =>
        trays.map((tray) => {
          const button = tray.querySelector("button")!;
          const radius = (el: Element) =>
            parseFloat(getComputedStyle(el).borderTopLeftRadius);
          const inset =
            button.getBoundingClientRect().left -
            tray.getBoundingClientRect().left;
          return radius(tray) - inset - radius(button);
        }),
      );
    expect(errors).toEqual([0, 0]);
  };
  await expect(page.locator(".pref-inline")).toHaveCount(3);
  await checkButtons();
  await expect(page.locator("dialog")).toHaveCount(0);
  await page.getByRole("radio", { name: "Pine" }).click();
  await button("Folio").click();
  await button("Larger text").click();
  await button("Georgia").click();
  await expect(page.locator(".reading-sample")).toHaveCSS("font-size", "22px");
  await expect(page.locator(".reading-sample")).toHaveCSS(
    "font-family",
    /Georgia/,
  );
  await page.screenshot({
    path: info.outputPath("desktop-reading.png"),
    animations: "disabled",
  });
  for (const width of [810, 1024, 1280]) {
    await page.setViewportSize({ width, height: 880 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button(/^Typography/).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await checkButtons();
  await page.screenshot({
    path: info.outputPath("typography-tray.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(button("Georgia")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/settings");
  await expect(page.locator(".pref-inline")).toHaveCount(3);
  await page.getByRole("radio", { name: "Flexoki" }).check({ force: true });
  await button("Larger text").click();
  await page
    .getByRole("radio", { name: "List", exact: true })
    .check({ force: true });
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("sliding the selected tab previews, cancels and commits on release", async ({
  page,
  context,
}) => {
  await signUp(context);
  const post = article("https://example.com/wind", { title: "Wind" });
  await phone(context.request).push(post.records);
  await addText(context.request, post, paragraphs(30));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/shelf");
  await page.locator(".shelf-row").waitFor();
  const nav = page.locator(".shelf-tabs");
  const client = await context.newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    x?: number,
  ) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: 812 }],
    });
  for (const end of ["touchCancel", "touchEnd"] as const) {
    await touch("touchStart", 109);
    await touch("touchMove", 156);
    await touch("touchMove", 195);
    await expect(nav).toHaveAttribute("data-sliding", "");
    await expect(nav).toHaveAttribute("data-page", "inbox");
    await touch(end);
    await expect(nav).not.toHaveAttribute("data-sliding");
    await expect(nav).toHaveAttribute(
      "data-page",
      end === "touchEnd" ? "article" : "inbox",
    );
  }
  await expect(page.locator(".study-sheet h1")).toHaveText("Wind");
});
