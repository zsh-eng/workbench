import { readFile } from "node:fs/promises";
import { test, expect, waitForSheet, waitForSheetToRest } from "./helpers/fixtures";
import type { Page } from "@playwright/test";

// A shared highlight doesn't need the EPUB, even when the file is offline.
async function passages(page: Page, long?: string) {
  await page.goto("/");
  await page.evaluate(async (text) => {
    const { syncV2Db: db } = await import("/src/lib/sync-v2/db.ts" as string);
    const { sampleRows } = await import("/src/features/design/screens/frame/seed.ts" as string);
    const {
      rows: { tables },
    } = await sampleRows({ deviceId: "phone", screen: "highlights", state: "default" });
    const book = tables.books.find((b: { title: string }) => b.title === "Walden");
    await db.table("books").put({ ...book, cover: null });
    const marks = tables.highlights.filter((h: { bookId: string }) => h.bookId === book.id);
    if (text) await db.table("highlights").put({ ...marks[0], selectedText: text });
    else {
      await db.table("highlights").bulkPut(marks);
      await db
        .table("notes")
        .bulkPut(tables.notes.filter((note: { bookId: string }) => note.bookId === book.id));
    }
  }, long);
  await page.goto("/highlights?view=passages");
}

test("the downloaded passage attributes the book and leaves out the attached note", async ({
  page,
}) => {
  await passages(page);
  const entry = page.getByRole("article").filter({ hasText: "Ask the book club" });
  const trigger = entry.getByRole("button", { name: "Share passage" });
  await trigger.press("Enter");
  const dialog = await waitForSheet(page, "Share passage");
  const preview = dialog.getByRole("img");
  await expect(preview).toHaveAccessibleName(/How many a man.*Henry David Thoreau Walden/);
  await expect(preview).not.toHaveAccessibleName(/book club/);
  const pending = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "Download PNG" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("passage.png");
  const png = await readFile(await download.path());
  expect(png.toString("ascii", 1, 4)).toBe("PNG");
  expect(png.readUInt32BE(16)).toBe(1200);
  expect(png.readUInt32BE(20)).toBeGreaterThanOrEqual(900);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("long highlights paginate without losing text and file sharing keeps a download fallback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const text =
    "The stars visible beyond the clouds. Hear the wind. ".repeat(30) +
    "\nمرحبا بالعالم\n冬日里，山脚下的河流静悄悄。\n" +
    "e\u0301".repeat(120) +
    "👩‍👩‍👧‍👦";
  await passages(page, text);
  await page.evaluate(() => {
    let offered: File | undefined;
    Object.defineProperties(navigator, {
      canShare: {
        value: ({ files }: ShareData) => {
          offered = files?.[0];
          return offered?.type === "image/png" && offered.size > 0;
        },
      },
      share: {
        value: async ({ files }: ShareData) => {
          if (files?.length === 1 && files[0] === offered)
            document.body.dataset.shared = offered?.name;
          throw new DOMException("Denied", "NotAllowedError");
        },
      },
    });
  });
  await page.getByRole("button", { name: "Share passage" }).click();
  const dialog = await waitForSheet(page, "Share passage");
  const next = dialog.getByRole("button", { name: "Next image" });
  await expect(next).toBeEnabled();
  const parts: string[] = [];
  const sizes: number[] = [];
  for (let i = 1; i <= 10; i++) {
    const save = dialog.getByRole("link", { name: "Download PNG" });
    await expect(save).toHaveAttribute("download", `passage-${i}.png`);
    const image = dialog.getByRole("img");
    const label = await image.getAttribute("alt");
    expect(label).toContain("Henry David Thoreau");
    const excerpt = label!.split("Henry David Thoreau")[0].trim();
    expect(excerpt).not.toMatch(/^[.,，。\p{M}\u200d]/mu);
    parts.push(excerpt);
    sizes.push(excerpt.split("\n").length);
    if (await next.isDisabled()) break;
    await next.click();
  }
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  expect(parts.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 680, height: 320 });
  const share = dialog.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeInViewport({ ratio: 1 });
  await share.click();
  await expect(page.locator("body")).toHaveAttribute("data-shared", `passage-${parts.length}.png`);
  await expect(dialog.getByText(/Couldn’t share/)).toBeVisible();
  const download = dialog.getByRole("link", { name: "Download PNG" });
  await expect(download).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Share passage" }).click();
  await expect(download).toHaveAttribute("download", "passage-1.png");
  await expect(dialog.getByText(/Couldn’t share/)).toHaveCount(0);
});

