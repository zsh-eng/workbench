import { expect, it } from "vite-plus/test";
import type { PageViewport } from "pdfjs-dist";
import { locate, locatePdf, matches } from "../src/reader/anchors";
import { pageAnchor, scrollFor } from "../src/reader/pageZoom";
import { bufferSpreads, density, pagePaintQueue } from "../src/reader/raster";
import { inkLines } from "../src/reader/inkMotion";
import { figureBox, checkFigures } from "../src/projection";
import {
  proseBlocks,
  sectionLevel,
  pdfParagraphs,
  textParagraphs,
  startsParagraph,
} from "../src/reader/paragraphs";
import { pin, at, layout, pdfBox, screenBox } from "../src/reader/geometry";

it("restores a saved occurrence or a unique context, never a guessed duplicate", () => {
  const text = "The same phrase. Another same phrase.";
  const match = locate(text);
  expect(match({ quote: "same phrase" })).toBeUndefined();
  expect(match({ quote: "same phrase", article: { start: 4, end: 15 } })?.start).toBe(4);
  expect(
    match({ quote: "same phrase", article: { start: 0, end: 11, before: "Another " } })?.start,
  ).toBe(text.lastIndexOf("same"));
  expect(match({ quote: "unknown" })).toBeUndefined();
  expect(match({ quote: "" })).toBeUndefined();
});
it("matches across hyphenation, ligatures, punctuation and combining marks without changing the quote", () => {
  const text = "🔥 The eﬃ-\ncient transfor­mer, a café. End.";
  const point = locate(text)({ quote: "The efficient transformer a cafe\u0301" });
  expect(text.slice(point?.start, point?.end)).toBe("The eﬃ-\ncient transfor­mer, a café");
  expect(locate(text + "\n" + text)({ quote: "The efficient transformer a café" })).toBeUndefined();
  expect(locate(text)({ quote: "The" })).toBeUndefined();
});

function pdfMatch(pages: string[], mark: Parameters<typeof locatePdf>[0]) {
  return locatePdf(
    mark,
    pages.length,
    async (n) => pages[n - 1],
    () => true,
  );
}
it("counts every PDF occurrence, including overlapping and same-page repeats", async () => {
  const quote = "repeated phrase";
  const twice = quote + ". " + quote;
  for (const pages of [
    [twice, quote],
    [quote, twice],
    [quote, quote],
  ]) {
    expect(await pdfMatch(pages, { quote })).toBeUndefined();
  }
  expect(await pdfMatch(["abc.abc.abc.", "abc.abc."], { quote: "abc.abc." })).toBeUndefined();
  const article = { start: 0, end: quote.length, after: "." };
  expect(await pdfMatch([twice], { quote, article })).toBeUndefined();
  expect(await pdfMatch(["repeated"], { quote: "repeat", article })).toBeUndefined();
});
it("prefers unique PDF context and rejects a tied context even with matching offsets", async () => {
  const quote = "repeated phrase";
  const prefix = "Second: ";
  const article = { start: 0, end: quote.length, before: prefix, after: "." };
  const mark = { quote, article };
  const target = prefix + quote + ".";
  const first = quote + ". " + quote;
  const page = quote + ". " + target;
  const start = page.lastIndexOf(quote);
  expect(await pdfMatch([first, page], mark)).toEqual({
    page: 2,
    offsets: { start, end: start + quote.length },
  });
  expect(await pdfMatch([page, target], mark)).toBeUndefined();
  expect(await pdfMatch([target + target, quote], mark)).toBeUndefined();
});
it("prefers verbatim PDF text over folded ties and maps normalized context to source offsets", async () => {
  const quote = "efficient transformer";
  const wrapped = "eﬃ-\ncient transfor­mer";
  const twice = wrapped + " " + wrapped;
  expect(await pdfMatch([twice, wrapped], { quote })).toBeUndefined();
  expect(await pdfMatch([twice, quote], { quote })).toEqual({
    page: 2,
    offsets: { start: 0, end: quote.length },
  });
  const prefix = "🔥 FIG. 1: ";
  const article = { start: 0, end: quote.length, before: "Fig 1 " };
  expect(await pdfMatch([twice, prefix + wrapped], { quote, article })).toEqual({
    page: 2,
    offsets: { start: prefix.length, end: prefix.length + wrapped.length },
  });
});
it("prefers folded PDF context over a bare verbatim quote on any page", async () => {
  const quote = "efficient transformer";
  const mark = { quote, article: { start: 0, end: quote.length, before: "Fig 1 " } };
  const other = "Abstract " + quote;
  const wrapped = "eﬃ-\ncient transfor\u00admer";
  const target = "Fig 1 " + wrapped;
  for (const pages of [
    [other, target],
    [target, other],
    [other + "\n" + target],
    [target + "\n" + other],
    [other, other, target],
  ]) {
    const index = pages.findIndex((value) => value.includes(wrapped));
    const start = pages[index].indexOf(wrapped);
    expect(await pdfMatch(pages, mark)).toEqual({
      page: index + 1,
      offsets: { start, end: start + wrapped.length },
    });
  }
  expect(await pdfMatch([other, target, target], mark)).toBeUndefined();
  expect(await pdfMatch([target, "Fig 1 " + quote], mark)).toEqual({
    page: 2,
    offsets: { start: 6, end: 6 + quote.length },
  });
});
it("stops loading PDF pages on cancellation or an unbeatable tie", async () => {
  const quote = "repeated phrase";
  const read: number[] = [];
  const load = async (page: number) => {
    read.push(page);
    return quote;
  };
  expect(await locatePdf({ quote }, 20, load, () => true)).toBeUndefined();
  expect(read).toEqual([1, 2]);
  read.length = 0;
  expect(await locatePdf({ quote }, 20, load, () => !read.length)).toBeUndefined();
  expect(read).toEqual([1]);
});

