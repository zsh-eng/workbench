import type { Page } from "@playwright/test";
import {
  expect,
  landArrival,
  SAMPLE_BOOK_TITLE,
  SAMPLE_EPUB_PATH,
  test,
  waitForArrival,
} from "./helpers/fixtures";

const HOME = { name: "A reader for the books you own.", level: 1 } as const;
const PAGE = 'section[aria-label^="A page of Walden"]';
const FIRST =
  "The symbol of an ancient man’s thought becomes a modern man’s speech.";

/** The words' first and last boxes in the live page, in viewport px. */
async function boxesOf(page: Page, words: string) {
  const boxes = await page.evaluate(
    ({ selector, words }) => {
      const passage = document.querySelector(`${selector} [data-live-passage]`);
      if (!passage) return null;
      const text = passage.textContent ?? "";
      const start = text.indexOf(words);
      if (start < 0) return null;
      const range = document.createRange();
      const walker = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
      let offset = 0;
      let started = false;
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const length = node.textContent?.length ?? 0;
        if (!started && offset + length > start) {
          range.setStart(node, start - offset);
          started = true;
        }
        if (started && offset + length >= start + words.length) {
          range.setEnd(node, start + words.length - offset);
          break;
        }
        offset += length;
      }
      // A click below, on an ink, may have scrolled the line out of view.
      range.startContainer.parentElement!.scrollIntoView({ block: "center" });
      const rects = [...range.getClientRects()].filter((r) => r.width > 1);
      const first = rects[0]!;
      const last = rects[rects.length - 1]!;
      return {
        from: { x: first.left + 1, y: first.top + first.height / 2 },
        to: { x: last.right - 1, y: last.top + last.height / 2 },
      };
    },
    { selector: PAGE, words },
  );
  if (!boxes) throw new Error(`The page has no "${words}"`);
  return boxes;
}

/** Drags across the words with the mouse and lets go, as a visitor marks a line. */
async function dragAcross(page: Page, words: string) {
  const { from, to } = await boxesOf(page, words);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test("a new visitor meets the home page at the Library's address, with two marks drawn", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Open a book" })).toBeVisible();
  const marks = page.locator(`${PAGE} mark[data-highlight-id]`);
  await expect(marks).toHaveText([
    FIRST,
    "Books are the treasured wealth of the world and the fit inheritance of generations and nations.",
  ]);
  // Reader's pen draws them; the marks' own fill is clear.
  await expect(page.locator(`${PAGE} [data-marker-ready]`)).toHaveCount(1);
  for (const id of ["first", "second"])
    expect(
      await page.locator(`${PAGE} [data-pen-id="${id}"]`).count(),
    ).toBeGreaterThan(1);
  await expect(page.getByText("This page is live.")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  // The Library's keys (type to search, /, Cmd-F) are not the home page's:
  // the browser's own find and keys stay the visitor's.
  expect(
    await page.evaluate(() =>
      [
        { key: "f", metaKey: true },
        { key: "f", ctrlKey: true },
        { key: "/" },
        { key: "w" },
      ].map((init) =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            ...init,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
    ),
  ).toEqual([true, true, true, true]);
});

test("a visitor with a book meets the Library", async ({
  page,
  localBook: _localBook,
}) => {
  await page.reload();
  await expect(
    page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }),
  ).toBeVisible();
  await expect(page.getByRole("heading", HOME)).toHaveCount(0);
});

