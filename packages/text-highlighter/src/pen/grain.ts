import { hashJitter } from "./geometry";

export const GRAIN_WIDTH = 256;
export const GRAIN_HEIGHT = 32;
/** The most of the paper a streak lets through. */
const STREAK_ALPHA = 0.22;
const grains = new Map<string, string>();

/**
 * The felt's streaks, as a CSS image: a tile in the paper's colour laid over
 * the ink, value noise stretched along the stroke and fine across it,
 * wrapping at the tile's edges, clear where the felt laid its ink and
 * showing the paper through where it skipped. Made once per paper, as a
 * small image, so a stroke paints as two backgrounds: a mask or filter
 * would take a pass of its own in every paint. `none` without a canvas.
 */
export function grainTile(paper: string): string {
  const made = grains.get(paper);
  if (made) return made;
  if (typeof document === "undefined") return "none";
  const canvas = document.createElement("canvas");
  canvas.width = GRAIN_WIDTH;
  canvas.height = GRAIN_HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "none";
  context.fillStyle = paper;
  context.fillRect(0, 0, 1, 1);
  const [red = 255, green = 255, blue = 255] = context.getImageData(
    0,
    0,
    1,
    1,
  ).data;
  const image = context.createImageData(GRAIN_WIDTH, GRAIN_HEIGHT);
  const octaves = [
    { cellX: 64, cellY: 4, weight: 0.6 },
    { cellX: 16, cellY: 2, weight: 0.4 },
  ];
  const lattice = (x: number, y: number, octave: number) =>
    (hashJitter(x * 73 + y * 9173 + octave * 31337) + 1) / 2;
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < GRAIN_HEIGHT; y++) {
    for (let x = 0; x < GRAIN_WIDTH; x++) {
      let value = 0;
      octaves.forEach(({ cellX, cellY, weight }, octave) => {
        const columns = GRAIN_WIDTH / cellX;
        const rows = GRAIN_HEIGHT / cellY;
        const gx = x / cellX;
        const gy = y / cellY;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const tx = ease(gx - x0);
        const ty = ease(gy - y0);
        const at = (i: number, j: number) =>
          lattice(i % columns, j % rows, octave);
        const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
        const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
        value += (top * (1 - ty) + bottom * ty) * weight;
      });
      // Only the thinner half of the noise skips, so streaks are sparse.
      const skip = Math.min(1, Math.max(0, (0.58 - value) / 0.3));
      const index = (y * GRAIN_WIDTH + x) * 4;
      image.data[index] = red;
      image.data[index + 1] = green;
      image.data[index + 2] = blue;
      image.data[index + 3] = Math.round(skip * STREAK_ALPHA * 255);
    }
  }
  context.putImageData(image, 0, 0);
  const url = `url(${canvas.toDataURL()})`;
  grains.set(paper, url);
  return url;
}
