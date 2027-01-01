import { expect, test } from "@playwright/test";
import { article, identity, phone, signUp } from "./phone";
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
    const title = row.locator("strong");
    await expect(title).toHaveCSS("animation-name", "shelf-fetch");
    await expect(title).toHaveCSS("animation-delay", "0.3s");
    const domain = row.locator(".shelf-domain");
    const domainBefore = await domain.boundingBox();
    const before = await cover.boundingBox();
    await page.screenshot({ path: info.outputPath("waiting.png") });
    await expect(row.locator(".shelf-thumb img[data-loaded]")).toBeVisible({
      timeout: 12000,
    });
    await expect(row.locator(".shelf-favicon")).toBeVisible();
    await expect(cover).not.toHaveAttribute("data-pending", "");
    await expect(cover).toHaveAttribute("data-reveal", "true");
    await expect.poll(() => cover.boundingBox()).toEqual(before);
    await expect.poll(() => domain.boundingBox()).toEqual(domainBefore);
    await expect(title).toHaveCSS("animation-name", "none");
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

test("a known origin and then the preview provide an icon before a slow cover", async ({
  page,
  context,
}) => {
  const site = await publisher();
  const remote = phone(context.request);
  const prior = article(site.origin + "/previous", { title: "Earlier story" });
  const metadata = prior.records[0]!;
  metadata.value = JSON.stringify({
    ...JSON.parse(metadata.value),
    faviconURL: site.origin + "/icon.svg?prior",
  });
  let answer!: () => void;
  let release!: () => void;
  const preview = new Promise<void>((resolve) => { answer = resolve; });
  const cover = new Promise<void>((resolve) => { release = resolve; });
  try {
    await remote.push(prior.records);
    await page.route("**/api/arctic/preview", async (route) => {
      await preview;
      await route.continue();
    });
    await page.route("**/cover.svg", async (route) => {
      await cover;
      await route.continue();
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/shelf");
    const rows = page.locator(".shelf-row");
    await rows.locator("img.shelf-favicon").evaluate((img: HTMLImageElement) => img.decode());
    await page.evaluate((url) => navigator.clipboard.writeText(url), site.story);
    await page.getByRole("button", { name: "Paste", exact: true }).tap();
    await expect(rows).toHaveCount(2);
    const saved = rows.first();
    await expect(saved.locator("canvas[data-reused]")).toBeVisible();
    expect(site.hits.filter((path) => path === "/icon.svg")).toHaveLength(1);
    answer();
    const icon = saved.locator("img.shelf-favicon");
    await expect(icon).toHaveAttribute("src", site.origin + "/icon.svg");
    await icon.evaluate((img: HTMLImageElement) => img.decode());
    const key = "article/" + identity(site.story);
    await expect.poll(async () => (await remote.records()).get(key)?.value).toBeTruthy();
    expect((await remote.records()).get(key)!.value).not.toContain("faviconURL");
    await expect(saved.locator("strong")).toHaveText("How sea ice keeps time");
    await expect(saved.locator(".shelf-thumb")).toHaveAttribute("data-pending", "");
    release();
    await expect(saved.locator(".shelf-thumb img[data-loaded]")).toBeVisible();
    await expect(saved.locator("strong")).toHaveText("The quiet clock of sea ice");
    await expect.poll(async () => (await remote.records()).get(key)?.value).toContain("faviconURL");
  } finally {
    answer();
    release();
    await site.close();
  }
});

test("reduced motion keeps a static title and a failed preview clears the reservation", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/shelf");
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await expect(paste).toBeVisible();
  await page.evaluate(() =>
    navigator.clipboard.writeText("https://example.com/a-quiet-shore"),
  );
  const preview = new Promise<import("@playwright/test").Route>((resolve) => {
    void page.route("**/api/arctic/preview", (route) => resolve(route));
  });
  await paste.tap();
  const route = await preview;
  const row = page.locator(".shelf-row");
  await expect(row).toHaveAttribute("data-fetching", "true");
  await expect(row.locator("strong")).toHaveCSS("animation-name", "none");
  await expect(row.locator("small")).toHaveText("example.com · Fetching…");
  await route.abort("internetdisconnected");
  await expect(row.locator("small")).toHaveText("example.com · No text");
  await expect(row).not.toHaveAttribute("data-fetching");
  await expect(row.locator(".shelf-favicon, .shelf-thumb")).toHaveCount(0);
  await expect(row.locator("strong")).toHaveText("A quiet shore");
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
  await expect(page.locator(".shelf-row strong")).toHaveText(
    "Quiet towns",
  );
  await expect(page.locator(".shelf-url")).toHaveCount(0);
  await expect(page.locator("input:focus")).toHaveCount(0);
  await paste.tap();
  await expect(page.locator(".toast")).toContainText("Already in Inbox");
  await expect(page.locator(".shelf-main .shelf-link")).toHaveCount(1);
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
