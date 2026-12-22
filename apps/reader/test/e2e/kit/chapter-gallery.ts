import { writeFile } from "node:fs/promises";
import type { BrowserContext, Page } from "@playwright/test";
import { epubVariant } from "../helpers/epub-variants";
import { importAndOpenEpub } from "../helpers/reader-books";
import signedOut from "./signed-out";

export const title = "An atlas of orbits";

/** Three standalone images separated by page breaks, plus another chapter. */
export async function galleryBook(page: Page) {
  const plates = await page.evaluate(() =>
    ["Mercury", "Venus", "Earth"].map((name, i) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 840;
      const c = canvas.getContext("2d")!;
      c.fillStyle = ["#193544", "#632f26", "#123e35"][i]!;
      c.fillRect(0, 0, 1200, 840);
      c.fillStyle = "#fff4d6";
      c.font = "32px system-ui";
      c.fillText("SOLAR ATLAS    /    0" + (i + 1), 70, 93);
      c.font = "108px Georgia";
      c.fillText(name, 65, 225);
      c.translate(810, 495);
      for (let r = 110; r <= 310; r += 100) {
        c.beginPath();
        c.arc(0, 0, r, 0, 2 * Math.PI);
        c.strokeStyle = "rgba(255,245,230,.45)";
        c.lineWidth = 3;
        c.stroke();
      }
      c.beginPath();
      c.arc(0, 0, 54, 0, 2 * Math.PI);
      c.fillStyle = "#ffd584";
      c.fill();
      c.rotate(-1 + i * 2);
      c.beginPath();
      c.arc(110 + i * 100, 0, 26 + i * 6, 0, 2 * Math.PI);
      c.fillStyle = "#fbf4e2";
      c.fill();
      return canvas.toDataURL().split(",")[1]!;
    }),
  );
  const names = ["Mercury", "Venus", "Earth"];
  const figures = names.map(
    (name, i) =>
      `<div style="page-break-before:always"><h2>${name}</h2><img width="1200" height="840" alt="${name}" src="plate${i}.png"/><p>Plate ${i + 1} of 3. The inner planets follow nearly circular orbits around the Sun.</p></div>`,
  );
  return epubVariant({
    name: "orbits",
    title,
    author: "Field Notes",
    illustrations: Object.fromEntries(
      plates.map((bytes, i) => [
        "plate" + i + ".png",
        Buffer.from(bytes, "base64"),
      ]),
    ),
    documents: {
      "OEBPS/wrap0000.xhtml": () =>
        `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${figures.join("")}</body></html>`,
    },
  });
}
export default async function prepare(kit: {
  page: Page;
  context: BrowserContext;
}) {
  await signedOut(kit);
  const file = await galleryBook(kit.page);
  if (process.env.KIT_EPUB_OUT)
    await writeFile(process.env.KIT_EPUB_OUT, file.buffer);
  const book = await importAndOpenEpub(kit.page, file, title);
  return { book };
}
