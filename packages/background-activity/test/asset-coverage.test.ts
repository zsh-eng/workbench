import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertAssetCoverage, precacheReport } from "../src/precache-report";

const policy = {
  runtime: [/^\/assets\/[^/]+\.woff2$/],
  excluded: [/^\/screenshots\/[^/]+\.png$/],
};

test("the build checks unlisted files even when the precache glob never sees them", async () => {
  const root = mkdtempSync(join(tmpdir(), "offline-coverage-"));
  try {
    mkdirSync(join(root, "assets"));
    writeFileSync(join(root, "assets", "new-icon.avif"), "unclassified");
    const report = precacheReport(policy);
    report.plugin.configResolved({ root, build: { outDir: "." } });
    const missing = await report.transform([]).catch((error: unknown) => String(error));
    expect(missing).toContain("assets/new-icon.avif");
    await report.transform([{ url: "assets/new-icon.avif", size: 12, revision: null }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("seeded asset names, order and directory changes cannot bypass the check", () => {
  let seed = 8914321;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let i = 0; i < 512; i++) {
    const stem = ["space here", "字", "a.b-c", "_code", "a+"][random() % 5] + random();
    const icon = "assets/" + stem + ".png";
    const font = "assets/" + stem + ".woff2";
    const shot = "screenshots/" + stem + ".png";
    const entries = [{ url: icon }];
    const paths = [icon, font, shot, "sw.js", "sw-precache.json"];
    if (random() & 1) paths.reverse();
    assertAssetCoverage(paths, entries, policy);
    const missing = [
      icon + ".bak",
      "elsewhere/" + font,
      shot + ".svg",
      icon.replace(".png", ".jpg"),
    ][random() % 4]!;
    paths.splice(random() % paths.length, 0, missing);
    expect(() => assertAssetCoverage(paths, entries, policy)).toThrow(missing);
  }
});
