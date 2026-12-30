import { expect, test } from "vite-plus/test";
import { gzipSync, gunzipSync } from "node:zlib";
import { assetEncoding, createAssetReader, gzipCandidate } from "../../src/host/static-assets";

test.each([
  [undefined, "identity"],
  ["", "identity"],
  ["br", "identity"],
  ["gzip", "gzip"],
  ["*", "gzip"],
  ["GZip ; Q=0.7, identity;q=0.3", "gzip"],
  ["gzip;q=0.1, identity;q=0.9", "identity"],
  ["gzip;q=0, *;q=1", "identity"],
  ["gzip;q=0, gzip;q=1", "identity"],
  ["gzip;q=oops, *", "identity"],
  ["gzip;q=2", "identity"],
  ["gzip;q=0.0001", "identity"],
  ["gzip;q=1.000, *;q=0", "gzip"],
  ["identity;q=0, br", undefined],
  ["*;q=0", undefined],
  ["identity, *;q=0", "identity"],
] as const)("negotiates %j as %s", (value, wanted) => {
  expect(assetEncoding(value)).toBe(wanted);
});

test("only versioned public script and style chunks use compression", () => {
  const path = "/assets/index-CJ63pQe5.js";
  expect(gzipCandidate(path, 1024)).toBe(true);
  expect(gzipCandidate("/assets/index-ZVa_-Sx_.css", 4096)).toBe(true);
  expect(gzipCandidate(path, 1023)).toBe(false);
  expect(gzipCandidate(path, 2 * 1024 * 1024 + 1)).toBe(false);
  for (const url of [
    "/",
    "/first-paint.js",
    "/assets/index.js",
    path + ".map",
    path + ".gz",
    "/assets/index-CJ63pQe5.html",
    "/api/report-CJ63pQe5.js",
    "/file/notes-CJ63pQe5.js",
    "/assets/nested/style-CJ63pQe5.css",
    "/fonts/text-CJ63pQe5.woff2",
  ])
    expect(gzipCandidate(url, 2048)).toBe(false);
});

test("a packaged asset needs one stored copy for gzip, identity and HEAD", async () => {
  const raw = Buffer.from("body { color: blue; }\n".repeat(100));
  const gzip = gzipSync(raw);
  const asset = createAssetReader(async () => ({ gzip, size: raw.byteLength }));
  const read = (accept?: string, head = false) =>
    asset("/assets/index-A7bT-Q98.css", "unused", accept, head);
  expect((await read("gzip"))?.data).toBe(gzip);
  expect((await read())?.data).toEqual(raw);
  expect(await read("identity", true)).toEqual({
    vary: true,
    gzip: false,
    length: raw.length,
    data: undefined,
  });
  expect(await read("gzip", true)).toEqual({
    vary: true,
    gzip: true,
    length: gzip.length,
    data: undefined,
  });
  expect(await read("*;q=0")).toBeUndefined();
});

test("concurrent reads share work and cached entries have a byte limit", async () => {
  const raw = Buffer.alloc(2 * 1024 * 1024, 42);
  const asset = createAssetReader(async () => raw);
  const read = async (i: number) =>
    (await asset(`/assets/chunk-${i}A7bTQ98.js`, "unused", "gzip", false))?.data;
  const [first, shared] = await Promise.all([read(0), read(0)]);
  expect(first).toBeDefined();
  expect(shared).toBe(first);
  expect(gunzipSync(first!).equals(raw)).toBe(true);
  for (let i = 1; i <= 3; i++) await read(i);
  expect(await read(0)).toBe(first);
  await read(4);
  expect(await read(0)).toBe(first);
  for (let i = 5; i <= 8; i++) await read(i);
  expect(await read(0)).not.toBe(first);
});
