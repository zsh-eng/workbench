import { expect, it } from "vite-plus/test";
import { assemble, repaired } from "../scripts/ocr";

const edit = (old: string, replacement: string) => ({ line: 1, old, new: replacement });
function page(
  lines: string[],
  {
    edits = [],
    omit = [],
    next = [],
    tight = [],
  }: {
    edits?: ReturnType<typeof edit>[];
    omit?: number[];
    next?: string[];
    tight?: number[];
  } = {},
) {
  const paragraphs = [omit.includes(1) ? 2 : 1];
  const reply = { page: 1, omit, paragraphs, headings: [], keepHyphen: [], tight, edits };
  return repaired(1, lines, JSON.stringify(reply), [lines, next]);
}

it("requires a matching nearby folio to omit anything beyond a standalone page number", () => {
  expect(page(["17", "Body."], { omit: [1] }).blocks).toEqual(["Body."]);
  const kept = page(["Body.", "Review        17"], { omit: [2], next: ["18        Reviews"] });
  expect(kept.blocks).toEqual(["Body."]);
  for (const edge of ["1  A heading", "1        A substantive footnote.", "Review        17"]) {
    const next = ["2        Review"];
    expect(() => page([edge, "Body."], { omit: [1], next })).toThrow(/header/);
    expect(() => page(["Body.", edge], { omit: [2] })).toThrow(/footer/);
  }
});

it("prevents rewrites in one replacement or many but preserves local OCR repairs", () => {
  const rewrite = [edit("Old wording", "A summary")];
  expect(() => page(["Old wording"], { edits: rewrite })).toThrow(/Excessive/);
  const split = [edit("abc", "xyz"), edit("def", "uvw")];
  expect(() => page(["abcdefghi"], { edits: split })).toThrow(/Excessive/);
  const edits = [edit("THECAFE", "The café"), edit("opcn", "open"), edit(".1", ".<sup>1</sup>")];
  expect(page(["THECAFE is opcn.1"], { edits }).blocks).toEqual(["The café is open.<sup>1</sup>"]);
});

it("checks assembled markup after adjacent edits, line joins and sheet joins", () => {
  const url = "https://example.org";
  expect(page(["See " + url]).blocks).toEqual(["See " + url]);
  const edits = [edit("~", "]"), edit("http", "(http")];
  expect(() => page(["See [read~" + url + ")"], { edits })).toThrow(/markup/);
  expect(() => page(["See [read]", "(" + url + ")"], { tight: [1] })).toThrow(/markup/);
  const sheets = [page(["See htt-"]), page(["ps://example.org"])];
  expect(() => assemble(sheets, () => {})).toThrow(/markup/);
});
