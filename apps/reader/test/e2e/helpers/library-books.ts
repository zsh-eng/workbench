import type { Locator, Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { expect, SAMPLE_EPUB_PATH } from "./fixtures";

export function removeLocalCopy(page: Page, id: string) {
  return page.evaluate(async (bookId) => {
    const path = "/src/lib/sync-v2/db.ts";
    const { syncV2Db: db } = await import(path);
    const book = await db.books.get(bookId);
    if (!book) throw new Error("Missing fixture book");
    await db.files.delete(book.sourceFileId);
    await db.bookFiles.deleteByIndex("bookId", bookId);
    await db.bookMaterializations.delete(bookId);
    return book.sourceFileId as string;
  }, id);
}

/** A book for a Library of several: the sample's text under another name. */
export interface NamedBook {
  title: string;
  author: string;
  /** The cover's paper and ink. */
  colours: [paper: string, ink: string];
}

/** Public-domain titles, with covers that differ at a glance. */
export const NAMED_BOOKS: NamedBook[] = [
  {
    title: "Middlemarch",
    author: "George Eliot",
    colours: ["#2f4a3c", "#e9dfc7"],
  },
  {
    title: "Moby-Dick",
    author: "Herman Melville",
    colours: ["#1f3550", "#dfe7ee"],
  },
  { title: "The Odyssey", author: "Homer", colours: ["#a8452f", "#f3e6d2"] },
  {
    title: "Walden",
    author: "Henry David Thoreau",
    colours: ["#c9b458", "#2a2618"],
  },
  {
    title: "Leaves of Grass",
    author: "Walt Whitman",
    colours: ["#5d7a4a", "#f1eedd"],
  },
  {
    title: "Frankenstein",
    author: "Mary Shelley",
    colours: ["#3a2b3f", "#e3d7e8"],
  },
  {
    title: "The Waves",
    author: "Virginia Woolf",
    colours: ["#6f93a8", "#fbfaf5"],
  },
  {
    title: "Persuasion",
    author: "Jane Austen",
    colours: ["#d9c7b8", "#3b2a25"],
  },
];

/**
 * Adds books to the Library through its drop target: the sample EPUB, each
 * with its own title, author, identifier and a cover set in type. Distinct
 * bytes keep the database's one-book-per-source-file rule.
 */
export async function addNamedBooks(
  page: Page,
  books: readonly NamedBook[] = NAMED_BOOKS,
): Promise<void> {
  const sample = unzipSync(await readFile(SAMPLE_EPUB_PATH));
  const paths = Object.keys(sample);
  const opf = paths.find((path) => path.endsWith(".opf"))!;
  const cover = paths.find((path) => /cover\.jpe?g$/.test(path))!;
  const files: { name: string; base64: string }[] = [];
  for (const book of books) {
    const jpeg = await page.evaluate(async ({ title, author, colours }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 900;
      const pen = canvas.getContext("2d")!;
      const [paper, ink] = colours;
      pen.fillStyle = paper;
      pen.fillRect(0, 0, 600, 900);
      pen.strokeStyle = ink;
      pen.lineWidth = 3;
      pen.strokeRect(40, 40, 520, 820);
      pen.fillStyle = ink;
      pen.textAlign = "center";
      await document.fonts.load('500 84px "EB Garamond"');
      pen.font = '500 84px "EB Garamond", Garamond, serif';
      title.split(" ").forEach((word, line) => {
        pen.fillText(word, 300, 330 + line * 96);
      });
      pen.font = '400 30px "DM Sans", sans-serif';
      pen.fillText(author.toUpperCase(), 300, 790);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((made) => resolve(made!), "image/jpeg", 0.9),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    }, book);
    const epub = zipSync(
      {
        ...sample,
        [opf]: strToU8(
          strFromU8(sample[opf]!)
            .replaceAll("Alice's Adventures in Wonderland", book.title)
            .replaceAll("Carroll, Lewis", book.author)
            .replaceAll("Lewis Carroll", book.author)
            .replace("http://www.gutenberg.org/11", `urn:test:${book.title}`),
        ),
        [cover]: Buffer.from(jpeg, "base64"),
      },
      { level: 0 },
    );
    files.push({
      name: `${book.title.toLowerCase().replaceAll(" ", "-")}.epub`,
      base64: Buffer.from(epub).toString("base64"),
    });
  }
  const dataTransfer = await page.evaluateHandle((files) => {
    const transfer = new DataTransfer();
    for (const { name, base64 } of files)
      transfer.items.add(
        new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, {
          type: "application/epub+zip",
        }),
      );
    return transfer;
  }, files);
  // The page's own heading is inside the Library's drop target.
  await page
    .getByRole("heading", { name: "Library", exact: true, level: 1 })
    .dispatchEvent("drop", { dataTransfer });
  await dataTransfer.dispose();
  for (const book of books)
    await expect(page.getByRole("heading", { name: book.title, exact: true })).toBeVisible({
      timeout: 60_000,
    });
}

/**
 * Rests a finger on an element for `hold` milliseconds, through the
 * browser's own touch input (Chromium). With `lift: false` the finger stays
 * down; the returned function moves it, and lifts it when called with no
 * point.
 */
export async function touchAndHold(
  page: Page,
  target: Locator,
  { hold = 450, lift = true }: { hold?: number; lift?: boolean } = {},
): Promise<(to?: { x: number; y: number }) => Promise<void>> {
  const box = (await target.boundingBox())!;
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const client = await page.context().newCDPSession(page);
  const send = (type: string, at?: { x: number; y: number }) =>
    client.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [],
    });
  await send("touchStart", point);
  await page.waitForTimeout(hold);
  const move = async (to?: { x: number; y: number }) => {
    if (to) {
      await send("touchMove", to);
      return;
    }
    await send("touchEnd");
    await client.detach();
  };
  if (lift) await move();
  return move;
}
