/**
 * Reader's icons, drawn from public/icon.svg: Spread, an open book in one
 * pen stroke over the highlighter's band. Run it after a source changes:
 *
 *   bun scripts/app-icons.ts
 *
 * It needs rsvg-convert (librsvg; `brew install librsvg`).
 *
 * The pen is 13 copies of one path along a broad nib. Where the stroke runs
 * with the nib only one copy's width is left, and drawn small that hairline
 * fades to grey or breaks into the copies. So each size from 180 px has its
 * own stroke, chosen by eye at 1× against the 512 px design (stroke 4), and
 * 64 px and less use public/icon-small.svg: the pages' two edges as plain
 * strokes on a tile with round corners, clear outside the tile, so a dark
 * browser tab shows no white square. The maskable icon keeps the mark
 * inside the middle 80%, the circle that every launcher's mask leaves.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PUBLIC = join(import.meta.dir, "../public");
const SOURCES = {
  full: readFileSync(join(PUBLIC, "icon.svg"), "utf8"),
  small: readFileSync(join(PUBLIC, "icon-small.svg"), "utf8"),
};

/** The full source's own square, a maskable one, and the small cut's square. */
const FRAMES = {
  tile: { source: "full", viewBox: "0 8 400 400" },
  maskable: { source: "full", viewBox: "-50 -42 500 500" },
  small: { source: "small", viewBox: "0 0 16 16" },
} as const;

const ICONS: {
  file: string;
  size: number;
  /** In the frame's own units: icon.svg's 400 or icon-small.svg's 16. */
  stroke: number;
  frame: keyof typeof FRAMES;
}[] = [
  { file: "pwa-512x512.png", size: 512, stroke: 4, frame: "tile" },
  { file: "icon.png", size: 500, stroke: 4, frame: "tile" },
  {
    file: "maskable-icon-512x512.png",
    size: 512,
    stroke: 4.5,
    frame: "maskable",
  },
  { file: "pwa-192x192.png", size: 192, stroke: 5, frame: "tile" },
  { file: "apple-touch-icon-180x180.png", size: 180, stroke: 5, frame: "tile" },
  { file: "pwa-64x64.png", size: 64, stroke: 1.3, frame: "small" },
];

/** favicon.ico holds one image for each of these sizes, all the small cut. */
const FAVICON = [
  { size: 16, stroke: 1.5 },
  { size: 32, stroke: 1.4 },
  { size: 48, stroke: 1.3 },
];

function replaceOnce(text: string, pattern: RegExp, value: string): string {
  if (!pattern.test(text)) throw new Error(`The icon source has no ${pattern}`);
  return text.replace(pattern, value);
}

function render(
  size: number,
  stroke: number,
  frame: keyof typeof FRAMES,
): Uint8Array {
  const { source, viewBox } = FRAMES[frame];
  let svg = replaceOnce(
    SOURCES[source],
    /viewBox="[^"]*"/,
    `viewBox="${viewBox}"`,
  );
  svg = replaceOnce(
    svg,
    /(<g id="nib"[^>]*stroke-width=")[\d.]+/,
    `$1${stroke}`,
  );
  // White behind a full frame where it reaches past the source's square.
  // The small cut brings its own tile and stays clear outside it.
  const paper = frame === "small" ? [] : ["-b", "#ffffff"];
  const result = Bun.spawnSync(
    ["rsvg-convert", "-w", `${size}`, "-h", `${size}`, ...paper],
    { stdin: new TextEncoder().encode(svg) },
  );
  if (!result.success)
    throw new Error(`rsvg-convert failed: ${result.stderr.toString()}`);
  return result.stdout;
}

/** An ICO file of PNG images, which every browser reads. */
function ico(images: { size: number; png: Uint8Array }[]): Uint8Array {
  const header = 6 + 16 * images.length;
  const total = header + images.reduce((sum, { png }) => sum + png.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = header;
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index;
    view.setUint8(entry, size);
    view.setUint8(entry + 1, size);
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.length, true);
    view.setUint32(entry + 12, offset, true);
    bytes.set(png, offset);
    offset += png.length;
  });
  return bytes;
}

for (const { file, size, stroke, frame } of ICONS) {
  writeFileSync(join(PUBLIC, file), render(size, stroke, frame));
  console.log(`${file} ${size} px, stroke ${stroke}`);
}
writeFileSync(
  join(PUBLIC, "favicon.ico"),
  ico(
    FAVICON.map(({ size, stroke }) => ({
      size,
      png: render(size, stroke, "small"),
    })),
  ),
);
console.log(
  `favicon.ico ${FAVICON.map(({ size, stroke }) => `${size} px, stroke ${stroke}`).join("; ")}`,
);
