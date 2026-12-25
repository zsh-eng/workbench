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

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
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
  const ctx = surface(size, size);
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
    const weight = (border ? 3 : 1) * (pixels[i + 3]! / 255);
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
  // Leave a little light in the shadows and keep white paper closer to linen.
  const channel = (sum: number) => Math.min(245, 14 + sum / winner.weight);
  return `rgb(${channel(winner.r)} ${channel(winner.g)} ${channel(winner.b)})`;
}

// Reader's Roman die from public/icon-small.svg, aligned to the same
// centre and scale as the raised mark in folio.py.
function stamp(night: boolean) {
  const ctx = surface(480, 800);
  ctx.translate(240, 382);
  ctx.scale(1.2, 1.18);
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

function jacket(img: HTMLImageElement) {
  const ctx = surface(480, 800);
  ctx.beginPath();
  ctx.roundRect(0, 0, 480, 800, [3, 17, 17, 3]);
  ctx.clip();
  // Keep the publisher's full composition. Exposed margins show the cloth.
  const scale = Math.min(480 / img.naturalWidth, 800 / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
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

function pages(book: Edition) {
  const left = surface(480, 780);
  const right = surface(400, 780);
  left.fillStyle = right.fillStyle = "#32261e";
  typeset(left, book.title, 300, 69, 6);
  left.fillRect(196, 570, 88, 3);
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
    ctx.setTransform(
      ((u - x) * s) / w,
      ((v - y) * s) / w,
      (dx * s) / texture.height,
      (dy * s) / texture.height,
      x * s,
      y * s,
    );
    ctx.drawImage(texture, (i - 1) * w, 0, w, texture.height, 0, 0, w, texture.height);
  }
}
type Pair = [number, number];

export const lastFrame = frames.length - 1;

export async function bind(book: Edition, night: boolean) {
  const [paper, fabric, art] = await Promise.all([
    image(stock),
    image(cloth),
    book.cover ? image(book.cover).catch(() => undefined) : undefined,
    document.fonts.load('500 16px "EB Garamond"').catch(() => undefined),
  ]);
  const colour = art && clothDye(art);
  const cover = art && colour ? jacket(art) : stamp(night);
  const dye = colour ?? (night ? "#ffe6bb" : undefined);
  const { left, right } = pages(book);
  const tile = paper.width / 5;
  const board = surface(tile, tile);
  return (canvas: HTMLCanvasElement, frame: number) => {
    const ctx = canvas.getContext("2d")!;
    const s = canvas.width;
    const pose = frames[frame]!;
    ctx.resetTransform();
    ctx.clearRect(0, 0, s, s);
    const x = (frame % 5) * tile,
      y = Math.floor(frame / 5) * tile;
    ctx.drawImage(paper, x, y, tile, tile, 0, 0, s, s);
    if (dye) {
      // Tint only the woven surfaces. Let some of the ink pass through
      // to keep the highlights in the hinge even on very dark covers.
      board.save();
      board.fillStyle = dye;
      board.fillRect(0, 0, tile, tile);
      board.globalCompositeOperation = "multiply";
      board.drawImage(fabric, x, y, tile, tile, 0, 0, tile, tile);
      board.globalCompositeOperation = "destination-in";
      board.drawImage(fabric, x, y, tile, tile, 0, 0, tile, tile);
      board.restore();
      ctx.save();
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = colour ? 0.86 : 0.98;
      ctx.drawImage(board.canvas, 0, 0, s, s);
      ctx.restore();
    }
    ctx.save();
    // The turning leaves uncover the right page before the title settles.
    ctx.globalCompositeOperation = "multiply";
    // Mask the text behind the trailing leaf. Its free edge sweeps right
    // to left in camera space, parallel to the spine.
    if (frame >= 8) {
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
      print(ctx, right, pose.right);
      ctx.restore();
    }
    ctx.globalAlpha = Math.min(1, Math.max(0, (frame - 13) / 3));
    print(ctx, left, pose.left);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.97;
    print(ctx, cover, pose.cover);
    ctx.restore();
  };
}
