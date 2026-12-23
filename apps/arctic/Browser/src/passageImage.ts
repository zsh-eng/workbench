import { find, textOf, type Quote } from "@workbench/arctic-web/anchor";

export type Excerpt = {
  name: string;
  before: string;
  exact: string;
  after: string;
};

export function plain(exact: string): Excerpt {
  return { name: "Quote", before: "", exact, after: "" };
}

// Use the same anchor as the reader. Prefix and suffix are only hints and
// may stop in the middle of a word. Never publish them as article text.
export function surrounding(html: string, quote: Quote) {
  const template = document.createElement("template");
  template.innerHTML = "<div>" + html + "</div>";
  const root = template.content.firstElementChild!;
  const range = find(root, textOf(root), quote);
  return range ? contextOf(range) : [];
}

export function contextOf(range: Range): Excerpt[] {
  const block = "p,li,blockquote,figcaption,h1,h2,h3,h4,pre,td";
  const first = range.startContainer.parentElement?.closest(block);
  const last = range.endContainer.parentElement?.closest(block);
  if (!first || !last) return [];
  const left = range.cloneRange(),
    right = range.cloneRange();
  left.selectNodeContents(first);
  left.setEnd(range.startContainer, range.startOffset);
  right.selectNodeContents(last);
  right.setStart(range.endContainer, range.endOffset);
  const before = left.toString(),
    after = right.toString(),
    exact = range.toString();
  // DOM ranges concatenate adjacent blocks. Keep a word boundary in
  // the export without changing the anchor that the phone saved.
  const fragment = range.cloneContents();
  for (const node of fragment.querySelectorAll(block + ",br")) node.after("\n");
  const readable = fragment.textContent?.replace(/\n$/, "") || exact;
  const quote = plain(readable);
  if (!(before + after).trim()) return [quote];
  const paragraph = { name: "Paragraph", before, exact: readable, after };
  if (first !== last || !Intl.Segmenter) return [quote, paragraph];
  const segments = new Intl.Segmenter(undefined, {
    granularity: "sentence",
  }).segment(before + exact + after);
  const start = segments.containing(before.length);
  const end = segments.containing(before.length + exact.length - 1);
  if (!start || !end) return [quote, paragraph];
  const sentence = {
    name: "Sentence",
    exact: readable,
    before: before.slice(start.index),
    after: after.slice(
      0,
      end.index + end.segment.length - before.length - exact.length,
    ),
  };
  if (
    !(sentence.before + sentence.after).trim() ||
    (sentence.before === before && sentence.after === after)
  )
    return [quote, paragraph];
  return [quote, sentence, paragraph];
}

export const words = (part: Excerpt) =>
  (part.before + part.exact + part.after).trim();

// The preview canvas is also the PNG. Use measured advances for both the
// line breaks and the wash, including selections that begin inside a word.
export function drawPassage(canvas: HTMLCanvasElement, part: Excerpt) {
  const ctx = canvas.getContext("2d");
  const text = words(part);
  if (!ctx || !text || text.length > 3600) return false;
  const normal = (s: string) => s.replace(/\s+/g, " ");
  const copy = normal(text);
  const from = normal(part.before.trimStart()).length;
  const to = copy.length - normal(part.after.trimEnd()).length;
  const size = copy.length < 100 ? 64 : copy.length < 280 ? 55 : 46;
  const font = `${size}px "Iowan Old Style", Charter, Georgia, serif`;
  const step = Math.round(size * 1.42),
    margin = 124,
    width = 1200;
  ctx.font = font;
  const measure = (s: string) => ctx.measureText(s).width;
  const lines: { start: number; text: string }[] = [];
  let line = "",
    start = 0;
  const flush = () => {
    lines.push({ start, text: line.trimEnd() });
    start += line.length;
    line = "";
  };
  const fits = (s: string) => measure(s) <= width - 2 * margin;
  for (const word of copy.match(/\S+ ?/gu) ?? []) {
    if (line && !fits(line + word.trimEnd())) flush();
    if (fits(word.trimEnd())) line += word;
    else {
      // Long URLs and scripts without inter-word spaces.
      for (const c of word) {
        if (line && c !== " " && !fits(line + c)) flush();
        line += c;
      }
    }
  }
  if (line) flush();
  // Balance the last pair of lines in a short excerpt. A single word
  // stranded on the second line dominates a small image.
  if (lines.length >= 2 && lines.length <= 6) {
    const last = lines.at(-1)!,
      prior = lines.at(-2)!;
    while (
      prior.text.includes(" ") &&
      last.start === prior.start + prior.text.length + 1
    ) {
      const i = prior.text.lastIndexOf(" ");
      const a = prior.text.slice(0, i),
        b = prior.text.slice(i + 1) + " " + last.text;
      if (
        !fits(b) ||
        Math.abs(measure(a) - measure(b)) >=
          measure(prior.text) - measure(last.text)
      )
        break;
      prior.text = a;
      last.text = b;
      last.start = prior.start + i + 1;
    }
  }
  const height = Math.max(780, lines.length * step + 340);
  if (height > 4096) return false;
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, height);
  ctx.font = font;
  // Keep the ragged right edge, but centre the whole text block on paper.
  const inset =
    (width - Math.max(...lines.map((line) => measure(line.text)))) / 2;
  const top = (height - lines.length * step) / 2;
  lines.forEach(({ start, text }, index) => {
    const y = top + step * (index + 0.5);
    const a = Math.max(0, from - start),
      b = Math.min(to - start, text.length);
    if (part.name !== "Quote" && b > a) {
      const x = measure(text.slice(0, a));
      const end = measure(text.slice(0, b));
      ctx.fillStyle = "#f9eab2";
      ctx.beginPath();
      ctx.roundRect(
        inset + x - 4,
        y - size * 0.38,
        end - x + 8,
        size * 0.91,
        5,
      );
      ctx.fill();
    }
    ctx.fillStyle = "#191815";
    ctx.fillText(text, inset, y + size * 0.32);
  });
  return true;
}

