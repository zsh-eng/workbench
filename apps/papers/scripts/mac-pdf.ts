// This module runs only in the opt-in localhost Mac launcher. Browser clients
// cannot provide paths, application names or arguments to the system opener.
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";

export const maxPDF = 128 * 1024 * 1024;
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function filename(title: string) {
  const clean = title
    .normalize("NFC")
    .replace(/[\p{C}<>:"/\\|?*]+/gu, " ")
    .replace(/\s+/gu, " ")
    .replace(/^[. ]+|[. ]+$/gu, "")
    .replace(/\.pdf$/i, "");
  return Array.from(clean).slice(0, 54).join("").trim() || "Paper";
}

async function identical(path: string, hash: string, size: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    return stat.isFile() && stat.size === size && digest(await file.readFile()) === hash;
  } finally {
    await file.close();
  }
}

// Publish a complete private copy at once. A PDF edited in Preview always
// keeps its name and bytes. The next export gets the next free name.
async function copyPDF(folder: string, title: string, bytes: Uint8Array) {
  await mkdir(folder, { mode: 0o700, recursive: true });
  const stat = await lstat(folder);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o022)
    throw Error("Invalid output directory");
  const hash = digest(bytes);
  const base = filename(title) + " — " + hash.slice(0, 10);
  const temp = join(folder, "." + randomUUID() + ".pdf");
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    for (let n = 1; n <= 100; n++) {
      const path = join(folder, base + (n === 1 ? "" : " (" + n + ")") + ".pdf");
      try {
        await link(temp, path);
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (await identical(path, hash, bytes.length)) return path;
      }
    }
    throw Error("Too many copies");
  } finally {
    await unlink(temp);
  }
}

type Opener = (args: string[]) => Promise<number>;

export async function macPDF(req: Request, origin: string, folder: string, launch: Opener) {
  const h = req.headers;
  const action = h.get("X-Papers-Action");
  if (
    req.method !== "POST" ||
    h.get("Origin") !== origin ||
    new URL(req.url).origin !== origin ||
    h.get("Host") !== new URL(origin).host ||
    (h.has("Sec-Fetch-Site") && h.get("Sec-Fetch-Site") !== "same-origin") ||
    (action !== "preview" && action !== "reveal")
  )
    return new Response(null, { status: 403 });
  const size = Number(h.get("Content-Length"));
  if (
    h.get("Content-Type") !== "application/pdf" ||
    !Number.isSafeInteger(size) ||
    size < 8 ||
    size > maxPDF
  )
    return new Response(null, { status: 400 });
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (
      bytes.length !== size ||
      // TextDecoder strips an optional UTF-8 BOM. Some valid reader
      // imports also start with blank lines. Reject arbitrary prefixes.
      !/^[\t\n\f\r ]*%PDF-\d\.\d/.test(new TextDecoder().decode(bytes.subarray(0, 1024)))
    )
      return new Response(null, { status: 400 });
    const path = await copyPDF(folder, decodeURIComponent(h.get("X-Papers-Title") ?? ""), bytes);
    const args = action === "preview" ? ["-a", "Preview", path] : ["-R", path];
    if ((await launch(["/usr/bin/open", ...args])) !== 0) throw Error("Could not open the copy");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 500 });
  }
}
