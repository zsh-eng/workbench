import { afterEach, expect, it } from "vite-plus/test";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { maxPDF, macPDF } from "../scripts/mac-pdf";

const origin = "http://localhost:4291";
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "papers-mac-test-"));
  dirs.push(dir);
  const folder = join(dir, "Papers PDFs");
  const calls: string[][] = [];
  const send = (
    headers: Record<string, string> = {},
    body = "%PDF-1.7\nSample\n%%EOF",
    method = "POST",
  ) =>
    macPDF(
      new Request(origin + "/api/local/pdf", {
        method,
        body: method === "POST" ? body : null,
        headers: {
          Host: "localhost:4291",
          Origin: origin,
          "Content-Type": "application/pdf",
          "Content-Length": String(Buffer.byteLength(body)),
          "X-Papers-Action": "preview",
          "X-Papers-Title": encodeURIComponent("../../A: paper — a/b.pdf"),
          ...headers,
        },
      }),
      origin,
      folder,
      async (args) => {
        calls.push(args);
        return 0;
      },
    );
  return { send, calls, dir, folder };
}

it("passes only a private local copy to Preview and Finder, never overwriting an edit", async () => {
  const { send, calls, folder } = await fixture();
  const both = await Promise.all([send(), send({ "X-Papers-Action": "reveal" })]);
  expect(both.map((r) => r.status)).toEqual([204, 204]);
  const path = calls[0].at(-1)!;
  expect(dirname(path)).toBe(folder);
  expect(basename(path)).toMatch(/^A.*paper.*\.pdf$/);
  expect(calls).toContainEqual(["/usr/bin/open", "-a", "Preview", path]);
  expect(calls).toContainEqual(["/usr/bin/open", "-R", path]);
  expect(await readdir(folder)).toHaveLength(1);
  const original = await readFile(path);
  await writeFile(path, "Saved annotations");
  expect((await send()).status).toBe(204);
  const saved = calls[2].at(-1)!;
  expect(saved).not.toBe(path);
  expect(await readFile(path, "utf8")).toBe("Saved annotations");
  expect(await readFile(saved)).toEqual(original);
  expect(await readdir(folder)).toHaveLength(2);
});

it("accepts a PDF after a short whitespace preamble and preserves the exact bytes", async () => {
  const { send, calls } = await fixture();
  const body = "\uFEFF\n \t%PDF-1.7\nSample\n%%EOF";
  expect((await send({}, body)).status).toBe(204);
  expect(await readFile(calls[0].at(-1)!, "utf8")).toBe(body);
  expect((await send({}, "HTML\n%PDF-1.7\nSample\n%%EOF")).status).toBe(400);
  expect((await send({}, " ".repeat(1024) + body)).status).toBe(400);
  expect(calls).toHaveLength(1);
});

it("does not open external paths, cross-site, oversized, non-PDF or arbitrary actions", async () => {
  const { send, calls, folder, dir } = await fixture();
  const bad: Record<string, string>[] = [
    { Origin: "https://unrelated.invalid" },
    { Origin: "null" },
    { Host: "example.com" },
    { "Sec-Fetch-Site": "cross-site" },
    { "X-Papers-Action": "other" },
    { "Content-Type": "text/plain" },
    { "Content-Length": String(maxPDF + 1) },
    { "Content-Length": "19" },
  ];
  for (const header of bad) expect((await send(header)).status).toBeGreaterThanOrEqual(400);
  expect((await send({}, undefined, "GET")).status).toBe(403);
  expect((await send({}, "not a PDF file")).status).toBe(400);
  expect(await readdir(dir)).toEqual([]);
  await symlink(dir, folder);
  expect((await send()).status).toBe(500);
  expect(calls).toHaveLength(0);
});
