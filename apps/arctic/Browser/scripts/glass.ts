export {};
// Offline render. Run from Browser with bun scripts/glass.ts (requires cwebp).
// Orthographic camera over a curved, reeded glass plate. Refract each
// wavelength through the front and back faces onto a lit studio backdrop.
const width = 1440,
  height = 1040;
const pixels = new Uint8Array(width * height * 3);
const { sin, cos, pow, exp, sqrt, PI } = Math;
const bell = (x: number) => exp(-x * x);
function ray(x: number, y: number, channel: number) {
  const u = x - 0.38,
    v = y - 0.54;
  const phase =
    2 *
    PI *
    (13 * (u + 0.36 * v) +
      4 * v * v -
      1.85 * u * u +
      0.36 * sin(5 * u + 2 * v));
  const slope = 0.58 * sin(phase) + 0.19 * sin(phase * 2);
  const dx = slope * (1 - 0.28 * u + 0.14 * cos(5 * u + 2 * v)) + 0.29 * v;
  const dy =
    slope * (0.36 + 0.62 * v + 0.055 * cos(5 * u + 2 * v)) +
    0.29 * u +
    0.18 * sin(7 * v);
  const nz = 1 / sqrt(1 + dx * dx + dy * dy);
  const eta = 1 / (1.5 + 0.014 * channel);
  const t = (eta * nz - sqrt(1 - eta * eta * (1 - nz * nz))) * nz;
  const tx = t * dx,
    ty = t * dy;
  const distance =
    0.06 / sqrt(1 - tx * tx - ty * ty) +
    0.46 / sqrt(eta * eta - tx * tx - ty * ty);
  const a = x + distance * tx,
    b = y + distance * ty;
  const blue = bell((b - 0.22 + 0.26 * a) / 0.41);
  const deep = bell((b - 0.64 + 0.19 * a) / 0.23);
  const apricot = bell((b - 0.95 + 0.54 * a - 0.16 * sin(5 * a)) / 0.22);
  const white = bell((b - 1 + 0.37 * a) / 0.053);
  const pink = bell((a - 0.9 + 0.29 * b) / 0.27);
  const backdrop =
    [0.012, 0.025, 0.09][channel]! +
    blue * [0.025, 0.24, 0.93][channel]! +
    deep * [0.08, 0.59, 0.76][channel]! +
    apricot * [1, 0.24, 0.045][channel]! +
    white * [0.93, 0.57, 0.21][channel]! +
    pink * [0.48, 0.035, 0.18][channel]!;
  const rx = 2 * dx * nz * nz,
    ry = 2 * dy * nz * nz;
  const reflection =
    0.02 +
    5 * bell((rx + 0.68 + ry * 0.34) / 0.04) +
    1.3 * bell((rx - 0.5) / 0.18) +
    13 * bell((ry - 0.3 + rx * 0.17) / 0.018) +
    1.7 * bell((ry + 0.35) / 0.11);
  const fresnel = 0.043 + 0.957 * pow(1 - nz, 5);
  return (1 - fresnel) * backdrop + fresnel * reflection;
}
for (let j = 0; j < height; j++)
  for (let i = 0; i < width; i++) {
    for (let c = 0; c < 3; c++) {
      let light = 0;
      for (let k = 0; k < 4; k++)
        light += ray(
          (i + 0.25 + 0.5 * (k % 2)) / width,
          (j + 0.25 + 0.5 * (k >> 1)) / height,
          c,
        );
      pixels[(j * width + i) * 3 + c] = Math.round(
        255 * pow(1 - exp(-light * 0.34), 1 / 2.2),
      );
    }
  }
const header = new TextEncoder().encode(
  "P6\n" + width + " " + height + "\n255\n",
);
const result = Bun.spawnSync(
  ["cwebp", "-quiet", "-q", "92", "-o", "src/artwork/glass.webp", "--", "-"],
  { stdin: Buffer.concat([header, pixels]) },
);
if (!result.success) throw Error(result.stderr.toString());
