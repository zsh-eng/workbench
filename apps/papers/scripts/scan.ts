import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PDFDocument } from "pdf-lib";
import { z } from "zod/mini";
import { fileId, MAX_FILE } from "../src/files";
import { assemble, repaired, repairPrompt } from "./ocr";

const run = promisify(execFile);
const save = { mode: 0o600, flag: "wx" };
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const imageName = (n: number, pages: number) =>
  "sheet-" + String(n).padStart(String(pages).length, "0") + ".jpg";
export const low = "gemini-helium-low";
const manifest = z.strictObject({
  format: z.literal("papers-ocr-1"),
  source: z.string(),
  ocr: z.string(),
  images: z.array(z.string()),
});
const record = z.strictObject({
  model: z.literal(low),
  page: z.int(),
  source: z.string(),
  scan: z.string(),
  prompt: z.string(),
  response: z.optional(z.string()),
  failure: z.optional(z.string()),
});

// A dangling symlink is an occupied path, never a missing response.
export function pathEntry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

// Do not follow links or devices from an untrusted input folder.
async function read(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size || info.size > MAX_FILE)
      throw Error("Invalid scan file: " + path);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

function linesByPage(text: string, pages: number) {
  const sheets = text.split("\f");
  if (!sheets.at(-1)?.trim()) sheets.pop();
  const inputs = sheets.map((s) =>
    s
      .trimEnd()
      .split(/\r?\n/)
      .filter((l) => l.trim()),
  );
  if (inputs.length !== pages || inputs.some((p) => !p.length))
    throw Error("Each sheet needs an existing searchable OCR layer. Inspect ocr.txt.");
  return inputs;
}

// Local inspection comes first. Use the same upper-left crop for the text
// layer and the rendered scan. Never upload the PDF or the input folder.
export async function prepareScan(input: string, folder: string, width?: string) {
  const path = resolve(input);
  const original = Bun.file(path);
  const source = await fileId(original);
  const pdf = await PDFDocument.load(await original.bytes(), { updateMetadata: false });
  const pages = pdf.getPageCount();
  const boxes = pdf.getPages().map((page) => {
    const { width: w, height: h } = page.getCropBox();
    return page.getRotation().angle % 180 === 0 ? [w, h] : [h, w];
  });
  const w = Number(width);
  if (
    width !== undefined &&
    (!Number.isSafeInteger(w) || w <= 0 || boxes.some(([limit]) => w > limit))
  )
    throw Error("Choose a positive width in points within every sheet.");
  const height = Math.ceil(Math.max(...boxes.map((b) => b[1])));
  await mkdir(folder, { mode: 0o700 });
  const txt = join(resolve(folder), "ocr.txt");
  try {
    await run("pdftotext", [
      "-layout",
      "-cropbox",
      ...(w ? ["-x", "0", "-y", "0", "-W", String(w), "-H", String(height)] : []),
      path,
      txt,
    ]);
    await run("pdftoppm", [
      "-cropbox",
      "-hide-annotations",
      "-r",
      "216",
      ...(w ? ["-W", String(w * 3)] : []),
      "-jpeg",
      "-jpegopt",
      "quality=94",
      path,
      join(resolve(folder), "sheet"),
    ]);
  } catch (error) {
    throw Error("Local scan failed. Check Poppler (pdftotext and pdftoppm) and the PDF.", {
      cause: error,
    });
  }
  const text = await read(txt);
  linesByPage(text.toString("utf8"), pages);
  const images: string[] = [];
  for (let n = 1; n <= pages; n++)
    images.push(digest(await read(join(folder, imageName(n, pages)))));
  if ((await fileId(Bun.file(path))) !== source) throw Error("The PDF changed during scanning.");
  await writeFile(
    join(folder, "scan.json"),
    JSON.stringify({ format: "papers-ocr-1", source, ocr: digest(text), images }, null, 2),
    save,
  );
  console.log(
    "Inspect all " +
      pages +
      " JPEGs and ocr.txt before sharing. OCR can contain private text invisible in the image.",
  );
}

