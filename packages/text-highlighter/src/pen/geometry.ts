/**
 * The shape of a highlighter's stroke along one line of text, after
 * Highlighters (github.com/JaceThings/Highlighters, MIT): a band a little
 * longer than the words, its long edges wavering as a felt tip's do, its
 * ends cut on the slant of a chisel tip and rounded where the felt is worn,
 * and its ink pooled where the tip touched down and lifted off.
 *
 * A hand, not a ruler, draws it: each stroke reaches a little more or less
 * past the words, each end of it is cut at its own slant, the stroke turns
 * a fraction of a degree against the line, and the hand presses a little
 * harder or lighter from line to line and along the stroke.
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
 * How a hand draws a stroke: the play that makes it a hand's, not a
 * ruler's. Reader's own hand is `DEFAULT_HAND`; a stroke drawn with no hand
 * is drawn with it. Lengths are in CSS px, angles in degrees.
 */
export interface PenHand {
  /**
   * How far a long edge wavers, up and down, every `EDGE_SEGMENT_PX`. An
   * underline's or strike's band wavers less, as it is narrow.
   */
  edgeWave: number;
  /** How far a stroke runs past the first and last letter, on average. */
  overshoot: number;
  /** The play in that, either way: a hand runs further, or stops short. */
  overshootJitter: number;
  /**
   * The chisel's angle to the line: the ends' slant. Highlighters' own
   * page draws about 12°, well under the library's default of 35°, which
   * leans like italics at a book's size.
   */
  chiselAngle: number;
  /** The play in each end's slant: a hand cuts each end a little apart. */
  chiselJitter: number;
  /** How far a stroke turns against the line of text, at most. */
  tilt: number;
  /**
   * The hand's pressure: a stroke is up to this much taller or shorter
   * from line to line, about its centre, and tapers along its length.
   */
  pressure: number;
  /**
   * How far a highlight reaches above and below the letters' box, so the
   * strokes of a highlight's neighbouring lines meet, the lower one's wavy
   * edge over the upper's. The ink does not double there: a blend mode for
   * it made the strokes' raster costlier in every frame they move in.
   */
  verticalPad: number;
}

/** Reader's hand: a hand runs up to 4 px past the words, or stops 1 px short. */
export const DEFAULT_HAND: Readonly<PenHand> = Object.freeze({
  edgeWave: 1.4,
  overshoot: 1.5,
  overshootJitter: 2.5,
  chiselAngle: 12,
  chiselJitter: 4,
  tilt: 0.3,
  pressure: 0.8,
  verticalPad: 2.2,
});

/**
 * The hand's taper along a stroke: each long edge moves by up to `TAPER`
 * of the pressure, out at one end and in at the other. A band is narrow,
 * so it takes about a third of the pressure.
 */
const TAPER = 0.8;
const BAND_PRESSURE = 0.35;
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
/** A wave in the long edges every this many px. */
const EDGE_SEGMENT_PX = 22;
/** A band's edges waver less than a highlight's: 0.95 px to its 1.4. */
const BAND_WAVE_SHARE = 0.95 / 1.4;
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
 * strokes don't waver in step with each other. The edge runs from `fromY`
 * at the stroke's start to `toY` at its end, as the hand's pressure tapers.
 */
function edge(
  from: number,
  width: number,
  fromY: number,
  toY: number,
  seed: number,
  wave: number,
): Vertex[] {
  const vertices: Vertex[] = [];
  const first = Math.ceil((from + 0.5) / EDGE_SEGMENT_PX);
  const last = Math.floor((from + width - 0.5) / EDGE_SEGMENT_PX);
  for (let index = first; index <= last; index++) {
    const x = index * EDGE_SEGMENT_PX - from;
    const y =
      fromY +
      (toY - fromY) * (x / width) +
      hashJitter(seed + index * 17) * wave +
      hashJitter(seed + index * 17 + 911) * wave * EDGE_ROUGHNESS;
    vertices.push({ x, y });
  }
  return vertices;
}

/** A path's commands, each with its points: a move, a line or a curve. */
type Command = ["M" | "L", Vertex] | ["Q", Vertex, Vertex];

/** Quadratic curves through the edge's midpoints, from inside `min`–`max`. */
function smooth(
  vertices: Vertex[],
  min: number,
  max: number,
  end: Vertex,
): Command[] {
  const inside = vertices.filter((vertex) => vertex.x > min && vertex.x < max);
  if (!inside.length) return [["L", end]];
  return inside.map((vertex, index) => {
    const next = inside[index + 1];
    const to = next
      ? { x: (vertex.x + next.x) / 2, y: (vertex.y + next.y) / 2 }
      : end;
    return ["Q", vertex, to];
  });
}

