import { expect, test } from "vite-plus/test";
import { encodeInlineQuote, splitInlineQuotes } from "@/v2/behaviors/reply-quote";

test("quoted passages round-trip through the same format as a saved prompt", () => {
  const atoms = [
    "a",
    "  ",
    "\r\n",
    "π",
    "🌱",
    "e\u0301",
    "\t",
    "<quote>",
    "</quote>",
    "</Quote>",
    "<\\/quote>",
    "<\\\\/quote>",
    "\\",
    "`",
    ">",
    "<",
  ];
  let seed = 0x4d4544;
  function next() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed >>> 16;
  }
  for (let i = 0; i < 2000; i++) {
    const passage = Array.from(
      { length: 1 + (next() % 30) },
      () => atoms[next() % atoms.length],
    ).join("");
    const encoded = encodeInlineQuote(passage);
    const prompt = encoded + " Why? " + encodeInlineQuote("more");
    const quotes = splitInlineQuotes(prompt).filter((part) => part.kind === "quote");
    expect(
      quotes.map((q) => q.text),
      `case ${i}, seed 0x4d4544`,
    ).toEqual([passage.trim(), "more"].filter(Boolean));
  }
});
