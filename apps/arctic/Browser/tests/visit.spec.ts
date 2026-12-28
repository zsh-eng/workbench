import { expect, test, type Page } from "@playwright/test";
import {
  addText,
  article,
  eventually,
  paragraphs,
  phone,
  signUp,
} from "./phone";

async function visit(
  page: Page,
  { local = 0.4, remote = 0.4, number = 28, insert = "", skew = -3000 } = {},
) {
  const context = page.context();
  await signUp(context);
  await context.addInitScript(() =>
    localStorage.setItem("arctic:device", "web-visit"),
  );
  const post = article("https://example.com/floe", { title: "The floe" });
  await phone(context.request).push(post.records);
  await addText(
    context.request,
    post,
    paragraphs(65).replace("<p>Paragraph 8.", insert + "<p>Paragraph 8."),
  );
  const reading = phone(context.request, "arctic-reading");
  const key = "session/position/" + post.id + "/";
  const point = (
    n: number,
    device: string,
    savedAt: number,
    progress: number,
  ) => ({
    key: key + device,
    value: JSON.stringify({
      index: n,
      anchor: paragraphs(n).split("<p>")[n]!.replace("</p>", ""),
      fraction: 0,
      progress,
      savedAt,
    }),
  });
  const now = Date.now();
  const previous = point(7, "web-visit", now - 20000, local);
  await reading.push([previous, point(number, "iphone", now + skew, remote)]);
  const localValue = async () =>
    (await reading.records()).get(previous.key)!.value;
  await page.goto("/shelf");
  const open = () =>
    page.locator(".shelf-resume").first().click({ timeout: 5000 });
  const back = () => page.goBack();
  const at = (n: number) =>
    expect
      .poll(() =>
        page
          .locator(".study-sheet .prose p")
          .nth(n - 1)
          .evaluate((el) => Math.abs(el.getBoundingClientRect().top - 64)),
      )
      .toBeLessThan(2);
  await open();
  return {
    open,
    back,
    at,
    previous,
    localValue,
    undo: page.locator(".toaster").getByRole("button", { name: "Undo" }),
    update: () => reading.push([point(42, "iphone", Date.now(), 0.6)]),
  };
}

test("different paragraphs at the same percentage offer Undo, which survives reopening", async ({
  page,
}) => {
  const { open, back, at, previous, localValue, undo } = await visit(page, {
    skew: 60_000,
  });
  await at(28);
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
  await page.waitForTimeout(800);
  expect(await localValue()).toBe(previous.value);
  await undo.click();
  await at(7);
  await eventually(
    async () => JSON.parse(await localValue()).savedAt,
  ).toBeGreaterThan(JSON.parse(previous.value).savedAt);
  await back();
  await open();
  await at(7);
  await expect(undo).toHaveCount(0);
  await page.keyboard.press("PageDown");
  await eventually(
    async () => JSON.parse(await localValue()).anchor,
  ).not.toContain("Paragraph 7.");
});

test("nearby anchors stay local and a late sync waits until the next visit", async ({
  page,
}) => {
  const { open, back, at, undo, update, localValue } = await visit(page, {
    local: 0.1,
    remote: 0.65,
    number: 8,
  });
  await at(7);
  await expect(undo).toHaveCount(0);
  await update();
  const pull = page.waitForResponse((r) =>
    r.url().includes("arctic-reading/sync/v3/pull"),
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await pull;
  await at(7);
  await back();
  await open();
  await at(42);
  await expect(undo).toBeVisible();
  await page
    .locator(".study-sheet .prose p")
    .nth(34)
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 64));
  await at(35);
  await back();
  await expect(undo).toHaveCount(0);
  await eventually(async () => JSON.parse(await localValue()).anchor).toContain(
    "Paragraph 35.",
  );
});

for (const edge of [0.02, 0.98]) {
  test("no return to an inactive checkpoint at " + edge, async ({ page }) => {
    const { at, undo } = await visit(page, { local: edge });
    await at(28);
    await expect(undo).toHaveCount(0);
  });
}

test("legacy images count towards a screen before loading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 430 });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://images.example/ice", async (route) => {
    await pending;
    await route.abort();
  });
  const { at, undo } = await visit(page, {
    number: 8,
    insert: '<figure><img src="https://images.example/ice" alt="Ice"></figure>',
  });
  try {
    await at(8);
    await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
    await expect(undo).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator(".pending-figure")).toHaveCount(0);
  await at(8);
  await expect(page.locator(".study-bar")).toHaveCSS("opacity", "0");
});

test("a far future checkpoint cannot displace a real visit", async ({
  page,
}) => {
  const { at, undo } = await visit(page, { skew: 86_400_000 });
  await at(7);
  await expect(undo).toHaveCount(0);
});