test.describe("signed in", () => {
  test.use({ signedIn: true });

  test("with no books, the Library is empty, and a remembered account never shows the home page", async ({
    page,
  }) => {
    await page.goto("/");
    const choose = page.getByRole("button", {
      name: "Choose EPUB files",
      exact: true,
    });
    await expect(choose).toBeVisible();
    // This device now remembers the account: the next load decides at once.
    await page.addInitScript(() => {
      const seen = { home: false };
      (window as { homeSeen?: typeof seen }).homeSeen = seen;
      new MutationObserver(() => {
        if (document.querySelector("h1")?.textContent?.startsWith("A reader"))
          seen.home = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(choose).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as { homeSeen?: { home: boolean } }).homeSeen?.home,
      ),
    ).toBe(false);
  });
});

const TOOLS = { name: "Highlight colors" } as const;
const CAPTION = "This page is live. Select some words to mark them.";

test("a selection is marked in the ink chosen in the reader's tools; a mark opens them to change or remove it; a reload brings back the first two", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  await expect(page.getByText(CAPTION, { exact: true })).toBeVisible();
  const tools = page.getByRole("group", TOOLS);
  await expect(tools).toHaveCount(0);

  // Select, then choose: part of a word is marked as the whole word.
  await dragAcross(page, "Grecian literature, as to her marb");
  await expect(tools).toBeVisible();
  // Each ink is a target 36 px square.
  const ink = (await tools
    .getByRole("button", { name: "Highlight with green" })
    .boundingBox())!;
  expect([Math.round(ink.width), Math.round(ink.height)]).toEqual([36, 36]);
  // The tools keep to the passage as the page scrolls.
  const before = (await tools.boundingBox())!;
  const scrolled = await page.evaluate(() => {
    const from = window.scrollY;
    window.scrollBy(0, 40);
    return window.scrollY - from;
  });
  expect(scrolled).toBeGreaterThan(0);
  await expect
    .poll(async () => (await tools.boundingBox())!.y)
    .toBeCloseTo(before.y - scrolled, 0);
  const made = page.locator(`${PAGE} mark[data-highlight-id="visit-1"]`);
  await expect(made).toHaveCount(0);
  // A second press as the tools go makes no second mark.
  await tools.getByRole("button", { name: "Highlight with green" }).dblclick();
  await expect(made).toHaveText("Grecian literature, as to her marbles");
  await expect(made).toHaveAttribute("data-color", "green");
  await expect(page.locator(`${PAGE} [data-pen-id="visit-1"]`)).toHaveCount(1);
  await expect(tools).toHaveCount(0);
  await expect(page.locator(`${PAGE} mark[data-highlight-id]`)).toHaveCount(3);
  expect(
    await page.evaluate(() => document.getSelection()?.isCollapsed ?? true),
  ).toBe(true);
  // After the first mark, the line under the page is the way in.
  await expect(page.getByText("Your own books keep them.")).toBeVisible();
  await expect(page.getByText(CAPTION, { exact: true })).toHaveCount(0);

  // Escape, or a click away, puts the tools away and marks nothing.
  await dragAcross(page, "the oldest and the best");
  await expect(tools).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toHaveCount(0);
  await dragAcross(page, "celestial atmosphere");
  await expect(tools).toBeVisible();
  await page.getByRole("heading", HOME).click();
  await expect(tools).toHaveCount(0);
  // A click inside the selection ends it, and the tools do not come back.
  await dragAcross(page, "serene and celestial");
  await expect(tools).toBeVisible();
  const { from } = await boxesOf(page, "serene and celestial");
  await page.mouse.click(from.x + 12, from.y);
  await expect(tools).toHaveCount(0);
  expect(
    await page.evaluate(() => document.getSelection()?.isCollapsed ?? true),
  ).toBe(true);
  await expect(
    page.locator(`${PAGE} mark[data-highlight-id="visit-2"]`),
  ).toHaveCount(0);

  // Over the first mark, the new ink shows where it was laid: one mark in
  // two runs.
  await dragAcross(page, "modern man’s speech. Two thousand");
  await tools.getByRole("button", { name: "Highlight with blue" }).click();
  await expect(tools).toHaveCount(0);
  const over = page.locator(`${PAGE} mark[data-highlight-id="visit-2"]`);
  await expect(over).toHaveText(["modern man’s speech.", " Two thousand"]);
  for (const run of await over.all())
    await expect(run).toHaveAttribute("data-color", "blue");
  const first = page.locator(`${PAGE} mark[data-highlight-id="first"]`);
  await expect(first).toHaveText(
    "The symbol of an ancient man’s thought becomes a ",
  );

  // A mark opens the tools with its ink: another ink changes it, the same
  // ink again removes it.
  await first.click();
  await expect(tools).toBeVisible();
  const remove = tools.getByRole("button", { name: "Delete highlight" });
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  await expect(remove).toHaveAttribute("title", "Delete highlight");
  await tools.getByRole("button", { name: "Highlight with magenta" }).click();
  await expect(first).toHaveAttribute("data-color", "magenta");
  await expect(tools).toBeVisible();
  await remove.click();
  await expect(first).toHaveCount(0);
  await expect(tools).toHaveCount(0);

  // The marks are kept for the visit only.
  await page.reload();
  await expect(page.locator(`${PAGE} mark[data-highlight-id]`)).toHaveCount(2);
  await expect(first).toHaveText(FIRST);
  await expect(first).toHaveAttribute("data-color", "yellow");
  await expect(page.getByText(CAPTION, { exact: true })).toBeVisible();

  // A drag that starts above the page opens no tools, and its selection
  // stays the visitor's.
  const { to } = await boxesOf(page, "modern man’s speech.");
  const head = (await page
    .locator(PAGE)
    .getByText("Walden", { exact: true })
    .boundingBox())!;
  await page.mouse.move(head.x + 2, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  // A short wait: tools, once wanted, would load and show in this time.
  await page.waitForTimeout(500);
  await expect(tools).toHaveCount(0);
  expect(
    await page.evaluate(() => document.getSelection()?.toString() ?? ""),
  ).toContain("modern man");
});

test("a selection made longer with the keyboard is marked from the keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  await dragAcross(page, "the oldest");
  const tools = page.getByRole("group", TOOLS);
  await expect(tools).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toHaveCount(0);
  // Shift alone moves no selection, and opens no tools.
  await page.keyboard.press("Shift");
  await page.waitForTimeout(300);
  await expect(tools).toHaveCount(0);
  // Shift and the arrows make it longer; letting Shift go places the tools
  // on the new selection.
  await page.keyboard.down("Shift");
  for (let step = 0; step < 8; step++) await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Shift");
  await expect(tools).toBeVisible();
  const centre = await page.evaluate(() => {
    const box = document.getSelection()!.getRangeAt(0).getBoundingClientRect();
    return box.left + box.width / 2;
  });
  await expect
    .poll(async () => {
      const box = (await tools.boundingBox())!;
      return Math.abs(box.x + box.width / 2 - centre);
    })
    .toBeLessThan(24);
  // The tools come next in the page's order.
  await page.keyboard.press("Tab");
  const yellow = tools.getByRole("button", { name: "Highlight with yellow" });
  await expect(yellow).toBeFocused();
  // The focus ring shows.
  expect(
    await yellow.evaluate((button) => getComputedStyle(button).outlineStyle),
  ).toBe("solid");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const made = page.locator(`${PAGE} mark[data-highlight-id="visit-1"]`);
  await expect(made).toHaveText("the oldest and the");
  await expect(made).toHaveAttribute("data-color", "green");
  // Focus goes back to the page, not to the top of the document.
  await expect(tools).toHaveCount(0);
  await expect(page.locator(`${PAGE} [data-live-passage]`)).toBeFocused();
});