it("searches punctuation literally and ignores case and whitespace variation", () => {
  expect(matches("Hello {a} ++\nworld HELLO {a} ++ WORLD", " {A} ++ world ")).toHaveLength(2);
  expect(matches("nothing", "")).toEqual([]);
  expect(matches("one/two [3].", "[3].")).toEqual([{ start: 8, end: 12 }]);
});
it("maps PDF-space rectangles through a rotated, offset crop box", () => {
  const view = {
    width: 800,
    height: 600,
    convertToViewportPoint: (x: number, y: number) => [y - 30, x - 10],
    convertToPdfPoint: (x: number, y: number) => [y + 10, x + 30],
  } as unknown as PageViewport;
  const screen = screenBox(view, [160, 230, 310, 430]);
  expect(screen).toEqual({ x: 0.25, y: 0.25, width: 0.25, height: 0.25 });
  expect(pdfBox(view, screen)).toEqual([160, 230, 310, 430]);
});
it("selects visible pages using the actual dimensions of mixed-size pages", () => {
  const { frames, height } = layout(4, 500, 1.5, new Map([[2, 0.5]]), 15);
  expect(at(frames, 0).page).toBe(1);
  expect(at(frames, 1030).page).toBe(2);
  expect(at(frames, 1045).page).toBe(3);
  expect(at(frames, height).page).toBe(4);
});

it("projects imported notes just beyond the page onto its edge without moving the original", () => {
  const original = { x: 0.9, y: 1, width: 0.01, height: 0.01 };
  const rendered = pin(original, 480, 620);
  expect(rendered.height * 620).toBeGreaterThanOrEqual(17.99);
  expect(rendered.y + rendered.height).toBeCloseTo(1);
  expect(original.y).toBe(1);
});

it("recovers legacy trimmed selections even when the phrase is repeated", () => {
  const value = "repeat,  repeat  and repeat";
  expect(locate(value)({ quote: "repeat", article: { start: 8, end: 17 } })).toEqual({
    start: 9,
    end: 15,
  });
});

it("zooms through unequal pages without scaling the gaps or moving the finger's anchor", () => {
  const ratios = new Map([
    [2, 0.7],
    [5, 1.85],
  ]);
  const narrow = layout(81, 860, 1.4, ratios, 22);
  const wide = layout(81, 2880, 1.4, ratios, 22);
  const size = { width: 980, height: 805 };
  const point = { x: 430, y: 297 };
  const anchor = pageAnchor(narrow, size, 0, narrow.frames[73].top + 91, point);
  const after = scrollFor(wide, size, anchor);
  const pinned = pageAnchor(wide, size, after.left, after.top, point);
  expect(pinned.page).toBe(74);
  expect(pinned.u).toBeCloseTo(anchor.u, 9);
  expect(pinned.v).toBeCloseTo(anchor.v, 9);
  const restored = scrollFor(narrow, size, pinned);
  expect(restored.left).toBe(0);
  expect(restored.top).toBeCloseTo(narrow.frames[73].top + 91);
});

