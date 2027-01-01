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

test.describe("phone layout viewport", () => {
  test.use({ isMobile: true, hasTouch: true });
  test("centered tabs slide below search and only an article pops on a right drag", async ({
    page,
    context,
  }) => {
    await signUp(context);
    const stories = Array.from({ length: 24 }, (_, i) =>
      article("https://example.com/item-" + i, {
        title: "Story " + i,
        savedAt: Date.now() - i * 1000,
      }),
    );
    await phone(context.request).push(stories.flatMap((a) => a.records));
    await addText(context.request, stories[7]!, paragraphs(70));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/shelf");
    const nav = page.locator(".shelf-tabs");
    const first = page.locator(".shelf-row .shelf-link").first();
    await expect(first).toContainText("Story 0");
    const search = page.locator(".shelf-find label");
    const before = (await search.boundingBox())!;
    const center = (await nav.locator("button").nth(1).boundingBox())!;
    expect(center.x + center.width / 2).toBeCloseTo(195, 0);
    await page.evaluate(() => scrollTo(0, 360));
    await expect(nav).toBeHidden();
    const after = (await search.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x);
    expect(after.width).toBeCloseTo(before.width);
    expect(after.y - before.y).toBeCloseTo(54, 0);
    const paste = page.getByRole("button", { name: "Paste", exact: true });
    await expect(paste.locator("svg")).toBeVisible();
    await expect(paste.locator("span")).toBeHidden();
    await expect(paste).toHaveCSS("width", "48px");
    expect((await paste.boundingBox())!.y).toBeCloseTo(after.y, 0);
    await page.evaluate(() => scrollBy(0, -40));
    await expect(nav).not.toHaveAttribute("data-hidden");
    await expect
      .poll(async () => (await search.boundingBox())!.y)
      .toBeCloseTo(before.y, 0);
    await expect
      .poll(async () => {
        const search = await page.locator(".shelf-find label").boundingBox();
        const tab = await nav.locator("button").first().boundingBox();
        return (
          !!search &&
          !!tab &&
          search.y + search.height <= tab.y &&
          tab.y + tab.height <= 844
        );
      })
      .toBe(true);
    const shelf = page.locator(".shelf-study");
    const width = await shelf.evaluate((el) => el.clientWidth);
    const anchor = page.getByText("Story 6", { exact: true });
    const top = (await anchor.boundingBox())!.y;
    await page.getByText("Story 7", { exact: true }).click();
    const prose = page.locator(".study-sheet .prose");
    await expect(prose).toBeVisible();
    await page.evaluate(() => scrollTo(0, 420));
    const bar = page.locator(".study-bar");
    await expect
      .poll(async () => (await bar.boundingBox())!.y)
      .toBeLessThan(-50);
    const client = await context.newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      x?: number,
    ) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: 410 }],
      });
    // A short release must never paint a full shelf, even between
    // the end of the slide and React removing the inert preview.
    await touch("touchStart", 90);
    await touch("touchMove", 135);
    await expect(page.locator(".shelf-underlay")).toBeVisible();
    await expect(nav).toHaveCSS("visibility", "visible");
    const flashed = await page.evaluateHandle(() => {
      const root = document.documentElement;
      let visible = false;
      const observer = new MutationObserver(() => {
        if (root.hasAttribute("data-swipe-home")) return;
        observer.disconnect();
        visible = !!document.querySelector(".shelf-underlay")?.getClientRects()
          .length;
      });
      observer.observe(root, {
        attributes: true,
        attributeFilter: ["data-swipe-home"],
      });
      return () => visible;
    });
    await touch("touchEnd");
    await expect(page.locator(".shelf-underlay")).toHaveCount(0);
    expect(await flashed.evaluate((read) => read())).toBe(false);
    await expect(nav).toBeHidden();
    await page.evaluate(() => scrollBy(0, -40));
    await expect(bar).toHaveCSS("translate", "none");
    const y = await page.evaluate(() => scrollY);
    await expect(nav).toHaveAttribute("data-page", "article");
    const indicator = () =>
      nav.evaluate(
        (el) =>
          new DOMMatrix(
            getComputedStyle(el, "::before").transform.replace("none", ""),
          ).m41,
      );
    expect(await indicator()).toBeCloseTo(0);
    // A short swipe can take over a long canceled drag without inheriting
    // enough distance to leave the article.
    await touch("touchStart", 90);
    await touch("touchMove", 290);
    await expect(page.locator(".shelf-underlay")).toBeVisible();
    await touch("touchCancel");
    const reader = page.locator(".type-study");
    const offset = await reader.evaluate((el) => {
      const slide = el
        .getAnimations()
        .find(
          (a) =>
            a instanceof CSSTransition && a.transitionProperty === "transform",
        )!;
      slide.pause();
      slide.currentTime = 24;
      return el.getBoundingClientRect().left;
    });
    expect(offset).toBeGreaterThan(140);
    await touch("touchStart", 275);
    await touch("touchMove", 310);
    await expect(page.locator("html")).toHaveAttribute(
      "data-swipe-home",
      "drag",
    );
    expect((await reader.boundingBox())!.x).toBeCloseTo(offset + 35, 0);
    await touch("touchEnd");
    await expect(page.locator(".shelf-underlay")).toHaveCount(0);
    await expect(nav).toHaveAttribute("data-page", "article");
    const tabs = await nav.elementHandle();
    for (const end of ["touchCancel", "touchEnd"] as const) {
      await touch("touchStart", 90);
      await touch("touchMove", 154);
      await touch("touchMove", 290);
      await expect(page.locator(".shelf-underlay")).toBeAttached();
      await expect
        .poll(async () => (await prose.boundingBox())!.x)
        .toBeGreaterThan(160);
      const preview = (await page.locator(".shelf-underlay").boundingBox())!;
      const scale = preview.width / 390;
      expect(scale).toBeCloseTo(0.985, 2);
      expect(preview.x + preview.width / 2).toBeCloseTo(195 - 190 * 0.28, 0);
      expect(
        Math.abs((await anchor.boundingBox())!.y / scale - top),
      ).toBeLessThan(2);
      expect(await shelf.evaluate((el) => el.clientWidth)).toBe(width);
      expect(
        await page.locator(".shelf-underlay").evaluate((el) => el.clientWidth),
      ).toBe(390);
      expect(await indicator()).toBeCloseTo(-44, 0);
      const field = await search.elementHandle();
      expect(
        Number(await search.evaluate((el) => getComputedStyle(el).opacity)),
      ).toBeCloseTo(200 / 390, 2);
      const rect = (await search.boundingBox())!;
      expect(rect.y / scale).toBeCloseTo(before.y, 0);
      await touch(end);
      await expect(page.locator(".shelf-underlay")).toHaveCount(0);
      if (end === "touchEnd") {
        expect(await field!.evaluate((el) => el.isConnected)).toBe(true);
        expect(await tabs!.evaluate((el) => el.isConnected)).toBe(true);
        await expect(search).toHaveCSS("opacity", "1");
        expect(await indicator()).toBeCloseTo(-85.8, 0);
      }
      if (end === "touchCancel") {
        await expect(prose).toBeVisible();
        expect(await page.evaluate(() => scrollY)).toBe(y);
      }
    }
    await expect(nav).toHaveAttribute("data-page", "inbox");
    expect(Math.abs((await anchor.boundingBox())!.y - top)).toBeLessThan(2);
    await touch("touchStart", 310);
    await touch("touchMove", 220);
    await touch("touchMove", 65);
    await touch("touchEnd");
    await expect(nav).toHaveAttribute("data-page", "inbox");
    await nav.getByRole("button", { name: "Article" }).click();
    await expect
      .poll(async () => page.evaluate(() => scrollY))
      .toBeGreaterThan(300);
  });
});
