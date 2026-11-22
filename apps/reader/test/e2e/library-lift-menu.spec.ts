import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, SAMPLE_EPUB_PATH, test } from "./helpers/fixtures";
import { touchAndHold } from "./helpers/library-books";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

const bookLink = (page: Page) =>
  page.getByRole("link", { name: /^Open Alice/ }).first();
const cover = (page: Page) => bookLink(page).locator("[data-lift-preview]");
const menu = (page: Page) => page.getByRole("menu", { name: /^Actions for/ });
const toast = (page: Page) => page.locator(".lift-toast");

/** Long-presses the book and waits for its menu to come to rest. */
async function openMenu(page: Page) {
  await touchAndHold(page, cover(page));
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(500);
  return menu(page);
}

test.describe("Library lift menu", () => {
  test("a long press lifts the book over the page, and a tap beside it puts it back", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    // The book is on this device, so the menu offers no download.
    await expect(opened.getByRole("menuitem")).toHaveText([
      "Open",
      "Remove book…",
    ]);
    await expect(opened.getByRole("menuitemradio")).toHaveText([
      "Want to read",
      "Reading",
      "Finished",
      "Did not finish",
    ]);
    await expect(
      opened.getByRole("menuitemradio", { name: "Want to read" }),
    ).toHaveAttribute("aria-checked", "true");

    // The copy is where the cover was; the cover waits under it.
    await expect(cover(page)).toBeHidden();
    const lifted = await page.locator(".lift-menu-preview").boundingBox();
    const panel = (await opened.boundingBox())!;
    expect(panel.y - (lifted!.y + lifted!.height)).toBeCloseTo(7, 0);
    expect(panel.y + panel.height).toBeLessThanOrEqual(844 - 10);

    await page.touchscreen.tap(300, 60);
    await expect(opened).toBeHidden();
    await expect(cover(page)).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test("a tap still opens the book, and a finger that moves opens nothing", async ({
    page,
    localBook,
  }) => {
    // A finger that moves is scrolling.
    const box = (await cover(page).boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          y === undefined ? [] : [{ x: box.x + box.width / 2, y, id: 1 }],
      });
    await touch("touchStart", box.y + 120);
    await touch("touchMove", box.y + 90);
    await page.waitForTimeout(500);
    await expect(menu(page)).toBeHidden();
    await touch("touchEnd");
    await client.detach();

    await bookLink(page).tap();
    await expect(page).toHaveURL(new RegExp(`/reader/${localBook.id}`));
  });

  test("an action answers with a toast as the menu starts to close", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    // Whether the menu is still there when the toast arrives.
    await page.evaluate(() => {
      (window as unknown as { liftHandover: Promise<boolean> }).liftHandover =
        new Promise((resolve) => {
          new MutationObserver((_, observer) => {
            if (!document.querySelector(".lift-toast")) return;
            observer.disconnect();
            resolve(document.querySelector("[data-lift-menu]") !== null);
          }).observe(document.body, { childList: true, subtree: true });
        });
    });
    await opened.getByRole("menuitemradio", { name: "Finished" }).tap();

    await expect(toast(page)).toHaveText("Changed Want to read to Finished.");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { liftHandover: Promise<boolean> })
            .liftHandover,
      ),
    ).toBe(true);
    await expect(opened).toBeHidden();
    await expect(cover(page)).toBeVisible();
    // The toast leaves by itself.
    await expect(toast(page)).toBeHidden({ timeout: 5000 });
  });

  test("a book that is only on the server offers its download", async ({
    page,
    localBook,
  }) => {
    const sourceFileId = await page.evaluate(async (bookId) => {
      const path = "/src/lib/sync-v2/db.ts";
      const { syncV2Db: db } = await import(path);
      const book = await db.books.get(bookId);
      await db.files.delete(book.sourceFileId);
      await db.bookFiles.where("bookId").equals(bookId).delete();
      await db.bookMaterializations.where("bookId").equals(bookId).delete();
      return book.sourceFileId as string;
    }, localBook.id);
    const bytes = await readFile(SAMPLE_EPUB_PATH);
    let requests = 0;
    await page.route(`**/api/files/${sourceFileId}`, async (route) => {
      requests += 1;
      await route.fulfill({ body: bytes, contentType: "application/epub+zip" });
    });
    await page.goto("/");

    const opened = await openMenu(page);
    await expect(opened.getByRole("menuitem")).toHaveText([
      "Open",
      "Download for offline",
      "Remove book…",
    ]);
    await opened.getByRole("menuitem", { name: "Download for offline" }).tap();
    await expect(opened).toBeHidden();
    await expect.poll(() => requests).toBe(1);

    // Once the book is here, the row goes.
    await expect(async () => {
      await page.keyboard.press("Escape");
      await expect(menu(page)).toBeHidden();
      await expect((await openMenu(page)).getByRole("menuitem")).toHaveText([
        "Open",
        "Remove book…",
      ]);
    }).toPass({ timeout: 20_000 });
  });

  test("a status from the menu moves the book to the Reading shelf", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Reading" }).tap();
    await expect(toast(page)).toHaveText("Changed Want to read to Reading.");
    await expect(opened).toBeHidden();

    const shelf = page.getByRole("region", { name: "Reading" });
    await expect(
      shelf.getByRole("link", { name: /^Open Alice/ }),
    ).toBeVisible();

    // The shelf's book has the same menu, with its new first row.
    await touchAndHold(page, shelf.locator("[data-lift-preview]"));
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole("menuitem").first()).toHaveText(
      "Continue reading",
    );
    await expect(
      menu(page).getByRole("menuitemradio", { name: "Reading" }),
    ).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
  });

  test("the finger that opened the menu slides to a row and lifts there", async ({
    page,
    localBook: _book,
  }) => {
    const finger = await touchAndHold(page, cover(page), { lift: false });
    await expect(menu(page)).toBeVisible();
    await page.waitForTimeout(500);
    const start = (await cover(page).boundingBox())!;
    const row = (await menu(page)
      .getByRole("menuitemradio", { name: "Finished" })
      .boundingBox())!;
    const to = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    await finger({ x: start.x + start.width / 2, y: (start.y + to.y) / 2 });
    await finger(to);
    const highlight = page.locator(".lift-menu-highlight");
    await expect(highlight).toHaveAttribute("data-on", "");
    const lit = (await highlight.boundingBox())!;
    expect(lit.y).toBeCloseTo(row.y, 0);

    await finger();
    await expect(toast(page)).toHaveText("Changed Want to read to Finished.");
    await expect(menu(page)).toBeHidden();
  });

  test("a finger that lifts where it pressed chooses nothing", async ({
    page,
    localBook: _book,
  }) => {
    // The press ends over the open menu or the lifted book; either way the
    // menu stays, with no row chosen.
    const opened = await openMenu(page);
    await page.waitForTimeout(400);
    await expect(opened).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test("Remove book… asks once the menu has gone", async ({
    page,
    localBook: _book,
  }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitem", { name: "Remove book…" }).tap();
    const dialog = page.getByRole("dialog", { name: "Remove book?" });
    await expect(dialog).toBeVisible();
    await expect(opened).toBeHidden();
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(dialog).toBeHidden();
    await expect(cover(page)).toBeVisible();
  });

  test("Open leaves for the reader", async ({ page, localBook }) => {
    const opened = await openMenu(page);
    await opened.getByRole("menuitem", { name: "Open" }).tap();
    await expect(page).toHaveURL(new RegExp(`/reader/${localBook.id}`));
    await expect(page.locator("[data-lift-menu]")).toHaveCount(0);
  });

  test("a second toast takes the first one's place", async ({
    page,
    localBook: _book,
  }) => {
    let opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Finished" }).tap();
    await expect(toast(page)).toHaveText("Changed Want to read to Finished.");
    await expect(opened).toBeHidden();

    opened = await openMenu(page);
    await opened.getByRole("menuitemradio", { name: "Did not finish" }).tap();
    await expect(
      toast(page).filter({ hasText: "Changed Finished to Did not finish." }),
    ).toBeVisible();
    await expect(toast(page)).toHaveCount(1);
  });
});
