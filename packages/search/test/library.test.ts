import { test, expect } from "bun:test";
import { SearchIndex, shouldWaitForMore } from "../src";

test("one typed letter holds the prior view, except for CJK", () => {
  for (const text of [" c ", "2", "“"]) expect(shouldWaitForMore(text)).toBe(true);
  for (const text of ["", "co", "字", "は", "한", '"c"'])
    expect(shouldWaitForMore(text)).toBe(false);
});
test("library previews can limit repeated excerpts without losing counts", () => {
  const index = new SearchIndex([
    {
      id: "book",
      passages: [
        { id: "a", text: "day by day by day" },
        { id: "b", text: "one day" },
      ],
    },
  ]);
  const row = index.search("day", { distinctPassages: true }).groups[0]!;
  expect(row.total).toBe(4);
  expect(row.hits.map((hit) => hit.passageId)).toEqual(["a", "b"]);
  expect(index.search("day").groups[0]?.hits).toHaveLength(3);
});
