export type PassageImage = { text: string; title: string; author: string };

const width = 1200;
const margin = 142;
const measure = width - margin * 2;
const localSerif = "Georgia, serif";
const garamond = `"EB Garamond", ${localSerif}`;

type Line = { text: string; rtl: boolean };

// Estimate the amount of reading at one reference size in the actual face.
// A line of wide capitals needs more space than as many narrow letters.
// Cap short pull quotes and paginate at the minimum comfortable size.
function passageSize(context: CanvasRenderingContext2D, text: string, font: string) {
  context.font = `64px ${font}`;
  let rows = 0;
  for (const paragraph of text.trim().split(/\r?\n/)) {
    rows += Math.max(
      0.8,
      context.measureText(paragraph.trim().replace(/\s+/gu, " ")).width / measure,
    );
  }
  let size = Math.min(110, Math.round(104 / rows ** 0.28));
  // Keep an unusually wide word intact where it can fit at a readable size.
  if (size > 54) {
    for (const word of text.split(/\s+/u)) {
      const limit = Math.floor((64 * measure) / context.measureText(word).width);
      if (limit >= 54) size = Math.min(size, limit);
    }
  }
  return Math.max(54, size);
}

// Minimize uneven whitespace over the whole paragraph, including the last
// line. Prefer a phrase break to leaving a short joining word at the edge.
// If a word won't fit, let the browser find script-safe breaks instead.
function balanceWords(context: CanvasRenderingContext2D, content: string) {
  const words = content.split(" ");
  const end = words.length;
  const costs = new Array<number>(end + 1).fill(Infinity);
  const next = new Array<number>(end);
  costs[end] = 0;
  for (let start = end - 1; start >= 0; start--) {
    let line = "";
    for (let i = start; i < end; i++) {
      line = line ? line + " " + words[i] : words[i];
      const fraction = context.measureText(line).width / measure;
      if (fraction > 1) break;
      const last = i + 1 === end;
      let cost = costs[i + 1] + ((last ? 0.88 : 1) - fraction) ** 2;
      if (last && start > 0 && start === i) cost += 0.3;
      if (!last && /^(a|an|the|of|to|or|and|in|on|for|with|I|as)$/i.test(words[i])) cost += 0.07;
      if (!last && /[.,;:!?]$/u.test(words[i])) cost -= 0.035;
      if (cost < costs[start]) {
        costs[start] = cost;
        next[start] = i + 1;
      }
    }
    if (!Number.isFinite(costs[start])) return;
  }
  const result: string[] = [];
  for (let i = 0; i < end; i = next[i]) result.push(words.slice(i, next[i]).join(" "));
  return result;
}

// Let the browser handle script direction and breaks inside long tokens.
// Measure only once for a particular selection, independent of preview size.
function wrap(context: CanvasRenderingContext2D, font: string, text: string) {
  context.font = font;
  const box = document.createElement("div");
  box.dir = "auto";
  box.style.cssText = `position:fixed;visibility:hidden;top:0;left:0;width:${measure}px;font:${font};line-height:150px;letter-spacing:normal;overflow-wrap:anywhere;text-wrap:balance`;
  const range = document.createRange();
  const lines: Line[] = [];
  const graphemes = new Intl.Segmenter();
  document.body.append(box);
  try {
    for (const paragraph of text.trim().split(/\r?\n/)) {
      const content = paragraph.trim().replace(/\s+/gu, " ");
      const node = document.createTextNode(content);
      box.replaceChildren(node);
      const rtl = getComputedStyle(box).direction === "rtl";
      context.direction = rtl ? "rtl" : "ltr";
      const balanced = balanceWords(context, content);
      if (balanced) {
        for (const text of balanced) lines.push({ text, rtl });
        continue;
      }
      const top = box.getBoundingClientRect().top;
      const breaks = Array.from(graphemes.segment(content), (part) => part.index);
      let first = 0;
      // Binary search the first grapheme of the following line. A rect's
      // centre stays within its line even for fonts with different ascenders.
      for (let row = 0; first < breaks.length; row++) {
        let lo = first + 1,
          hi = breaks.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          range.setStart(node, breaks[mid]);
          range.setEnd(node, breaks[mid + 1] ?? content.length);
          const rect = range.getBoundingClientRect();
          if (rect.top + rect.height / 2 < top + (row + 1) * 150) lo = mid + 1;
          else hi = mid;
        }
        lines.push({ text: content.slice(breaks[first], breaks[lo]).trim(), rtl });
        first = lo;
      }
    }
  } finally {
    box.remove();
  }
  return lines;
}

// WebKit can leave a failed font request pending offline. Choose one stack
// before measuring so even a late download cannot change later PNG pages.
async function passageFont({ text, title, author }: PassageImage) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      Promise.all([
        document.fonts.load(`46px ${garamond}`, text + author),
        document.fonts.load(`italic 46px ${garamond}`, title),
      ]).then(() => garamond),
      new Promise<string>((resolve) => {
        timer = window.setTimeout(() => resolve(localSerif), 500);
      }),
    ]);
  } catch {
    return localSerif;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function layOutPassage(passage: PassageImage) {
  const { text, title, author } = passage;
  const font = await passageFont(passage);
  const metrics = document.createElement("canvas").getContext("2d");
  if (!metrics) throw new Error("Canvas unavailable");
  const size = passageSize(metrics, text, font);
  const quoteFont = `${size}px ${font}`;
  const authorFont = `46px ${font}`;
  const titleFont = `italic 46px ${font}`;
  const lines = wrap(metrics, quoteFont, text);
  const writer = author.trim() ? wrap(metrics, authorFont, author) : [];
  const book = wrap(metrics, titleFont, title);
  const step = Math.round(size * 1.04 + 15);
  const creditHeight = (book.length + writer.length) * 60;
  // Cap canvas dimensions and balance the pages instead of shrinking a long
  // selection, clipping its end, or leaving a final page with just one line.
  const perPage = Math.floor((2400 - 2 * margin - 88 - creditHeight) / step);
  if (perPage < 1) throw new Error("Attribution too long");
  const count = Math.ceil(lines.length / perPage);
  const rows = Math.ceil(lines.length / count);
  const height = Math.max(900, 2 * margin + rows * step + 88 + creditHeight);
  async function image(index: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#000";
    context.textBaseline = "middle";
    const page = lines.slice(
      Math.floor((index * lines.length) / count),
      Math.floor(((index + 1) * lines.length) / count),
    );
    let y = (height - page.length * step - creditHeight - 88) / 2;
    const paint = (line: Line, advance: number) => {
      context.direction = line.rtl ? "rtl" : "ltr";
      context.fillText(line.text, line.rtl ? width - margin : margin, y + advance / 2, measure);
      y += advance;
    };
    context.font = quoteFont;
    for (const line of page) paint(line, step);
    y += 88;
    context.font = authorFont;
    for (const line of writer) paint(line, 60);
    context.font = titleFont;
    for (const line of book) paint(line, 60);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!blob) throw new Error("Encoding failed");
    const suffix = count === 1 ? "" : "-" + (index + 1);
    const data = new File([blob], `passage${suffix}.png`, { type: "image/png" });
    const alt = [...page.map((line) => line.text), author, title].filter(Boolean).join("\n");
    return { data, alt };
  }
  return { count, image, aspectRatio: width / height };
}
