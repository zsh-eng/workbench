import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Run with agent-kit shot against the e2e server and --before signed-out.ts.
 * Measure the paragraph solver on warm prepared text, separately from EPUB
 * import, font loading, page composition and rendering. Use --trace to record.
 * Spacing estimates cover non-final justified lines. Count spaces over 175%
 * of natural width as loose, and those under 80% (with rounding tolerance)
 * as tight. Single-word endings count only multi-line paragraphs.
 */
export default async function benchmark({ page }: { page: Page }) {
  const book = fileURLToPath(new URL("../../fixtures/sample.epub", import.meta.url));
  const chapters = execFileSync("unzip", ["-p", book, "*.xhtml"], {
    encoding: "utf8",
  });
  const report = await page.evaluate(async (html) => {
    const load = (file: string) => import("/src/lib/pagination-v2/shared/" + file + ".ts");
    const { prepareBlocks } = (await load(
      "prepare-blocks",
    )) as typeof import("@/lib/pagination-v2/shared/prepare-blocks");
    const { layoutTextLines } = (await load(
      "layout-text-lines",
    )) as typeof import("@/lib/pagination-v2/shared/layout-text-lines");
    const { ensureHyphenPoints, getHyphenPoints } = (await load(
      "hyphenation",
    )) as typeof import("@/lib/pagination-v2/shared/hyphenation");
    await ensureHyphenPoints("en");
    const hyphenPoints = getHyphenPoints("en");
    if (!hyphenPoints) throw Error("Missing English patterns");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const texts = Array.from(doc.querySelectorAll("p"), (p) =>
      (p.textContent || "").replace(/\s+/g, " ").trim(),
    ).filter((t) => t.length >= 80);
    const results = [];
    for (const family of ["Lora", "Georgia"]) {
      const faces = await document.fonts.load("18px " + family);
      if (family === "Lora" && !faces.length) throw Error("Lora not loaded");
      const blocks = prepareBlocks(
        texts.map((text, i) => ({
          type: "text",
          tag: "p",
          id: String(i),
          runs: [{ kind: "text", bold: false, italic: false, isCode: false, text }],
        })),
        {
          baseSizePx: 18,
          bodyFamily: family,
          headingFamily: family,
          codeFamily: "monospace",
        },
      );
      const samples = blocks.flatMap((b) => (b.type === "text" ? [b.items] : []));
      const widths = [260, 342, 480, 620];
      const layout = (items: (typeof samples)[number], width: number) =>
        layoutTextLines(items, width, {
          textAlign: "justify-knuth-plass",
          hyphenPoints,
        });
      let total = 0,
        hyphens = 0,
        doubles = 0,
        single = 0,
        short = 0,
        tight = 0,
        loose = 0,
        fallback = 0;
      const ratios: number[] = [];
      for (const width of widths)
        for (const items of samples) {
          const { lines, renderMode } = layout(items, width);
          if (renderMode !== "manual-justify") {
            fallback++;
            continue;
          }
          total += lines.length;
          const prepared = items[0]!.prepared;
          const space = prepared.widths[prepared.kinds.indexOf("space")]!;
          if (!(space > 0)) throw Error("Expected a measured space");
          for (const [i, line] of lines.entries()) {
            if (line.addsHyphen) {
              hyphens++;
              if (lines[i - 1]?.addsHyphen) doubles++;
            }
            const text = line.fragments
              .map((f) => f.text)
              .join("")
              .trim();
            if (i === lines.length - 1) {
              if (i && !/\s/.test(text)) {
                single++;
                if (text.length <= 5) short++;
              }
            } else if (line.wordSpacingPx !== undefined) {
              const gaps = text.split(" ").length - 1;
              if (gaps > 0) {
                // Add back the 3px left for browser justification (JUSTIFY_EDGE_SLACK_PX).
                const ratio = 1 + (line.wordSpacingPx + 3 / gaps) / space;
                ratios.push(ratio);
                if (ratio < 0.799) tight++;
                if (ratio > 1.75) loose++;
              }
            }
          }
        }
      ratios.sort((a, b) => a - b);
      const ms = [];
      for (let n = 0; n < 11; n++) {
        const start = performance.now();
        for (const width of widths) for (const items of samples) layout(items, width);
        const end = performance.now();
        performance.measure("Justify " + family, { start, end });
        if (n >= 2) ms.push(+(end - start).toFixed(2));
      }
      ms.sort((a, b) => a - b);
      results.push({
        family,
        paragraphs: samples.length,
        widths,
        total,
        hyphens,
        doubles,
        single,
        short,
        tight,
        loose,
        fallback,
        p95: ratios[Math.floor(0.95 * ratios.length)],
        ms,
      });
    }
    return results;
  }, chapters);
  console.log(JSON.stringify(report));
}
