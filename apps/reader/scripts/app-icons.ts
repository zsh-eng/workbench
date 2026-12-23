/**
 * bun scripts/app-icons.ts (ImageMagick 7 and librsvg).
 * The installed tile uses the original paper print. The adaptive SVGs
 * have separate day and night drawings, with heavier strokes at tab size.
 */
import { $ } from "bun";
import { join } from "node:path";

$.cwd(join(import.meta.dir, "../public"));
const print = "../scripts/assets/roman.png";
for (const [file, size] of [
  ["pwa-512x512.png", 512],
  ["icon.png", 500],
  ["pwa-192x192.png", 192],
  ["apple-touch-icon-180x180.png", 180],
] as const) {
  await $`magick ${print} -resize ${size} +dither -colors 128 -strip ${file}`;
}

// Give the outermost serif room inside the maskable safe circle (r = 40%).
// Mirror the blank paper at the edges to continue its texture.
await $`magick ${print} -virtual-pixel mirror -distort SRT 0.9 -resize 512 +dither -colors 128 -strip maskable-icon-512x512.png`;
await $`rsvg-convert -w 64 -h 64 icon-small.svg -o pwa-64x64.png`;
await $`magick pwa-64x64.png -define icon:auto-resize=48,32,16 favicon.ico`;