/** The point `distance` from `from` toward `to`, at most halfway. */
function toward(from: Vertex, to: Vertex, distance: number): Vertex {
  const t = Math.min(
    0.5,
    distance / (Math.hypot(to.x - from.x, to.y - from.y) || 1),
  );
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

/**
 * The outline, from its four corners: the top edge left to right, the end
 * down its slant, the bottom edge back, the start up its slant. Each end
 * leans by its own slant, and each corner is rounded by `radius`.
 */
function outline(
  corners: {
    startTop: Vertex;
    startBottom: Vertex;
    endTop: Vertex;
    endBottom: Vertex;
  },
  radius: number,
  top: Vertex[],
  bottom: Vertex[],
): Command[] {
  const { startTop, startBottom, endTop, endBottom } = corners;
  const at = (corner: Vertex, dx: number) => ({
    x: corner.x + dx,
    y: corner.y,
  });
  return [
    ["M", at(startTop, radius)],
    ...smooth(top, startTop.x + radius, endTop.x - radius, at(endTop, -radius)),
    ["Q", endTop, toward(endTop, endBottom, radius)],
    ["L", toward(endBottom, endTop, radius)],
    ["Q", endBottom, at(endBottom, -radius)],
    ...smooth(
      [...bottom].reverse(),
      startBottom.x + radius,
      endBottom.x - radius,
      at(startBottom, radius),
    ),
    ["Q", startBottom, toward(startBottom, startTop, radius)],
    ["L", toward(startTop, startBottom, radius)],
    ["Q", startTop, at(startTop, radius)],
  ];
}

const n = (value: number) => value.toFixed(2);

/** The commands as a CSS `path()`, closed. */
function cssPath(commands: Command[]): string {
  const parts = commands.map(([command, ...points]) =>
    [command, ...points.map(({ x, y }) => `${n(x)} ${n(y)}`)].join(" "),
  );
  return `path("${parts.join(" ")} Z")`;
}

/** The ends' corners: a bullet's are as round as the stroke is high. */
function cornerRadius(nib: PenNib, height: number): number {
  if (nib === "bullet") return height / 2;
  if (nib === "fine") return Math.min(CORNER_RADIUS_PX, height * 0.25);
  return CORNER_RADIUS_PX;
}

/**
 * One line's stroke, from one nib, as one mark, in a hand. The box holds
 * the whole stroke, its waves, taper and turn included, so none of it is
 * cut flat.
 */
export function strokeShape(
  line: StrokeLine,
  seed: number,
  nib: PenNib = "chisel",
  mark: HighlightMark = "highlight",
  hand: Readonly<PenHand> = DEFAULT_HAND,
): StrokeShape {
  const jitter = (salt: number) => hashJitter(seed + salt);
  const band = mark !== "highlight";
  const core = Math.max(BAND_CORE_MIN_PX, line.height * BAND_CORE);
  // The hand presses harder or lighter on this line, and more at one end.
  const pressure = hand.pressure * (band ? BAND_PRESSURE : 1);
  const swell = jitter(501) * pressure;
  const taper = jitter(502) * pressure * TAPER;
  const height =
    (band ? core + BAND_PAD_PX * 2 : line.height + hand.verticalPad * 2) +
    swell;
  // An underline's core sits on the foot of the letters' box, its wet edge
  // just below it. However the hand presses, the stroke keeps its centre.
  const top =
    mark === "underline"
      ? line.top + line.height - core - BAND_PAD_PX - swell / 2
      : mark === "strike"
        ? line.top + line.height * STRIKE_CENTRE - height / 2
        : line.top - hand.verticalPad - swell / 2;
  // Each end is cut at its own slant.
  const slant = (salt: number) =>
    nib === "chisel"
      ? ((hand.chiselAngle + jitter(salt) * hand.chiselJitter) / 90) *
        height *
        0.9
      : 0;
  const startSlant = slant(601);
  const endSlant = slant(602);
  // The slant takes some of each end, so the ends reach a little further.
  const before =
    hand.overshoot + jitter(0) * hand.overshootJitter + startSlant / 2;
  const after =
    hand.overshoot + jitter(11) * hand.overshootJitter + endSlant / 2;
  const left = line.left - before;
  const width = Math.max(1, line.width + before + after);
  const wave = band ? hand.edgeWave * BAND_WAVE_SHARE : hand.edgeWave;
  const commands = outline(
    {
      startTop: { x: startSlant, y: taper / 2 },
      startBottom: { x: 0, y: height - taper / 2 },
      endTop: { x: width, y: -taper / 2 },
      endBottom: { x: width - endSlant, y: height + taper / 2 },
    },
    Math.max(
      0,
      Math.min(
        cornerRadius(nib, height),
        (width - startSlant - endSlant) / 2,
        height / 2,
      ),
    ),
    edge(left, width, taper / 2, -taper / 2, seed + 200, wave),
    edge(left, width, height - taper / 2, height + taper / 2, seed + 300, wave),
  );

  // The stroke turns about its centre against the line of text.
  const angle = (jitter(701) * hand.tilt * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const turn = ({ x, y }: Vertex): Vertex => {
    const [dx, dy] = [x - width / 2, y - height / 2];
    return {
      x: width / 2 + dx * cos - dy * sin,
      y: height / 2 + dx * sin + dy * cos,
    };
  };
  const turned = commands.map(
    ([command, ...points]) => [command, ...points.map(turn)] as Command,
  );
  // A curve stays inside its points, so a box round the points holds it.
  const points = turned.flatMap(([, ...points]) => points);
  const minX = Math.min(0, ...points.map((point) => point.x));
  const minY = Math.min(0, ...points.map((point) => point.y));
  const maxX = Math.max(width, ...points.map((point) => point.x));
  const maxY = Math.max(height, ...points.map((point) => point.y));
  const placed = turned.map(
    ([command, ...points]) =>
      [
        command,
        ...points.map(({ x, y }) => ({ x: x - minX, y: y - minY })),
      ] as Command,
  );

  const end = 1 + 0.7 * POOL_BUILDUP;
  return {
    left: left + minX,
    top: top + minY,
    width: maxX - minX,
    height: maxY - minY,
    clipPath: cssPath(placed),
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
