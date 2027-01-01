import { expect, test, type Page } from "@playwright/test";
import { addText, article, paragraphs, phone, signUp, sorted } from "./phone";

// A new device: the phone's first upload sent every article/ record, then
// every library/ record, then every tags/ record, each family sorted by key.
// 300 links make two pull pages, the second with the rest of library/.
const links = Array.from({ length: 300 }, (_, index) =>
  article(`https://example.com/floe/${index}`, {
    title: `Floe ${index}`,
    savedAt: Date.UTC(2026, 9, 1) + index * 60_000,
  }),
);
const newest = links.at(-1)!;
const byKey = (records: { key: string; value: string }[]) =>
  records.sort((a, b) => (a.key < b.key ? -1 : 1));

test.beforeEach(async ({ context }) => {
  await signUp(context);
  const records = links.flatMap((link) => link.records);
  const ordered = ["article/", "library/", "tags/"].flatMap((family) =>
    byKey(records.filter((record) => record.key.startsWith(family))),
  );
  for (let start = 0; start < ordered.length; start += 450)
    await phone(context.request).push(ordered.slice(start, start + 450));
  await addText(context.request, newest, paragraphs(400));
  await phone(context.request, "arctic-annotations").push([
    {
      key: "annotation/5E0C2D7A-6B4F-4C1D-9E8A-0F1B2C3D4E5F",
      value: sorted({
        articleURL: newest.url,
        colour: "sage",
        createdAt: 815_000_000,
        id: "5E0C2D7A-6B4F-4C1D-9E8A-0F1B2C3D4E5F",
        isHighlighted: true,
        note: "",
        quote: {
          exact: "Paragraph 3. Sea ice forms",
          prefix: "",
          suffix: "",
          start: 0,
        },
        updatedAt: 815_000_000,
      }),
    },
  ]);
});

test("a new device shows its library once, in order, then its texts and highlights", async ({
  page,
}) => {
  // What the first frame with real cards showed: the count and the top card.
  await page.addInitScript(() => {
    const seen = { count: "", top: "" };
    (window as { __first?: typeof seen }).__first = seen;
    const look = () => {
      const top = document.querySelector(".shelf-row strong");
      if (top) {
        seen.top = top.textContent ?? "";
        seen.count =
          document.querySelector(".shelf-main .shelf-heading > span")
            ?.textContent ?? "";
      } else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "OPTIONS")
      requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await page.goto("/library");
  await expect(
    page.locator(".shelf-main .swipe-track[data-id]").first(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as { __first?: { count: string; top: string } }).__first,
    ),
  ).toMatchObject({ count: "300", top: "Floe 299" });

  // Texts and highlights arrive after the links.
  await expect(
    page.locator(".shelf-row", { hasText: "Floe 299" }).locator("small"),
  ).toContainText("min");
  await page.getByRole("button", { name: "View, Inbox" }).click();
  await page.locator(".shelf-view-menu").getByText("Highlights").click();
  await expect(page.getByText("Paragraph 3. Sea ice forms")).toBeVisible();

  // The account check brought the links' scope, and nothing was pushed.
  expect(requests).not.toContain("GET /api/apps/arctic/sync/v3/state");
  expect(requests.filter((line) => line.endsWith("/sync/v3/push"))).toEqual([]);
});

/** Holds the links' pull until `release`, so the restore island shows. */
async function holdLinks(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "**/api/apps/arctic/sync/v3/pull-stream**",
    async (route) => {
      await held;
      await route.continue();
    },
  );
  return release;
}

