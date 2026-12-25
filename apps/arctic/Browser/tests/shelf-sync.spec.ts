import { expect, test } from "@playwright/test";
import {
  article,
  signUp,
  phone,
  addText,
  paragraphs,
  eventually,
} from "./phone";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test("queue, conflicting moves, offline DNF and progress travel between two browser stores", async ({
  browser,
  page,
  context,
  baseURL,
}, info) => {
  await signUp(context);
  const first = article("https://example.com/at-sea", {
    title: "The open sea",
  });
  const second = article("https://example.com/paper", {
    title: "Notes on paper",
  });
  const library = phone(context.request);
  const journal = phone(context.request, "arctic-reading");
  await library.push([...first.records, ...second.records]);
  for (const item of [first, second])
    await addText(context.request, item, paragraphs(80));
  await page.goto("/library");
  await expect(page.locator(".card[data-copy]")).toHaveCount(2);
  await page.getByRole("link", { name: "Reading shelf" }).click();
  for (const name of ["The open sea", "Notes on paper"])
    await page.getByRole("button", { name: "Add to queue: " + name }).click();
  await page.getByRole("button", { name: "Queue 2" }).click();
  await page.getByRole("button", { name: "Reorder The open sea" }).click();
  await page.getByRole("button", { name: "Move down The open sea" }).click();
  await expect(page.locator(".shelf-queue li strong")).toHaveText([
    "Notes on paper",
    "The open sea",
  ]);
  await page.locator(".shelf-queue .shelf-link").last().click();
  await page
    .locator(".prose p")
    .nth(24)
    .evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 64));
  await eventually(async () =>
    [...(await journal.records()).values()].some(
      (r) =>
        r.key.startsWith("session/position/") &&
        r.value.includes("Paragraph 25."),
    ),
  ).toBe(true);
  const other = await browser.newContext({
    baseURL,
    viewport: { width: 1220, height: 840 },
    storageState: { cookies: await context.cookies(), origins: [] },
  });
  try {
    const desktop = await other.newPage();
    // Cold link. The library, text copies and reading journal arrive independently.
    await desktop.goto("/shelf/?article=" + first.id);
    await eventually(() =>
      desktop
        .locator(".prose p")
        .nth(24)
        .evaluate((n) => Math.abs(n.getBoundingClientRect().top - 64)),
    ).toBeLessThan(3);
    // Tap the visible prose without centering the paragraph in the viewport.
    const bar = desktop.locator(".study-bar");
    await expect(bar).toHaveCSS("opacity", "0");
    await desktop.mouse.click(420, 220);
    await expect(bar).toHaveCSS("translate", "none");
    await desktop.getByRole("button", { name: "Back to library" }).click();
    const queue = desktop.locator(".shelf-queue li strong");
    await expect(queue).toHaveText(["Notes on paper", "The open sea"]);
    await expect(desktop.locator(".shelf-resume")).toContainText(
      "Paragraph 25.",
    );
    await desktop.screenshot({ path: info.outputPath("synced-shelf.png") });
    await desktop.locator(".shelf-resume").click();
    await eventually(() =>
      desktop
        .locator(".prose p")
        .nth(24)
        .evaluate((n) => Math.abs(n.getBoundingClientRect().top - 64)),
    ).toBeLessThan(3);
    await other.setOffline(true);
    await desktop.evaluate(() => scrollBy(0, -18));
    await desktop.getByRole("button", { name: "Article actions" }).click();
    await desktop.getByRole("button", { name: "Didn’t finish" }).click();
    await expect(queue).toHaveText(["Notes on paper"]);
    // Move the same article after the offline DNF on the other device.
    await page.evaluate(() => scrollBy(0, -18));
    await page.getByRole("button", { name: "Back to library" }).click();
    await page.getByRole("button", { name: "Reorder The open sea" }).click();
    await page.getByRole("button", { name: "Move up The open sea" }).click();
    await eventually(async () =>
      Number(
        JSON.parse(
          (await journal.records()).get("session/queue/" + first.id)!.value,
        ).rank,
      ),
    ).toBeLessThan(1);
    await other.setOffline(false);
    const archived = async () =>
      JSON.parse((await library.records()).get("library/" + first.id)!.value)
        .archived;
    await eventually(archived).toBe(true);
    await eventually(
      async () =>
        (await journal.records()).get("session/decision/" + first.id)?.value,
    ).toContain("dnf");
    await page.goto("/shelf/");
    await page.getByRole("button", { name: "View, Inbox" }).click();
    await expect(
      page.getByRole("button", { name: "Didn’t finish" }),
    ).toContainText("1");
    await page.getByRole("button", { name: "Didn’t finish" }).click();
    await expect(page.locator(".shelf-row")).toContainText("The open sea");
    await expect(page.getByRole("button", { name: "Queue 1" })).toBeVisible();
    await page
      .getByRole("button", { name: "Move to Inbox: The open sea" })
      .click();
    await eventually(archived).toBe(false);
    await desktop.reload();
    await expect(desktop.locator(".shelf-resume")).toContainText(
      "The open sea",
    );
    await expect(queue).toHaveText(["Notes on paper"]);
  } finally {
    await other.close();
  }
});

