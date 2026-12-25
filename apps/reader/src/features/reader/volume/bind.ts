import frames from "./imprint.json";
import cloth from "./cloth.webp";
import stock from "./imprint.webp";

export interface Edition {
  title: string;
  author: string;
  cover?: string;
  passage?: string;
  chapter?: string;
}

function surface(width: number, height: number, willReadFrequently = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently })!;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  return ctx;
}

async function image(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

// Decode both 1800px sheets away from the first canvas draw. The toast
// can share them with an open book without pinning them for the session.
async function bitmap(url: string) {
  try {
    return await createImageBitmap(await (await fetch(url)).blob());
  } catch {
    return image(url);
  }
}

const loadSheets = () => Promise.all([bitmap(stock), bitmap(cloth)]);
type Sheets = Awaited<ReturnType<typeof loadSheets>>;
let decoded: WeakRef<Sheets> | undefined;
let loading: Promise<Sheets> | undefined;

export async function loadBindingSheets() {
  const shared = decoded?.deref();
  if (shared) return shared;
  loading ??= loadSheets()
    .then((sheets) => {
      decoded = new WeakRef(sheets);
      return sheets;
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

// Keep each line inside the print area, including titles without word spaces.
function typeset(
  ctx: CanvasRenderingContext2D,
  text: string,
  y: number,
  size: number,
  limit: number,
  marked = false,
) {
  const width = ctx.canvas.width - 38;
  ctx.font = "500 " + size + 'px "EB Garamond", Georgia, serif';
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().slice(0, 600).split(/\s+/)) {
    if (line && ctx.measureText(line + word).width > width) {
      lines.push(line);
      if (lines.length >= limit) {
        line = word;
        break;
      }
      line = "";
    }
    for (const char of word) {
      if (ctx.measureText(line + char).width > width) {
        lines.push(line);
        line = "";
      }
      line += char;
      if (lines.length >= limit) break;
    }
    line += " ";
    if (lines.length >= limit) break;
  }
  if (line.trim()) lines.push(line);
  const x = ctx.canvas.width / 2;
  const count = Math.min(lines.length, limit);
  for (let i = 0; i < count; i++) {
    const value =
      i === limit - 1 && count < lines.length ? lines[i]!.trimEnd() + "…" : lines[i]!.trimEnd();
    const baseline = y + (i - (count - 1) / 2) * size * 1.13;
    if (marked && i === Math.floor(count / 2)) {
      const w = Math.min(width, ctx.measureText(value).width) + 18;
      ctx.save();
      ctx.translate(x, baseline);
      ctx.rotate(-0.018);
      ctx.fillStyle = "#ffce528c";
      ctx.fillRect(-w / 2, -size * 0.37, w, size * 0.88);
      ctx.restore();
    }
    ctx.fillText(value, x, baseline, width);
  }
}

// A bookbinder would choose cloth to meet the jacket at its edges. Group
// nearby colours so type and small illustrations cannot muddy the result.
function clothDye(art: HTMLImageElement) {
  const size = 48;
  const ctx = surface(size, size, true);
  // Sample actual ink colours. Filtering blends fine gold tooling into
  // the backing and can give the same jacket different hues across engines.
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(art, 0, 0, size, size);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  const swatches = new Map<number, { weight: number; r: number; g: number; b: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!,
      g = pixels[i + 1]!,
      b = pixels[i + 2]!;
    const x = (i / 4) % size,
      y = Math.floor(i / 4 / size);
    const border = Math.min(x, y, size - x - 1, size - y - 1) < size / 8;
    const weight = (border ? 6 : 1) * (pixels[i + 3]! / 255);
    if (!weight) continue;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const swatch = swatches.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    swatch.weight += weight;
    swatch.r += weight * r;
    swatch.g += weight * g;
    swatch.b += weight * b;
    swatches.set(key, swatch);
  }
  const [winner] = [...swatches.values()].sort((a, b) => b.weight - a.weight);
  if (!winner) return;
  // A white jacket already contains its own lighting. Compensate for the
  // neutral grey in the Blender cloth pass, keeping the crease and weave.
  const white = Math.min(winner.r, winner.g, winner.b) / winner.weight;
  const lift = Math.max(0, (white - 215) / 40);
  const channel = (sum: number) => Math.min(255, 14 + sum / winner.weight);
  return { colour: `rgb(${channel(winner.r)} ${channel(winner.g)} ${channel(winner.b)})`, lift };
}

// Reader's Roman die from public/icon-small.svg, aligned to the same
// centre and scale as the raised mark in folio.py.
function stamp(night: boolean) {
  const ctx = surface(480, 800);
  ctx.translate(260, 382);
  ctx.scale(1.07, 1.16);
  ctx.translate(-200, -200);
  const mark = new Path2D(
    "M320.29 83.16H176.54C109.52 83.16 73.76 114.5 73.76 160.1 73.76 203.21 107.1 229.06 149.92 233.3 160.86 235.99 164.57 244.6 164.57 258.86 164.57 290.67 146.67 300.9 105.57 296L105.57 312H214V102H246V312H267V161C267 121 284 105 320.29 99Z",
  );
  ctx.shadowColor = "#170e0660";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = night ? "#1e1a17" : "#f7f3ea";
  ctx.fill(mark);
  ctx.fillStyle = "#e7361c";
  ctx.beginPath();
  ctx.arc(310, 289, 24, 0, Math.PI * 2);
  ctx.fill();
  return ctx.canvas;
}

// The print area in folio.py is 1.16 × 1.776. Its shape changes with the
// binding. Only unusually narrow or wide images need any exposed cloth.
const printRatio = 1.16 / 1.776;

function jacket(img: HTMLImageElement, ratio: number) {
  const ctx = surface(480, 800);
  ctx.beginPath();
  ctx.roundRect(0, 0, 480, 800, [3, 17, 17, 3]);
  ctx.clip();
  // Keep the publisher's full composition. Exposed margins show the cloth.
  const aspect = img.naturalWidth / img.naturalHeight;
  const w = 480 * Math.min(1, aspect / ratio);
  const h = 800 * Math.min(1, ratio / aspect);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (480 - w) / 2, (800 - h) / 2, w, h);
  // The left edge dips into the hinge. A narrow glint catches the fold.
  const fold = ctx.createLinearGradient(0, 0, 480, 0);
  fold.addColorStop(0, "#0006");
  fold.addColorStop(0.047, "#fff3");
  fold.addColorStop(0.12, "#fff0");
  fold.addColorStop(0.98, "#0001");
  fold.addColorStop(1, "#0004");
  ctx.fillStyle = fold;
  ctx.fillRect(0, 0, 480, 800);
  return ctx.canvas;
}

function pages(book: Edition, width: number) {
  const left = surface(Math.round(480 * width), 780);
  const right = surface(Math.round(400 * width), 780);
  left.fillStyle = right.fillStyle = "#32261e";
  typeset(left, book.title, 300, 69, 6);
  left.fillRect(left.canvas.width / 2 - 44, 570, 88, 3);
  typeset(left, book.author, 660, 42, 3);
  right.fillStyle = "#ab3826";
  typeset(right, "¶", 112, 72, 1);
  right.fillStyle = "#32261e";
  if (book.passage) typeset(right, book.passage, 420, book.passage.length < 32 ? 62 : 43, 10, true);
  else typeset(right, book.chapter || book.author || book.title, 404, 50, 8);
  return { left: left.canvas, right: right.canvas };
}

// The Blender camera is orthographic. Each surface stores the bottom-left
// corner then a row of top edges. One affine projection per narrow strip
// follows the page curl without stretching the type as the leaf turns.
function print(ctx: CanvasRenderingContext2D, texture: HTMLCanvasElement, points: number[][]) {
  const [[bx, by], [tx, ty]] = points as [Pair, Pair, ...Pair[]];
  const w = texture.width / (points.length - 2);
  const dx = bx - tx,
    dy = by - ty;
  const s = ctx.canvas.width;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i] as Pair;
    const [u, v] = points[i + 1] as Pair;
    if ((u - x) * dy <= (v - y) * dx) continue; // The printed side faces away.
    ctx.save();
    ctx.transform(
      ((u - x) * s) / w,
      ((v - y) * s) / w,
      (dx * s) / texture.height,
      (dy * s) / texture.height,
      x * s,
      y * s,
    );
    ctx.drawImage(texture, (i - 1) * w, 0, w, texture.height, 0, 0, w, texture.height);
    ctx.restore();
  }
}
type Pair = [number, number];