test("an existing mark opens its tools from the keyboard, changes ink, and can be removed", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  const first = page.locator(`${PAGE} mark[data-highlight-id="first"]`);
  const tools = page.getByRole("group", TOOLS);

  // Focus the first mark and open its tools with Enter.
  await first.focus();
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tools).toBeVisible();
  await expect(first).toHaveAttribute("aria-expanded", "true");

  // Tab jumps straight to the ink tools (skipping the second mark).
  await page.keyboard.press("Tab");
  await expect(
    tools.getByRole("button", { name: "Delete highlight" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("data-color", "green");

  // Escape closes the tools and puts focus back on the mark.
  await page.keyboard.press("Escape");
  await expect(tools).toHaveCount(0);
  await expect(first).toBeFocused();

  // Space opens the tools again; activating the active ink removes the mark
  // and returns focus to the passage.
  await page.keyboard.press("Space");
  await expect(tools).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    tools.getByRole("button", { name: "Delete highlight" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(first).toHaveCount(0);
  await expect(tools).toHaveCount(0);
  await expect(page.locator(`${PAGE} [data-live-passage]`)).toBeFocused();
});

test("with reduced motion, a new mark is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  await dragAcross(page, "the oldest and the best");
  await page
    .getByRole("group", TOOLS)
    .getByRole("button", { name: "Highlight with yellow" })
    .click();
  const stroke = page.locator(`${PAGE} [data-pen-id="visit-1"]`);
  await expect(stroke).toHaveCount(1);
  expect(
    await stroke.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
});

/** Selects the words as a finger does: a press and hold, then the handles.
 * The browser's own selection is set as they set it. Chromium has no touch
 * selection handles; the iPhone simulator checks the real ones. */
async function touchSelect(page: Page, words: string) {
  const { from, to } = await boxesOf(page, words);
  await page.evaluate(
    ({ from, to }) => {
      document.dispatchEvent(
        new PointerEvent("pointerdown", {
          pointerType: "touch",
          bubbles: true,
        }),
      );
      const start = document.caretRangeFromPoint(from.x, from.y)!;
      const end = document.caretRangeFromPoint(to.x, to.y)!;
      const range = document.createRange();
      range.setStart(start.startContainer, start.startOffset);
      range.setEnd(end.startContainer, end.startOffset);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    },
    { from, to },
  );
}

test.describe("on a touch tablet", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

  test("a touch selection on a wide window shows the inks at the foot of the screen, as on a phone", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", HOME)).toBeVisible();
    const tools = page.getByRole("group", TOOLS);
    await touchSelect(page, "shelves of every cottage");
    await expect(tools).toBeVisible();
    // Not beside the passage, where the system's menu and handles are.
    const box = (await tools.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(768 - 80);
    await expect(
      tools.getByRole("button", { name: "Highlight with blue" }),
    ).toHaveCSS("width", "40px");
    await tools.getByRole("button", { name: "Highlight with blue" }).tap();
    const made = page.locator(`${PAGE} mark[data-highlight-id="visit-1"]`);
    await expect(made).toHaveText("shelves of every cottage");
    await expect(tools).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("a touch selection shows the inks at the foot of the screen; a tap on a mark opens them; the page fits the phone", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", HOME)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await expect(page.getByText(CAPTION, { exact: true })).toBeVisible();
    const tools = page.getByRole("group", TOOLS);

    // The inks show while the selection is there, and mark nothing alone.
    await touchSelect(page, "cottage");
    await expect(tools).toBeVisible();
    const box = (await tools.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(844 - 80);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const made = page.locator(`${PAGE} mark[data-highlight-id="visit-1"]`);
    await expect(made).toHaveCount(0);
    // A finger on its way to a handle keeps the inks: the system takes the
    // touch, and the selection stays.
    const passage = page.locator(`${PAGE} [data-live-passage]`);
    for (const type of ["pointerdown", "pointercancel"])
      await passage.dispatchEvent(type, { pointerType: "touch" });
    // A short wait: the inks would take this long to go.
    await page.waitForTimeout(500);
    await expect(tools).toHaveCount(1);
    await expect(made).toHaveCount(0);
    // The selection goes, and the inks with it.
    await page.evaluate(() => document.getSelection()!.removeAllRanges());
    await expect(tools).toHaveCount(0);

    // An ink, tapped, marks the selection; the selection stays until then.
    await touchSelect(page, "shelves of every cottage");
    await tools.getByRole("button", { name: "Highlight with blue" }).tap();
    await expect(made).toHaveText("shelves of every cottage");
    await expect(made).toHaveAttribute("data-color", "blue");
    await expect(tools).toHaveCount(0);

    // A mark, tapped, opens the inks with its own; the same ink removes it.
    const first = page.locator(`${PAGE} mark[data-highlight-id="first"]`);
    await first.tap();
    await expect(tools).toBeVisible();
    // A tap away puts them away.
    await page.getByRole("heading", HOME).tap();
    await expect(tools).toHaveCount(0);
    await first.tap();
    await expect(tools).toBeVisible();
    const remove = tools.getByRole("button", { name: "Remove highlight" });
    await expect(remove).toHaveAttribute("aria-pressed", "true");
    await remove.tap();
    await expect(first).toHaveCount(0);
    await expect(tools).toHaveCount(0);
  });
});

test("Open a book chooses an EPUB, and the book arrives in the Library", async ({
  page,
}) => {
  await page.goto("/");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Open a book", exact: true }).click(),
  ]);
  await chooser.setFiles(SAMPLE_EPUB_PATH);
  await landArrival(page, await waitForArrival(page));
  await expect(
    page.getByRole("heading", { name: SAMPLE_BOOK_TITLE }),
  ).toBeVisible();
  await expect(page.getByRole("heading", HOME)).toHaveCount(0);
});

test("a sign-in that cannot start leaves the home page as it was; one that leaves comes back to the Library", async ({
  page,
}) => {
  // The session check answers only when the test lets it.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/auth/get-session", async (route) => {
    await answered;
    await route.fulfill({ json: null });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  const signIn = page.getByRole("button", { name: "Sign in" }).first();

  await page.route("**/api/auth/sign-in/social", (route) => route.abort());
  await signIn.click();
  await expect(page.getByText("Couldn’t sign in with Google.")).toBeVisible();
  await expect(signIn).toBeEnabled();
  // Nothing waits for a return that cannot come.
  await page.reload();
  await expect(page.getByRole("heading", HOME)).toBeVisible();

  // As the server answers: the client goes itself when it asks to.
  await page.unroute("**/api/auth/sign-in/social");
  await page.route("**/api/auth/sign-in/social", (route) =>
    route.fulfill({
      json: {
        url: "/?from-provider",
        redirect: !route.request().postDataJSON()?.disableRedirect,
      },
    }),
  );
  await signIn.click();
  await page.waitForURL(/\?from-provider$/);
  // Back from the provider, the Library waits for the session check.
  await expect(page.getByText("Your library is empty")).toBeVisible();
  await expect(page.getByRole("heading", HOME)).toHaveCount(0);
  // No session after all: the visitor is home again.
  answer();
  await expect(page.getByRole("heading", HOME)).toBeVisible();
});