test("swipe reveals, reverses, cancels and commits only on release", async ({
  context,
  page,
}, info) => {
  await signUp(context);
  const titles = [
    "The last lighthouse keeper",
    "A history of the pencil",
    "Travels in the North",
    "The shape of a city",
    "Learning to look",
    "In the margins",
    "A walk along the river",
    "The lesser islands",
    "Bookbinding",
    "Leaves",
    "Letters home",
    "Winter light",
  ];
  await phone(context.request).push(
    titles.flatMap(
      (title, i) =>
        article("https://example.com/" + i, {
          title,
          savedAt: Date.now() - i * 60000,
        }).records,
    ),
  );
  await page.goto("/library");
  await expect(page.locator(".card[data-id]")).toHaveCount(titles.length);
  const client = await context.newCDPSession(page);
  const touch = async (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    x?: number,
    y?: number,
  ) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: y! }],
    });
  const row = page.locator(".swipe-track:visible").first();
  async function swipe(start: number, dx: number, dy = 0) {
    await expect(row).toBeVisible();
    const box = (await row.boundingBox())!;
    const y = box.y + box.height / 2;
    await touch("touchStart", start, y);
    for (let i = 1; i <= 8; i++)
      await touch("touchMove", start + (dx * i) / 8, y + (dy * i) / 8);
    return y;
  }
  // Inspect the actual outgoing snapshot. Checking the button's computed
  // opacity misses a fade on its parent view transition.
  async function expectOpaqueExit(commit: () => Promise<unknown>) {
    const observation = await page.evaluateHandle(() => {
      const result = { frames: [] as ComputedKeyframe[] };
      function started(event: AnimationEvent) {
        if (
          event.animationName !== "swipe-exit" ||
          !event.pseudoElement.startsWith("::view-transition-old(")
        )
          return;
        document.removeEventListener("animationstart", started);
        const animation = document
          .getAnimations()
          .find(
            (a) =>
              a instanceof CSSAnimation &&
              a.animationName === event.animationName,
          );
        if (animation?.effect instanceof KeyframeEffect)
          result.frames = animation.effect.getKeyframes();
      }
      document.addEventListener("animationstart", started);
      return result;
    });
    await commit();
    await expect
      .poll(() => observation.evaluate(({ frames }) => frames.length))
      .toBeGreaterThan(0);
    const { frames } = await observation.jsonValue();
    expect(frames.every((frame) => Number(frame.opacity ?? 1) === 1)).toBe(
      true,
    );
    await observation.dispose();
  }
  async function fullWidth() {
    await expect(row).toBeVisible();
    const box = (await row.boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.width).toBe(page.viewportSize()!.width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(box.width);
  }
  await fullWidth();
  await swipe(300, -75);
  await touch("touchEnd");
  await expect(row).toHaveAttribute("data-open", "-1");
  await expectOpaqueExit(() => row.locator(".swipe-action.archive").tap());
  await expect(page.locator(".card[data-id]")).toHaveCount(titles.length - 1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".card[data-id]")).toHaveCount(titles.length);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.effect instanceof KeyframeEffect &&
            a.effect.pseudoElement?.startsWith("::view-transition"),
        )
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  await swipe(76, 208);
  await expect(row).toHaveAttribute("data-armed", "");
  await touch("touchEnd");
  await expect(page.getByText("Added to queue", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Reading shelf" }).click();
  const queue = (n: number) =>
    page.getByRole("button", { name: "Queue " + n, exact: true });
  await expect(queue(1)).toBeVisible();
  await fullWidth();
  expect((await row.locator(".shelf-link").boundingBox())!.x).toBe(20);
  await swipe(76, 216);
  await touch("touchEnd");
  await expect(queue(0)).toBeVisible();
  await swipe(76, 66);
  await touch("touchEnd");
  await expect(row).toHaveAttribute("data-open", "1");
  await expect
    .poll(
      async () => (await row.locator(".swipe-action.queue").boundingBox())!.x,
    )
    .toBe(0);
  await row.locator(".swipe-action.queue").tap();
  await expect(queue(1)).toBeVisible();
  await swipe(300, -210);
  await expect(row).toHaveAttribute("data-armed", "");
  await touch("touchCancel");
  await expect(queue(1)).toBeVisible();
  const y = await swipe(300, -210);
  await touch("touchMove", 285, y);
  await touch("touchEnd");
  await expect(row).not.toHaveAttribute("data-open");
  await swipe(300, -75);
  await touch("touchEnd");
  await expect(row).toHaveAttribute("data-open", "-1");
  await expect(row.locator(".swipe-action.archive")).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("swipe.png"),
    animations: "disabled",
  });
  const archiveBox = (await row
    .locator(".swipe-action.archive")
    .boundingBox())!;
  expect(archiveBox.x + archiveBox.width).toBe(390);
  await page.keyboard.press("Escape");
  await expect(row).not.toHaveAttribute("data-open");
  await swipe(252, -190);
  await expect(row).toHaveAttribute("data-armed", "");
  await expect(queue(1)).toBeVisible();
  await expectOpaqueExit(() => touch("touchEnd"));
  await expect(queue(0)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(queue(1)).toBeVisible();
  await queue(1).tap();
  await fullWidth();
  await swipe(304, -209);
  await expect(row.locator(".swipe-action.archive")).toHaveText("Remove");
  await touch("touchEnd");
  await expect(page.locator(".shelf-queue li")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(page.locator(".shelf-queue li")).toHaveCount(1);
  await page.getByRole("button", { name: "Library", exact: true }).tap();
  await swipe(180, 8, -110);
  await touch("touchEnd");
  await eventually(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(queue(1)).toBeVisible();
});

test("an open phone queue picks up a reader edit from another device without reload", async ({
  browser,
  context,
  page,
  baseURL,
}, info) => {
  await signUp(context);
  const post = article("https://example.org/the-coast", {
    title: "The long way to the coast",
  });
  await phone(context.request).push(post.records);
  await addText(
    context.request,
    post,
    [
      "Every summer my father drove us to the sea. He always took the long way, following the river as far as the road would allow.",
      "I used to think he was afraid of the motorway. Years later I realised it was the only time he got to see the house where he grew up.",
      "There was a particular bend in the river where he would slow down, lean forward and look across the water.",
      "The house was a pale yellow, with one window that caught the light.",
    ]
      .map((p) => "<p>" + p + "</p>")
      .join(""),
  );
  await page.clock.install();
  await page.goto("/");
  const queue = page.locator(".shelf-queue li strong");
  await page.getByRole("button", { name: "Queue 0" }).tap();
  await expect(page.locator(".shelf-queue")).toBeVisible();
  const peer = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    storageState: { cookies: await context.cookies(), origins: [] },
  });
  try {
    const reader = await peer.newPage();
    await reader.goto("/?article=" + post.id);
    await reader.getByRole("button", { name: "Article actions" }).tap();
    await reader.getByRole("button", { name: "Add to queue" }).tap();
    const remove = reader.getByRole("button", { name: "Remove from queue" });
    await expect(remove).toContainText("#1");
    await reader.screenshot({
      path: info.outputPath("queue-menu.png"),
      animations: "disabled",
    });
    const key = "session/queue/" + post.id;
    const journal = phone(context.request, "arctic-reading");
    await eventually(
      async () => (await journal.records()).get(key)?.isDeleted,
    ).toBe(false);
    // Advance only the waiting device to its next foreground refresh.
    await page.clock.fastForward(30_000);
    await expect(queue).toHaveText(["The long way to the coast"]);
    await remove.tap();
    await eventually(async () => {
      const rec = (await journal.records()).get(key);
      return !rec || rec.isDeleted;
    }).toBe(true);
    await page.getByRole("button", { name: "Library", exact: true }).tap();
    await page.locator(".shelf-switch").tap();
    await expect(queue).toHaveCount(0);
    // The reader stays on the article while the other device queues it.
    await reader.keyboard.press("Escape");
    await page.locator(".shelf-switch").tap();
    await page
      .getByRole("button", { name: "Add to queue: The long way to the coast" })
      .tap();
    await eventually(
      async () => (await journal.records()).get(key)?.isDeleted,
    ).toBe(false);
    await reader.getByRole("button", { name: "Article actions" }).tap();
    await expect(remove).toContainText("#1");
  } finally {
    await peer.close();
  }
});