test("on a phone, the restore island says what it waits for, and folds into the Arctic mark", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await holdLinks(page);
  await page.goto("/library");
  const island = page.locator("h1 .ba-island-slot");
  await expect(island.getByRole("status")).toHaveText("Getting your library…");
  await expect(page.locator(".ba-island")).toHaveText("Getting your library");
  await expect(page.locator(".shelf-restoring")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  const paste = page.locator(".quick-paste");
  await expect(paste).toBeDisabled();
  const before = await paste.boundingBox();
  // The document paste shortcut must also leave the link alone until the
  // shelf knows this article already exists on the phone.
  const intercepted = await page.evaluate((url) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", url);
    const event = new ClipboardEvent("paste", {
      clipboardData,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }, newest.url);
  expect(intercepted).toBe(false);
  const search = page.getByRole("searchbox");
  await search.fill(newest.url);
  await expect(page.getByRole("button", { name: "Save link" })).toHaveCount(0);
  await search.press("Escape");
  await context.setOffline(true);
  await expect(page.locator(".ba-island")).toHaveText(
    "Waiting for a connection",
  );
  await expect(island.getByRole("status")).toHaveText(
    "Getting your library… Waiting for a connection.",
  );
  await context.setOffline(false);
  // Its fold lasts 0.32 s: the page notes where it goes.
  const fold = page.evaluate(
    () =>
      new Promise<{ dx: number; dy: number }>((resolve) =>
        new MutationObserver((_, observer) => {
          const pill = document.querySelector<HTMLElement>(
            ".ba-island[data-fold]",
          );
          if (!pill) return;
          observer.disconnect();
          resolve({
            dx: parseFloat(pill.style.getPropertyValue("--ba-island-dx")),
            dy: parseFloat(pill.style.getPropertyValue("--ba-island-dy")),
          });
        }).observe(document.body, { attributes: true, subtree: true }),
      ),
  );
  release();
  await expect(
    page.locator(".shelf-main .swipe-track[data-id]").first(),
  ).toBeVisible();
  await expect(island.getByRole("status")).toHaveText("Library ready");
  await expect(paste).toBeEnabled();
  await expect(page.locator(".shelf-row strong").first()).toHaveText(
    "Floe 299",
  );
  expect(await paste.boundingBox()).toEqual(before);
  expect((await fold).dx).toBeLessThan(-100);
  await expect(island).toHaveAttribute("data-island", "rest");
});

test("with room, the restore island folds away by the Arctic mark", async ({
  page,
}) => {
  const release = await holdLinks(page);
  await page.goto("/library");
  const island = page.locator("h1 .ba-island-slot");
  await expect(island.getByRole("status")).toHaveText("Getting your library…");
  release();
  await expect(island.getByRole("status")).toHaveText("Library ready");
  await expect(island).toHaveAttribute("data-island", "rest");
  await expect(page.locator(".shelf-main .shelf-heading > span")).toHaveText(
    "300",
  );
});

function underIsland(page: Page) {
  return page.evaluate(() => {
    const open = document.querySelector(".ba-island[data-settled]");
    if (!open) return null;
    const island = open.getBoundingClientRect();
    const bars = document.querySelectorAll(".shelf-study header, .shelf-tabs");
    const covered = [...bars]
      .flatMap((bar) => [...bar.querySelectorAll("a, button, input")])
      .filter((control) => {
        const box = control.getBoundingClientRect();
        return (
          box.width > 0 &&
          control.checkVisibility({ opacityProperty: true }) &&
          box.left < island.right &&
          box.right > island.left &&
          box.top < island.bottom &&
          box.bottom > island.top
        );
      })
      .map(
        (control) => control.getAttribute("aria-label") ?? control.textContent,
      );
    const centre = island.left + island.width / 2;
    return {
      covered,
      offCentre: Math.round(
        Math.abs(centre - document.documentElement.clientWidth / 2),
      ),
    };
  });
}

test("at every width, the restore island floats at the top centre, below the bars that hold it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const release = await holdLinks(page);
  await page.goto("/library");
  try {
    for (const width of [320, 390, 600, 768, 960, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(() => underIsland(page))
        .toEqual({ covered: [], offCentre: 0 });
    }
  } finally {
    release();
  }
});
