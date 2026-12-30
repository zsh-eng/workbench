// Sample a critically damped spring once at release. The compositor
// interpolates the keyframes at the display's own rate, without a JS timer.
// v is measured in multiples of the full travel per millisecond.
export function spring(from: number, to: number, v: number, ms: number) {
  const w = 10 / ms,
    offset = from - to,
    b = v + w * offset;
  const position = (t: number) => to + (offset + b * t) * Math.exp(-w * t);
  const velocity = (t: number) => (v - w * b * t) * Math.exp(-w * t);
  const count = Math.ceil(ms * 0.12);
  const points = Array.from({ length: count + 1 }, (_, i) =>
    i === count ? to : position((ms * i) / count),
  );
  return { points, position, velocity };
}
export function resist(pixels: number, limit: number) {
  return (pixels * 0.43) / (1 + (0.43 * Math.abs(pixels)) / limit);
}