it("bounds sheet memory and reserves native density for the visible detail", () => {
  const width = 4300,
    height = 5565;
  const base = density(width, height, 2);
  expect(base * base * width * height).toBeLessThanOrEqual(5000001);
  expect(density(1632, 1182, 2, 8500000)).toBe(2);
  expect(density(300, 100000, 3) * 100000).toBeLessThanOrEqual(8192);
});

it("keeps separate ink strokes for two columns sharing a baseline", () => {
  const row = { x: 0.1, y: 0.25, width: 0.2, height: 0.02 };
  const lines = inkLines([row, { ...row, x: 0.304 }, { ...row, x: 0.61 }], 600, 900);
  expect(lines).toHaveLength(2);
  expect(lines[0].x + lines[0].width).toBeLessThan(lines[1].x);
  expect(row.width).toBe(0.2);
});

it("distinguishes authored paragraphs, soft wraps and reflowed Zotero text", () => {
  expect(startsParagraph("A first sentence.", "Second paragraph.", true)).toBe(true);
  expect(startsParagraph("As in Fig.", "2 above.", true)).toBe(false);
  expect(startsParagraph("A very long line", "across a physical break", false)).toBe(false);
  expect(textParagraphs("hyphen-\nated word across\na line.\nNext sentence.")).toEqual([
    "hyphenated word across a line. ",
    "Next sentence.",
  ]);
  const lines = [
    "Running title",
    "The second paragraph ".repeat(10) + "ends with,",
    "a long quotation ".repeat(12) + "here.",
  ];
  const parts = textParagraphs(lines.join("\n"));
  expect(parts).toHaveLength(3);
  expect(parts.join("")).toBe(lines.join(" "));
});

it("keeps original PDF-only offsets across heading breaks, repeated quotes and a long paragraph", () => {
  const line = (str: string, y: number, height = 10) => ({
    str,
    height,
    hasEOL: true,
    transform: [1, 0, 0, 1, 10, y],
  });
  const long = "word ".repeat(46) + "end.";
  const parts = pdfParagraphs([
    line("Introduction", 710, 18),
    line("This is a repeated phrase. ", 688),
    line("A repeated phrase. Hyphen-", 662),
    line("ated.", 650),
    line(long, 620),
    line("Last.", 580),
  ]);
  const original =
    "Introduction This is a repeated phrase.  A repeated phrase. Hyphenated. " + long + "Last.";
  const flat = parts.join("");
  expect(flat).toEqual(original);
  expect(parts[0]).toEqual("Introduction ");
  const find = locate(flat);
  for (const quote of ["repeated phrase", "Introduction This is", "phrase.  A repeated"]) {
    const start = original.lastIndexOf(quote);
    const article = { start, end: start + quote.length };
    expect(find({ quote, article })).toEqual(article);
  }
});

it("draws the destination before visible neighbors, then uses the current view for queued work", async () => {
  const queue = pagePaintQueue();
  const painted: number[] = [];
  let resume!: () => void;
  const wait = new Promise<void>((done) => {
    resume = done;
  });
  let finish!: () => void;
  const complete = new Promise<void>((done) => {
    finish = done;
  });
  queue.focus(5, 6, 6);
  for (const n of [4, 5, 6, 7, 8]) {
    queue.add(n, async () => {
      painted.push(n);
      if (n === 6) await wait;
      if (painted.length === 5) finish();
    });
  }
  await Promise.resolve();
  expect(painted).toEqual([6]);
  queue.focus(7, 8, 8);
  resume();
  await complete;
  expect(painted).toEqual([6, 8, 7, 5, 4]);
});

it("unmounting a slow sheet releases queued pages even before the old task resolves", async () => {
  const queue = pagePaintQueue();
  const seen: number[] = [];
  let finish!: () => void;
  const delayed = new Promise<void>((done) => {
    finish = done;
  });
  const cancel = queue.add(1, () => {
    seen.push(1);
    return delayed;
  });
  const remove = queue.add(2, async () => {
    seen.push(2);
  });
  await Promise.resolve();
  remove();
  cancel();
  queue.add(3, async () => {
    seen.push(3);
  });
  await Promise.resolve();
  expect(seen).toEqual([1, 3]);
  finish();
});