// Paint around the original typesetting. Backgrounds never change line
// breaks, ink, or the placement of the highlighted words.
export const backgrounds = ["Plain", "Lagoon", "Dusk", "Pine"] as const;
type ColourPaper = Exclude<(typeof backgrounds)[number], "Plain">;
const fields: Record<
  ColourPaper,
  { base: string; lights: [number, number, number, string][] }
> = {
  Lagoon: {
    base: "#83cbf2",
    lights: [
      [0.22, 0, 0.66, "#c5ebff"],
      [1, 0.34, 0.55, "#747bda"],
      [0.95, 0.28, 0.27, "#ee6593"],
      [0.86, 0.96, 0.5, "#40baff"],
      [0.16, 1.06, 0.55, "#ff9395"],
      [0.46, 1.06, 0.34, "#ffb33c"],
      [0.32, 0.88, 0.22, "#fff29b"],
    ],
  },
  Dusk: {
    base: "#f6c1a7",
    lights: [
      [0.06, 0.1, 0.86, "#aba2cb"],
      [0.98, -0.15, 0.7, "#fff3c4"],
      [0.13, 0.84, 0.57, "#f68157"],
      [0.6, 1.18, 0.74, "#be4755"],
      [1.12, 0.99, 0.54, "#482849"],
    ],
  },
  Pine: {
    base: "#132a33",
    lights: [
      [-0.04, 0.66, 0.6, "#4f9a91"],
      [0.19, 1.25, 0.59, "#101933"],
      [0.92, 0.1, 0.72, "#357e77"],
      [0.69, -0.09, 0.41, "#b3d9b7"],
      [1.06, 0.93, 0.5, "#476585"],
    ],
  },
};

// Both arcs turn around the same point on the 1200px export.
const frameRadius = 96;
const inset = 60;
const cardRadius = frameRadius - inset;

export function frameMask({ width }: HTMLCanvasElement) {
  const unit = 100 / width;
  return {
    outer: frameRadius * unit + "cqi",
    inner: `inset(${inset * unit}cqi round ${cardRadius * unit}cqi)`,
  };
}

export function drawBackground(
  canvas: HTMLCanvasElement,
  paper: ColourPaper | HTMLImageElement,
) {
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(canvas.width, 0, 0, canvas.height, 0, 0);
  if (typeof paper !== "string") {
    ctx.drawImage(paper, 0, 0, 1, 1);
  } else {
    const { base, lights } = fields[paper];
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 1, 1);
    for (const [x, y, r, colour] of lights) {
      const wash = ctx.createRadialGradient(x, y, 0, x, y, r);
      wash.addColorStop(0, colour);
      wash.addColorStop(0.32, colour + "da");
      wash.addColorStop(1, colour + "00");
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, 1, 1);
    }
  }
}

export function framePassage(
  plain: HTMLCanvasElement,
  paper: ColourPaper | HTMLImageElement,
) {
  const canvas = document.createElement("canvas");
  const { width, height } = plain;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, frameRadius);
  ctx.clip();
  drawBackground(canvas, paper);
  ctx.resetTransform();
  ctx.beginPath();
  ctx.roundRect(
    inset,
    inset,
    width - 2 * inset,
    height - 2 * inset,
    cardRadius,
  );
  ctx.save();
  ctx.shadowColor = "#150f3442";
  ctx.shadowBlur = 58;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.restore();
  ctx.clip();
  ctx.drawImage(plain, 0, 0);
  return canvas;
}
