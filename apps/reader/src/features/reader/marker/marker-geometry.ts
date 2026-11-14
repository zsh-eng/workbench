/**
 * The shape of a highlighter's stroke along one line of text, after
 * Highlighters (github.com/JaceThings/Highlighters, MIT): a band a little
 * longer than the words, its long edges wavering as a felt tip's do, its
 * ends cut on the slant of a chisel tip and rounded where the felt is worn,
 * and its ink pooled where the tip touched down and lifted off.
 *
 * Two choices, as Highlighters makes them. The nib shapes the stroke's
 * ends: a chisel slants them, a bullet rounds them, a fine nib leaves them
 * nearly square. The mark says where the stroke lies: over the words as a
 * highlight, in a fine line under them, or through them.
 *
 * Pure and seeded, so a line and a seed always draw the same stroke.
 */

export type PenNib = "chisel" | "bullet" | "fine";

export function isPenNib(value: unknown): value is PenNib {
  return value === "chisel" || value === "bullet" || value === "fine";
}

export type HighlightMark = "highlight" | "underline" | "strike";

export function isHighlightMark(value: unknown): value is HighlightMark {
  return value === "highlight" || value === "underline" || value === "strike";
}

/** A line's run of highlighted text, in the layer's CSS px. */
export interface StrokeLine {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StrokeShape {
  left: number;
  top: number;
  width: number;
  height: number;
  /** A CSS clip-path for the box: the stroke's outline. */
  clipPath: string;
  /** The ink along the stroke as alphas, start to end, for `inkGradient`. */
  pool: readonly InkStop[];
}

export interface InkStop {
  /** CSS length along the stroke. */
  at: string;
  alpha: number;
}

/**
 * The chisel's angle to the line: the ends' slant. Highlighters' own page
 * draws about this, well under the library's default of 35°, which leans
 * like italics at a book's size.
 */
const CHISEL_ANGLE_DEG = 12;
/**
 * An underline or strike is a narrower band of the same ink, as
 * Highlighters draws it: a core an eighth of the line high, at least 2 px,
 * and a little wet ink either side of it.
 */
const BAND_CORE = 0.12;
const BAND_CORE_MIN_PX = 2;
const BAND_PAD_PX = 2;
/** A strike runs through the middle of the lower-case letters. */
const STRIKE_CENTRE = 0.58;
/** How far the stroke runs past the first and last letter, and its play. */
const OVERSHOOT_PX = 1.5;
const OVERSHOOT_JITTER_PX = 1;
/** The band reaches this far above and below the letters' box. */
const VERTICAL_PAD_PX = 1;
/** A wave in the long edges every this many px, this high. */
const EDGE_SEGMENT_PX = 22;
const EDGE_WAVE_PX = 0.9;
/** A band is narrow, so its edges waver less. */
const BAND_WAVE_PX = 0.6;
/** Finer unevenness on top of the wave, as a share of it. */
const EDGE_ROUGHNESS = 0.45;
const CORNER_RADIUS_PX = 3;
/** Extra ink where the tip lands and lifts, and how much thins on the way. */
const POOL_BUILDUP = 0.12;
const FLOW_FADE = 0.1;

/** -1 to 1, the same for the same seed. */
export function hashJitter(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return (x - Math.floor(x)) * 2 - 1;
}

/** A number for a text, for seeding: FNV-1a. */
export function seedOf(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return value >>> 0;
}

interface Vertex {
  x: number;
  y: number;
}

/**
 * A long edge's wavering, on a grid fixed to the page, so neighbouring
 * strokes don't waver in step with each other.
 */
function edge(
  from: number,
  to: number,
  baseY: number,
  seed: number,
  wave: number,
): Vertex[] {
  const vertices: Vertex[] = [];
  const first = Math.ceil((from + 0.5) / EDGE_SEGMENT_PX);
  const last = Math.floor((to - 0.5) / EDGE_SEGMENT_PX);
  for (let index = first; index <= last; index++) {
    const y =
      baseY +
      hashJitter(seed + index * 17) * wave +
      hashJitter(seed + index * 17 + 911) * wave * EDGE_ROUGHNESS;
    vertices.push({ x: index * EDGE_SEGMENT_PX - from, y });
  }
  return vertices;
}

const n = (value: number) => value.toFixed(2);

/** Quadratic curves through the edge's midpoints, from inside `min`–`max`. */
function smooth(
  vertices: Vertex[],
  min: number,
  max: number,
  endX: number,
  endY: number,
): string {
  const inside = vertices.filter((vertex) => vertex.x > min && vertex.x < max);
  let path = "";
  inside.forEach((vertex, index) => {
    const next = inside[index + 1];
    const [toX, toY] = next
      ? [(vertex.x + next.x) / 2, (vertex.y + next.y) / 2]
      : [endX, endY];
    path += `Q ${n(vertex.x)} ${n(vertex.y)} ${n(toX)} ${n(toY)} `;
  });
  return path || `L ${n(endX)} ${n(endY)} `;
}

/**
 * The outline: the top edge left to right, the end down its slant, the
 * bottom edge back, the start up its slant. Both ends lean the same way,
 * as one chisel tip draws them.
 */
function outline(
  width: number,
  height: number,
  slant: number,
  cornerRadius: number,
  top: Vertex[],
  bottom: Vertex[],
): string {
  const radius = Math.max(
    0,
    Math.min(cornerRadius, (width - slant) / 2, height / 2),
  );
  const topStart = slant + radius;
  const topEnd = width - radius;
  const bottomStart = width - slant - radius;
  const bottomEnd = radius;
  return (
    `path("M ${n(topStart)} 0 ` +
    smooth(top, topStart, topEnd, topEnd, 0) +
    `Q ${n(width)} 0 ${n(width)} ${n(radius)} ` +
    `L ${n(width - slant)} ${n(height - radius)} ` +
    `Q ${n(width - slant)} ${n(height)} ${n(bottomStart)} ${n(height)} ` +
    smooth([...bottom].reverse(), bottomEnd, bottomStart, bottomEnd, height) +
    `Q 0 ${n(height)} 0 ${n(height - radius)} ` +
    `L ${n(slant)} ${n(radius)} ` +
    `Q ${n(slant)} 0 ${n(topStart)} 0 Z")`
  );
}

/** The ends' corners: a bullet's are as round as the stroke is high. */
function cornerRadius(nib: PenNib, height: number): number {
  if (nib === "bullet") return height / 2;
  if (nib === "fine") return Math.min(CORNER_RADIUS_PX, height * 0.25);
  return CORNER_RADIUS_PX;
}

/** One line's stroke, from one nib, as one mark. */
export function strokeShape(
  line: StrokeLine,
  seed: number,
  nib: PenNib = "chisel",
  mark: HighlightMark = "highlight",
): StrokeShape {
  const over = (salt: number) =>
    OVERSHOOT_PX + hashJitter(seed + salt) * OVERSHOOT_JITTER_PX;
  const band = mark !== "highlight";
  const core = Math.max(BAND_CORE_MIN_PX, line.height * BAND_CORE);
  const height = band
    ? core + BAND_PAD_PX * 2
    : line.height + VERTICAL_PAD_PX * 2;
  // An underline's core sits on the foot of the letters' box, its wet edge
  // just below it.
  const top =
    mark === "underline"
      ? line.top + line.height - core - BAND_PAD_PX
      : mark === "strike"
        ? line.top + line.height * STRIKE_CENTRE - height / 2
        : line.top - VERTICAL_PAD_PX;
  const slant = nib === "chisel" ? (CHISEL_ANGLE_DEG / 90) * height * 0.9 : 0;
  // The slant takes some of each end, so the ends reach a little further.
  const before = over(0) + slant / 2;
  const after = over(11) + slant / 2;
  const left = line.left - before;
  const width = Math.max(1, line.width + before + after);
  const wave = band ? BAND_WAVE_PX : EDGE_WAVE_PX;
  const wavy = (baseY: number, salt: number) =>
    edge(left, left + width, baseY, seed + salt, wave);
  const end = 1 + 0.7 * POOL_BUILDUP;
  return {
    left,
    top,
    width,
    height,
    clipPath: outline(
      width,
      height,
      slant,
      cornerRadius(nib, height),
      wavy(0, 200),
      wavy(height, 300),
    ),
    pool: [
      { at: "2px", alpha: end },
      { at: "min(10px, 40%)", alpha: 1 },
      { at: "max(calc(100% - 10px), 60%)", alpha: 1 - FLOW_FADE },
      { at: "calc(100% - 2px)", alpha: end * (1 - FLOW_FADE) },
    ],
  };
}

/** The pool as a CSS background in `colour`, its fullest stop opaque. */
export function inkGradient(pool: readonly InkStop[], colour: string): string {
  const most = Math.max(...pool.map((stop) => stop.alpha));
  const stops = pool.map(
    (stop) =>
      `color-mix(in srgb, ${colour} ${Math.round((stop.alpha / most) * 100)}%, transparent) ${stop.at}`,
  );
  return `linear-gradient(86deg, ${stops.join(", ")})`;
}