test.describe("touch sharing", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the tray dismisses and reopens on the chosen passage", async ({ page, browserName }) => {
    await passages(page);
    const share = (text: string) =>
      page
        .getByRole("article")
        .filter({ hasText: text })
        .getByRole("button", { name: "Share passage" });
    await share("Ask the book club").tap();
    const sheet = await waitForSheet(page, "Share passage");
    await expect(sheet.getByRole("img")).toHaveAccessibleName(/How many a man/);
    await waitForSheetToRest(sheet);
    await expect(sheet.getByRole("link", { name: "Download PNG" })).toBeInViewport({ ratio: 1 });
    const bounds = (await sheet.boundingBox())!;
    expect(bounds.y + bounds.height).toBeGreaterThan(820);
    if (browserName === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.synthesizeScrollGesture", {
        x: 195,
        y: bounds.y + 12,
        yDistance: 280,
        gestureSourceType: "touch",
        speed: 2400,
      });
      await cdp.detach();
    } else {
      await page.touchscreen.tap(195, 100);
    }
    await expect(sheet).toBeHidden();
    await share("The symbol of an ancient").tap();
    await expect(sheet.getByRole("img")).toHaveAccessibleName(/The symbol of an ancient/);
    await waitForSheetToRest(sheet);
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toBeHidden();
  });
});

test("a stalled italic font still produces a downloadable local-serif PNG", async ({ page }) => {
  await passages(page);
  await page.evaluate(() => {
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.load = (font, text) =>
      font.includes("italic") && font.includes("EB Garamond")
        ? new Promise<FontFace[]>(() => {})
        : load(font, text);
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.width === 1200)
        document.body.dataset.usedFonts = (document.body.dataset.usedFonts ?? "") + this.font;
      draw.apply(this, args);
    };
  });
  await page.getByRole("button", { name: "Share passage" }).first().click();
  const sheet = await waitForSheet(page, "Share passage");
  await expect(sheet.getByRole("img")).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Download PNG" })).toHaveAttribute(
    "download",
    "passage.png",
  );
  await expect(page.locator("body")).toHaveAttribute("data-used-fonts", /Georgia/);
  await expect(page.locator("body")).not.toHaveAttribute("data-used-fonts", /Garamond/);
});

test("without file sharing, Copy image offers the displayed PNG and handles denial", async ({
  page,
}) => {
  await passages(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", { value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async write([item]: ClipboardItem[]) {
          if (document.body.dataset.copied) throw new DOMException("Denied", "NotAllowedError");
          const blob = await item.getType("image/png");
          const shown = await fetch(
            document.querySelector<HTMLImageElement>('[role="dialog"] img')!.src,
          );
          const a = new Uint8Array(await blob.arrayBuffer());
          const b = new Uint8Array(await shown.arrayBuffer());
          if (a.length > 0 && a.length === b.length && a.every((v, i) => b[i] === v))
            document.body.dataset.copied = blob.type;
        },
      },
    });
  });
  await page.getByRole("button", { name: "Share passage" }).first().click();
  const dialog = await waitForSheet(page, "Share passage");
  const copy = dialog.getByRole("button", { name: "Copy image" });
  await copy.click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "image/png");
  await expect(dialog.getByText("Image copied.")).toBeVisible();
  await copy.click();
  await expect(dialog.getByText(/Couldn’t copy/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Download PNG" })).toBeInViewport({ ratio: 1 });
});

test("quote type follows measured width and balances the final line", async ({ page }) => {
  await page.goto("/");
  const [brief, narrow, wide, passage, long] = await page.evaluate(async () => {
    const { layOutPassage } = await import("/src/features/highlights/passage-image.ts" as string);
    const samples = [
      "Call me Ishmael.",
      "little ".repeat(10),
      "WOMBAT ".repeat(10),
      "How many a man has dated a new era in his life from the reading of a book.",
      "The stars visible beyond the clouds. Hear the wind. ".repeat(40),
    ];
    const drawn: { size: number; width: number; text: string }[] = [];
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.width === 1200) {
        drawn.push({
          size: Number.parseFloat(this.font),
          width: this.measureText(args[0]).width,
          text: args[0],
        });
      }
      draw.apply(this, args);
    };
    try {
      const results = [];
      for (const text of samples) {
        const layout = await layOutPassage({ text, author: "Author", title: "Title" });
        drawn.length = 0;
        await layout.image(0);
        results.push(drawn.slice(0, -2));
      }
      return results;
    } finally {
      CanvasRenderingContext2D.prototype.fillText = draw;
    }
  });
  expect(brief[0].size).toBeGreaterThan(passage[0].size);
  expect(narrow[0].size).toBeGreaterThan(wide[0].size);
  expect(passage[0].size).toBeGreaterThan(long[0].size);
  expect(long[0].size).toBeGreaterThanOrEqual(54);
  const widths = passage.map((line) => line.width);
  expect(Math.min(...widths) / Math.max(...widths)).toBeGreaterThan(0.65);
  expect(passage.at(-1)!.text.split(" ").length).toBeGreaterThan(1);
});