export const lastFrame = frames.length - 1;

// In an orthographic view the spine and the back board form a stable basis
// even while the front cover is edge-on. Scale across the spine in that
// basis so the jacket, pages, ribbon and their shadows stay registered.
function fitBinding(ctx: CanvasRenderingContext2D, frame: number, width: number) {
  if (width === 1) return;
  const page = frames[frame]!.right;
  const [bottom, top] = page as [Pair, Pair, ...Pair[]];
  // Use the full chord. The tangent at the gutter follows the curl.
  const edge = page.at(-1) as Pair;
  const x = edge[0] - top[0],
    y = edge[1] - top[1];
  const u = bottom[0] - top[0],
    v = bottom[1] - top[1];
  const k = (width - 1) / (x * v - y * u);
  const center = ctx.canvas.width / 2;
  // A closed book has spare room at the sides. Ease back as it opens.
  const zoom = Math.min(1 / width + 0.105 * Math.max(0, 1 - frame / 12), 1);
  ctx.translate(center, center);
  ctx.scale(zoom, zoom);
  ctx.transform(1 + k * x * v, k * y * v, -k * x * u, 1 - k * y * u, 0, 0);
  ctx.translate(-center, -center);
}

export async function bind(book: Edition, night: boolean) {
  const [sheets, art] = await Promise.all([
    loadBindingSheets(),
    book.cover ? image(book.cover).catch(() => undefined) : undefined,
    document.fonts.load('500 16px "EB Garamond"').catch(() => undefined),
  ]);
  const colour = art && clothDye(art);
  const ratio =
    art && colour
      ? Math.min(1.6, Math.max(0.36, art.naturalWidth / art.naturalHeight))
      : printRatio;
  const width = ratio / printRatio;
  const cover = art && colour ? jacket(art, ratio) : stamp(night);
  const dye = colour?.colour ?? (night ? "#ffe6bb" : undefined);
  let inside: ReturnType<typeof pages> | undefined;
  const tile = sheets[0].width / 5;
  const board = surface(tile, tile);
  return (canvas: HTMLCanvasElement, frame: number) => {
    const ctx = canvas.getContext("2d")!;
    const s = canvas.width;
    const pose = frames[frame]!;
    ctx.resetTransform();
    ctx.clearRect(0, 0, s, s);
    fitBinding(ctx, frame, width);
    const x = (frame % 5) * tile,
      y = Math.floor(frame / 5) * tile;
    ctx.drawImage(sheets[0], x, y, tile, tile, 0, 0, s, s);
    if (dye) {
      // Tint only the woven surfaces. Let some of the ink pass through
      // to keep the highlights in the hinge even on very dark covers.
      board.save();
      board.fillStyle = dye;
      board.fillRect(0, 0, tile, tile);
      board.globalCompositeOperation = "multiply";
      board.drawImage(sheets[1], x, y, tile, tile, 0, 0, tile, tile);
      if (colour?.lift) {
        board.globalCompositeOperation = "screen";
        board.fillStyle = `rgba(255,255,255,${0.5 * colour.lift})`;
        board.fillRect(0, 0, tile, tile);
      }
      board.globalCompositeOperation = "destination-in";
      board.drawImage(sheets[1], x, y, tile, tile, 0, 0, tile, tile);
      board.restore();
      ctx.save();
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = colour ? 0.86 + 0.14 * colour.lift : 0.98;
      ctx.drawImage(board.canvas, 0, 0, s, s);
      ctx.restore();
    }
    ctx.save();
    // The turning leaves uncover the right page before the title settles.
    ctx.globalCompositeOperation = "multiply";
    // Mask the text behind the trailing leaf. Its free edge sweeps right
    // to left in camera space, parallel to the spine.
    if (frame >= 8) {
      inside ??= pages(book, width);
      ctx.save();
      const [x, y] = pose.left[1] as Pair;
      const [bottomX, bottomY] = pose.left[0] as Pair;
      const dx = bottomX - x,
        dy = bottomY - y;
      const edge = x - (y * dx) / dy + (frame < 13 ? 0.04 : 0);
      ctx.beginPath();
      ctx.moveTo(edge * s, 0);
      ctx.lineTo(s, 0);
      ctx.lineTo(s, s);
      ctx.lineTo((edge + dx / dy) * s, s);
      ctx.clip();
      print(ctx, inside.right, pose.right);
      ctx.restore();
    }
    if (frame > 13 && inside) {
      ctx.globalAlpha = Math.min(1, (frame - 13) / 3);
      print(ctx, inside.left, pose.left);
    }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.97;
    print(ctx, cover, pose.cover);
    ctx.restore();
  };
}