it("gives a mounted Find hit the next slot when an earlier page is still drawing", async () => {
  const queue = pagePaintQueue();
  queue.focus(5, 5);
  const seen: number[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  let finish!: () => void;
  const complete = new Promise<void>((done) => {
    finish = done;
  });
  for (const n of [4, 5, 6, 7]) {
    queue.add(n, async () => {
      seen.push(n);
      if (n === 5) await delayed;
      if (seen.length === 4) finish();
    });
  }
  await Promise.resolve();
  expect(seen).toEqual([5]);
  queue.prioritize(4);
  release();
  await complete;
  expect(seen).toEqual([5, 4, 6, 7]);
});

it("bounds extra spreads by pixel area and reuses sheets on a reversal", () => {
  const spreads = layout(30, 860, 0.77, new Map(), 22).frames;
  const empty = { start: 0, end: 0 };
  const initial = bufferSpreads(spreads, 2, 7, empty, 860, 2);
  expect(initial).toEqual({ start: 2, end: 10 });
  expect(bufferSpreads(spreads, 4, 9, initial, 860, 2)).toEqual(initial);
  expect(bufferSpreads(spreads, 2, 7, empty, 860, 3)).toEqual({ start: 2, end: 8 });
  expect(bufferSpreads(spreads, 2, 12, empty, 860, 2)).toEqual({ start: 2, end: 12 });
  expect(bufferSpreads(spreads, 25, 29, empty, 860, 2)).toEqual({ start: 25, end: 30 });
  const mixed = layout(12, 860, 0.77, new Map([[9, 1.45]]), 22).frames;
  expect(bufferSpreads(mixed, 2, 7, empty, 860, 2)).toEqual({ start: 2, end: 8 });
});

it("charges the retained canvas size after shrinking the viewport or changing displays", () => {
  const frames = layout(30, 602, 0.77, new Map(), 22).frames;
  const previous = { start: 2, end: 10 };
  const sizes = new Map([
    [3, 5_000_000],
    [4, 5_000_000],
  ]);
  expect(bufferSpreads(frames, 4, 9, previous, 860, 1, sizes)).toEqual({ start: 3, end: 9 });
});

it("locates real section and paragraph boundaries without changing quote positions", () => {
  expect(sectionLevel("III. GRVI CLUSTERS ")).toBe(2);
  expect(sectionLevel("3.2 Distributed Issue Windows")).toBe(3);
  expect(sectionLevel("2.4.1 Critical paths")).toBe(4);
  expect(sectionLevel("2025 annual report")).toBe(0);
  expect(sectionLevel("12 of these are always invalid.")).toBe(0);
  expect(sectionLevel("Table 3. Measurements")).toBe(0);
  const text =
    "Abstract—A new system. " +
    "An observation. ".repeat(50) +
    "However, that depends on the workload. " +
    "A second point. ".repeat(36);
  const result = proseBlocks(text);
  expect(result.map((item) => item.tag)).toEqual(["h2", "p", "p"]);
  expect(result.map((item) => item.text).join("")).toBe(text);
  for (const value of ["Abstract—Introduction", "Keywords: Background", "Summary–Methods "]) {
    expect(
      proseBlocks(value)
        .map((item) => item.text)
        .join(""),
    ).toBe(value);
  }
});
it("accepts only finite, positive physical sheet regions", () => {
  expect(figureBox("papers-figure:100,200,300,700")).toEqual({
    x: 0.2,
    y: 0.1,
    width: 0.5,
    height: 0.2,
  });
  for (const key of [
    "0,0,0,1",
    "10,50,500,30",
    "4,-1,125,400",
    "0,0,1001,1000",
    "0,1,x,1",
    "1,2,3,4?url=https://example.org",
    "1,2,3,4,5",
  ]) {
    expect(figureBox("papers-figure:" + key)).toBeUndefined();
    expect(() => checkFigures("![Figure 2](papers-figure:" + key + ")", 7)).toThrow("page 7");
  }
});