type Ask = (dir: string, high: boolean, prompt: string) => Promise<string>;

async function request(jpg: Uint8Array, prompt: string, ask: Ask) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const image = await pdf.embedJpg(jpg);
  const sheet = pdf.addPage([image.width / 3, image.height / 3]);
  sheet.drawImage(image, { x: 0, y: 0, width: sheet.getWidth(), height: sheet.getHeight() });
  const dir = await realpath(await mkdtemp(join(tmpdir(), "papers-public-")));
  try {
    await writeFile(join(dir, "pages.pdf"), await pdf.save(), save);
    return await ask(dir, false, prompt);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Offline replay has no inference callback. Retain failed answers for
// inspection. Never silently use OCR, guess a missing page or retry a refusal.
export async function repairScan(folder: string, source: string, pages: number, ask?: Ask) {
  if (!(await pathEntry(resolve(folder)))?.isDirectory()) throw Error("Invalid scan folder.");
  const file = join(folder, "scan.json");
  const scan = manifest.parse(JSON.parse((await read(file)).toString()));
  const text = await read(join(folder, "ocr.txt"));
  if (scan.source !== source || scan.images.length !== pages || digest(text) !== scan.ocr)
    throw Error("The OCR folder does not match this PDF or its reviewed text.");
  const inputs = linesByPage(text.toString("utf8"), pages);
  async function image(n: number) {
    const bytes = await read(join(folder, imageName(n, pages)));
    if (digest(bytes) !== scan.images[n - 1]) throw Error("Scan changed on sheet " + n + ".");
    return bytes;
  }
  const output: ReturnType<typeof repaired>[] = [];
  const missing: number[] = [];
  async function sheet(i: number, preflight: boolean) {
    const lines = inputs[i];
    const n = i + 1,
      path = join(folder, "reply-" + n + ".json");
    const prompt = repairPrompt(n, lines);
    try {
      const existing = await pathEntry(path);
      let value: unknown;
      if (existing) {
        if (!existing.isFile()) throw Error("Invalid reply file.");
        value = JSON.parse((await read(path)).toString());
      } else {
        if (!ask) throw Error("Missing recorded reply. Replay is offline.");
        if (preflight) {
          missing.push(i);
          return;
        }
        console.log("Helium Low · OCR sheet " + n + " of " + pages);
        const result = await request(await image(n), prompt, ask).then(
          (response) => ({ response }),
          (error: unknown) => ({
            failure: error instanceof Error ? error.message : "Antigravity request failed.",
          }),
        );
        value = { model: low, page: n, source, scan: scan.images[i], prompt, ...result };
        await writeFile(path, JSON.stringify(value, null, 2), save);
      }
      const saved = record.parse(value);
      if (
        saved.source !== source ||
        saved.page !== n ||
        saved.scan !== scan.images[i] ||
        saved.prompt !== prompt
      )
        throw Error("Reply does not match this scan and OCR prompt.");
      if (saved.failure !== undefined || !saved.response)
        throw Error(saved.failure || "Empty reply.");
      const page = repaired(n, lines, saved.response, inputs);
      console.log(
        "Sheet " +
          n +
          " · " +
          (lines.length - page.omit.length) +
          "/" +
          lines.length +
          " lines · " +
          page.edits +
          " corrections · omitted lines " +
          (page.omit.join(", ") || "none"),
      );
      output[i] = page;
    } catch (error) {
      throw Error("Check OCR sheet " + n + " in " + folder + ". No article was saved.", {
        cause: error,
      });
    }
  }
  // Validate even the replies after a gap before any request leaves the
  // machine. A reply created during the scan still wins over a new call.
  for (let i = 0; i < pages; i++) {
    await image(i + 1);
    await sheet(i, true);
  }
  for (const i of missing) await sheet(i, false);
  return assemble(output, console.warn);
}
