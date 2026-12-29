export type PassageImage = { text: string; title: string; author: string };

const width = 1200;
const margin = 142;
const measure = width - margin * 2;
const localSerif = "Georgia, serif";
const garamond = `"EB Garamond", ${localSerif}`;

type Line = { text: string; rtl: boolean };

// Let the browser handle script direction, punctuation and word boundaries.
// Measure only once for a particular selection, independent of preview size.
function wrap(font: string, text: string) {
  const box = document.createElement("div");
  box.dir = "auto";
  box.style.cssText = `position:fixed;visibility:hidden;top:0;left:0;width:${measure}px;font:${font};line-height:100px;letter-spacing:normal;overflow-wrap:anywhere;text-wrap:pretty`;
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
          if (rect.top + rect.height / 2 < top + (row + 1) * 100) lo = mid + 1;
          else hi = mid;
        }
        lines.push({ text: content.slice(breaks[first], breaks[lo]).trim(), rtl });
        first = lo;
      }
      if (!content) lines.push({ text: "", rtl });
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
  const size = text.length < 100 ? 68 : text.length < 340 ? 58 : 53;
  const quoteFont = `${size}px ${font}`;
  const authorFont = `46px ${font}`;
  const titleFont = `italic 46px ${font}`;
  const lines = wrap(quoteFont, text);
  const writer = author.trim() ? wrap(authorFont, author) : [];
  const book = wrap(titleFont, title);
  const step = Math.round(size * 1.38);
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
