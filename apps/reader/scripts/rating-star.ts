/**
 * bun scripts/rating-star.ts (ImageMagick 7).
 * A tiny relief model. Sample a five-point die on a height grid, bevel its
 * edges, then light the surface normals with a pair of long studio lights.
 * Only the finished transparent sprite goes into the app.
 */
import { $ } from "bun";
import { join } from "node:path";

const size = 640;
const pixels = new Uint8Array(size * size * 4);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const square = (x: number) => x * x;
const points = Array.from({ length: 10 }, (_, i) => {
  const a = (i * Math.PI) / 5;
  const r = i % 2 ? 0.412 : 0.784;
  return { x: r * Math.sin(a), y: -r * Math.cos(a) };
});

// Signed distance to the outline, positive inside. Expanding the outline
// by a constant distance below gives each tip a circular end.
function depth(x: number, y: number) {
  let inside = false;
  let d = Infinity;
  for (let i = 0; i < 10; i++) {
    const a = points[i]!,
      b = points[(i + 1) % 10]!;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy));
    d = Math.min(d, square(x - a.x - t * dx) + square(y - a.y - t * dy));
    if (a.y > y !== b.y > y && x < a.x + (dx * (y - a.y)) / dy)
      inside = !inside;
  }
  return (inside ? 1 : -1) * Math.sqrt(d);
}
const grid = new Float32Array(size * size);
const unit = 2 / size;
for (let j = 0; j < size; j++)
  for (let i = 0; i < size; i++) {
    const x = (i - size / 2) * unit,
      y = (j - size / 2) * unit + 0.053;
    // Rounded top on the die, with a narrow lip below the face.
    const d = depth(x, y) + 0.212;
    if (d < 0.097) continue;
    const bevel = Math.sqrt(1 - square(1 - clamp((d - 0.097) / 0.105)));
    grid[j * size + i] =
      0.063 + 0.109 * bevel + 0.037 * d + 0.145 * (1 - x * x - y * y);
  }

// Soften the joins at the ridges without rounding off the silhouette.
function normal(k: number, step: number) {
  const lo = grid[k - step] || 0,
    hi = grid[k + step] || 0;
  return (lo - hi) / (2 * unit * 4);
}
for (let j = 0; j < size; j++)
  for (let i = 0; i < size; i++) {
    const k = j * size + i;
    const h = grid[k]!;
    if (!h) continue;
    const x = normal(k, 4),
      y = normal(k, 4 * size);
    const n = Math.hypot(x, y, 1);
    const nx = x / n,
      ny = y / n;
    const light = clamp(0.78 - 0.33 * nx - 0.56 * ny + 0.084 / n);
    const rim = clamp(0.95 - 1 / n);
    const shine =
      Math.exp(-square((ny + 0.163 + nx * 0.5) / 0.094)) * 0.34 +
      Math.exp(-square((ny + 0.54 + nx * 0.23) / 0.18)) * 0.95 +
      Math.exp(-square((nx + 0.67 - ny * 0.4) / 0.11)) * 0.66 +
      Math.exp(-square((ny - 0.67 + nx * 0.52) / 0.12)) * 0.63;
    const grain = ((Math.sin(i * 139.7 + j * 71.1) * 5231.61) % 1) * 3;
    const rgb = [
      136 + 136 * light,
      62 + 140 * light - 40 * rim,
      9 + 50 * light - 30 * rim,
    ];
    rgb.forEach((c, channel) => {
      pixels[4 * k + channel] = Math.round(
        255 * clamp((c + grain + (255 - c) * shine) / 255),
      );
    });
    pixels[4 * k + 3] = 255;
  }
const output = join(import.meta.dir, "../src/assets/rating-star.webp");
await $`magick -size 640x640 -depth 8 rgba:- -resize 160x160 -quality 94 ${output} < ${pixels}`;
