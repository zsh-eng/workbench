import type { BrowserContext, Page } from "@playwright/test";
import { epubVariant } from "../helpers/epub-variants";
import { importAndOpenEpub } from "../helpers/reader-books";
import signedOut from "./signed-out";

// Small type in a full width diagram makes the difference between scaling
// the original and scaling a thumbnail visible on a phone.
export async function diagramBook(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1536;
    canvas.height = 1100;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#f1eee4";
    ctx.fillRect(0, 0, 1536, 1100);
    ctx.fillStyle = "#235854";
    ctx.font = "bold 24px system-ui";
    ctx.fillText("SYSTEMS     /     FIG. 03", 80, 100);
    ctx.font = "76px Georgia";
    ctx.fillText("A replicated write", 80, 214);
    const columns = ["Client", "Leader", "Replica A", "Replica B"];
    const x = (i: number) => 185 + i * 390;
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    columns.forEach((label, i) => {
      ctx.fillStyle = "#214444";
      ctx.fillRect(x(i) - 113, 304, 226, 76);
      ctx.fillStyle = "white";
      ctx.font = "bold 29px system-ui";
      ctx.fillText(label, x(i), 351);
      ctx.fillStyle = "#abc1b9";
      ctx.fillRect(x(i) - 1, 380, 3, 595);
    });
    function send(from: number, to: number, y: number, text: string) {
      const d = Math.sign(to - from);
      ctx.strokeStyle = from < to ? "#177166" : "#b8502d";
      ctx.beginPath();
      ctx.moveTo(x(from), y);
      ctx.lineTo(x(to), y);
      ctx.lineTo(x(to) - d * 15, y - 8);
      ctx.moveTo(x(to), y);
      ctx.lineTo(x(to) - d * 15, y + 8);
      ctx.stroke();
      ctx.font = "25px system-ui";
      ctx.fillStyle = "#213e3c";
      ctx.fillText(text, (x(from) + x(to)) / 2, y - 16);
    }
    send(0, 1, 474, "Write key k");
    send(1, 2, 560, "Append entry 42");
    send(1, 3, 634, "Append entry 42");
    send(2, 1, 735, "Acknowledged");
    send(1, 0, 808, "Committed");
    send(3, 1, 903, "Acknowledged");
    return canvas.toDataURL("image/jpeg", 0.96).split(",")[1];
  });
  return epubVariant({
    name: "write-diagram",
    title: "A replicated write",
    author: "Test",
    cover: { bytes: Buffer.from(data, "base64"), mediaType: "image/jpeg" },
  });
}

export default async function prepare(kit: {
  page: Page;
  context: BrowserContext;
}) {
  await signedOut(kit);
  const file = await diagramBook(kit.page);
  const book = await importAndOpenEpub(kit.page, file, "A replicated write");
  return { book };
}
