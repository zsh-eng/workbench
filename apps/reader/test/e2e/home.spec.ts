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
      ].map(
        (init) =>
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

test("a line dragged across is marked in the chosen ink, over other marks, and a reload brings back the first two", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  // Part of a word is marked as the whole word.
  await dragAcross(page, "Grecian literature, as to her marb");
  const first = page.locator(`${PAGE} mark[data-highlight-id="visit-1"]`);
  await expect(first).toHaveText("Grecian literature, as to her marbles");
  await expect(first).toHaveAttribute("data-color", "yellow");
  await expect(page.locator(`${PAGE} [data-pen-id="visit-1"]`)).toHaveCount(1);
  expect(
    await page.evaluate(() => document.getSelection()?.isCollapsed ?? true),
  ).toBe(true);
  // No menu: the line under the page offers the inks and the way in.
  await expect(page.getByRole("menu")).toHaveCount(0);
  const inks = page.getByRole("group", { name: "Ink for the next mark" });
  await expect(
    inks.getByRole("button", { name: "Yellow", pressed: true }),
  ).toBeVisible();
  await expect(page.getByText("Your own books keep them.")).toBeVisible();
  await inks.getByRole("button", { name: "Green" }).click();
  await expect(
    inks.getByRole("button", { name: "Green", pressed: true }),
  ).toBeVisible();

  // Over the first mark, the new ink shows where it was laid.
  await dragAcross(page, "modern man’s speech. Two thousand");
  // It runs over the first mark's end and on: one mark in two runs.
  const over = page.locator(`${PAGE} mark[data-highlight-id="visit-2"]`);
  await expect(over).toHaveText(["modern man’s speech.", " Two thousand"]);
  for (const run of await over.all())
    await expect(run).toHaveAttribute("data-color", "green");
  await expect(
    page.locator(`${PAGE} mark[data-highlight-id="first"]`),
  ).toHaveText("The symbol of an ancient man’s thought becomes a ");

  // The marks are kept for the visit only.
  await page.reload();
  await expect(page.locator(`${PAGE} mark[data-highlight-id]`)).toHaveCount(2);
  await expect(
    page.locator(`${PAGE} mark[data-highlight-id="first"]`),
  ).toHaveText(FIRST);
  await expect(page.getByText("This page is live.")).toBeVisible();

  // A drag that starts above the page is not a mark, and its selection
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
  await expect(
    page.locator(`${PAGE} mark[data-highlight-id^="visit-"]`),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => document.getSelection()?.toString() ?? ""),
  ).toContain("modern man");
});

test("with reduced motion, a new mark is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", HOME)).toBeVisible();
  await dragAcross(page, "the oldest and the best");
  const stroke = page.locator(`${PAGE} [data-pen-id="visit-1"]`);
  await expect(stroke).toHaveCount(1);
  expect(
    await stroke.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test("a touch selection is marked once it stands still, and the page fits the phone", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", HOME)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // Press and hold selects a word while the finger is down; the browser's
    // own selection is set as a hold sets it. The finger lifts, or, as when
    // iOS takes a handle's drag over, the page hears no end of the touch.
    // Returns whether the mark was there at once.
    const hold = async (wordText: string, mark: string, lift: boolean) => {
      const { from } = await boxesOf(page, wordText);
      return page.evaluate(
        async ({ x, y, wordText, made, lift }) => {
          document.dispatchEvent(new TouchEvent("touchstart"));
          const caret = document.caretRangeFromPoint(x, y)!;
          const word = document.createRange();
          const node = caret.startContainer;
          const text = node.textContent ?? "";
          const start = text.lastIndexOf(" ", caret.startOffset) + 1;
          word.setStart(node, start);
          word.setEnd(node, start + wordText.length);
          document.getSelection()!.removeAllRanges();
          document.getSelection()!.addRange(word);
          // The selection's own event comes while the finger is down.
          await new Promise((resolve) => setTimeout(resolve));
          if (lift) document.dispatchEvent(new TouchEvent("touchend"));
          // Not at once: the handles could still move. A tenth of a second
          // is well inside the wait, and time enough for a render.
          await new Promise((resolve) => setTimeout(resolve, 100));
          return document.querySelector(made) !== null;
        },
        { x: from.x + 2, y: from.y, wordText, made: mark, lift },
      );
    };

    const first = `${PAGE} mark[data-highlight-id="visit-1"]`;
    expect(await hold("cottage", first, true)).toBe(false);
    await expect(page.locator(first)).toHaveText("cottage");

    const second = `${PAGE} mark[data-highlight-id="visit-2"]`;
    expect(await hold("shelves", second, false)).toBe(false);
    await expect(page.locator(second)).toHaveText("shelves");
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
