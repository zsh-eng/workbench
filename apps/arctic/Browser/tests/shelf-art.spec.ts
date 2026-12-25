import { expect, test } from "@playwright/test";
import { article, phone, signUp } from "./phone";
import { publisher } from "./publisher";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ context }) => signUp(context));

test("Paste saves on the shelf before the publisher answers, without opening a field", async ({
  page,
  context,
}, info) => {
  const site = await publisher({ delayMs: 1500 });
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/shelf");
    const paste = page.getByRole("button", { name: "Paste", exact: true });
    await expect(paste).toBeVisible();
    await page.evaluate(
      (link) => navigator.clipboard.writeText(link),
      site.story,
    );
    await paste.tap();
    const row = page.locator(".shelf-row");
    await expect(row.locator("strong")).toHaveText("How sea ice keeps time");
    await expect(page.locator("input:focus")).toHaveCount(0);
    expect(site.hits).not.toContain("/cover.svg");
    await expect(row.locator("small")).toContainText("Fetching…");
    const cover = row.locator(".shelf-thumb");
    await expect(cover).toHaveAttribute("data-pending", "");
    const before = await cover.boundingBox();
    await page.screenshot({ path: info.outputPath("waiting.png") });
    await expect(row.locator(".shelf-thumb img[data-loaded]")).toBeVisible({
      timeout: 12000,
    });
    await expect(row.locator(".shelf-favicon")).toBeVisible();
    await expect(cover).not.toHaveAttribute("data-pending", "");
    await expect(cover).toHaveAttribute("data-reveal", "true");
    await expect.poll(() => cover.boundingBox()).toEqual(before);
    await page.screenshot({ path: info.outputPath("arrived.png") });
    await expect(row.locator("strong")).toHaveText(
      "The quiet clock of sea ice",
    );
    await expect(page).toHaveURL(/\/shelf$/);
    await page.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect(row).toHaveCount(0);
    await page.reload();
    await expect(paste).toBeVisible();
    await expect(row).toHaveCount(0);
  } finally {
    await site.close();
  }
});

test("a non-link on the clipboard leaves the shelf ready for manual entry", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/shelf");
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await expect(paste).toBeVisible();
  await page.evaluate(() =>
    navigator.clipboard.writeText("some private words"),
  );
  await paste.tap();
  const field = page.getByPlaceholder("Paste a link");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  const url = "https://example.com/a-different-story";
  await field.pressSequentially(url);
  await expect(field).toHaveValue(url);
  await field.press("Enter");
  await expect(page.locator(".shelf-row strong")).toHaveText(
    "A different story",
  );
  await expect(paste).toBeVisible();
});

test("the phone dock pastes directly and ignores a duplicate", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/library");
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await expect(paste).toBeVisible();
  await page.evaluate(() =>
    navigator.clipboard.writeText("https://example.com/quiet-towns"),
  );
  await paste.tap();
  await expect(page.locator(".card[data-id] .card-title")).toHaveText(
    "Quiet towns",
  );
  await expect(page.locator(".dock-scrim")).toHaveCount(0);
  await expect(page.locator("input:focus")).toHaveCount(0);
  await paste.tap();
  await expect(page.locator(".toast")).toContainText("Already in Inbox");
  await expect(page.locator(".card")).toHaveCount(1);
});

test("Useful thumbnails survive search and filtering", async ({
  page,
  context,
}) => {
  const site = await publisher();
  try {
    const links = ["cover.svg", "icon.svg", undefined].map((path, i) =>
      article("https://example.com/story-" + i, {
        title: "Field notes " + i,
        savedAt: Date.now() - i * 1000,
        image: path ? site.origin + "/" + path : undefined,
      }),
    );
    await phone(context.request).push(links.flatMap((a) => a.records));
    await page.goto("/shelf");
    const rows = page.locator(".shelf-row");
    await expect(rows).toHaveCount(3);
    await expect(
      rows.first().locator(".shelf-thumb img[data-loaded]"),
    ).toBeVisible();
    await expect(page.locator(".shelf-thumb")).toHaveCount(1);
    expect(site.hits).toContain("/icon.svg");
    for (const width of [320, 390, 1200]) {
      await page.setViewportSize({ width, height: 844 });
      const measurements = await rows.evaluateAll((items) =>
        items.map((row) => {
          const line = row.querySelector("small")!.getBoundingClientRect();
          const button = row
            .querySelector(".shelf-icon")!
            .getBoundingClientRect();
          return {
            gap: Math.abs(
              (line.top + line.bottom - button.top - button.bottom) / 2,
            ),
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        }),
      );
      for (const m of measurements) {
        expect(m.gap).toBeLessThan(1);
        expect(m.overflow).toBe(0);
      }
    }
    await page.getByRole("searchbox").fill("Field");
    await expect(page.locator(".shelf-thumb")).toHaveCount(1);
    await expect(
      rows.first().locator(".shelf-thumb img[data-loaded]"),
    ).toBeVisible();
    await expect(rows).toHaveCount(3);
  } finally {
    await site.close();
  }
});

test("Continue reading scrolls between covers without changing the queue", async ({
  page,
  context,
}) => {
  const site = await publisher();
  try {
    const stories = [0, 1, 2].map((i) =>
      article("https://example.com/in-progress-" + i, {
        title: "In progress " + i,
        image: site.origin + "/cover.svg?tone=" + i,
      }),
    );
    await phone(context.request).push(stories.flatMap((a) => a.records));
    await phone(context.request, "arctic-reading").push(
      stories.map((a, i) => ({
        key: "session/position/" + a.id + "/phone",
        value: JSON.stringify({
          savedAt: Date.now() - 10000 * i,
          anchor: "",
          fraction: 0,
          progress: 0.4,
          index: 1,
        }),
      })),
    );
    await page.goto("/shelf");
    const strip = page.locator(".resume-strip");
    await expect(strip.locator(".resume-art img[data-loaded]")).toHaveCount(3);
    await expect(strip.locator(".shelf-current").nth(1)).toHaveAttribute(
      "data-peek",
      "",
    );
    await page.getByRole("button", { name: "Queue 0", exact: true }).tap();
    await page.setViewportSize({ width: 1280, height: 850 });
    await expect(
      page.getByRole("button", { name: "Paste", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Next article", exact: true })
      .click();
    await expect(strip.locator(".shelf-resume").last()).toBeInViewport({
      ratio: 0.95,
    });
    await expect(page.locator(".shelf-queue li")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Add to queue: In progress 2" })
      .click();
    await expect(page.locator(".shelf-queue li strong")).toHaveText(
      "In progress 2",
    );
    await expect(page.locator(".shelf-queue img")).toHaveCount(0);
  } finally {
    await site.close();
  }
});
