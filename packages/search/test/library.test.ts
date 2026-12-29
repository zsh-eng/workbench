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

test("expanding one document preserves the other previews and counts unique passages", () => {
  const passages = ["day by day", "one day", "third day"].map((text, i) => ({
    id: String(i),
    text,
  }));
  const index = new SearchIndex(["a", "b"].map((id) => ({ id, passages })));
  const { groups } = index.search("day", {
    distinctPassages: true,
    perDocument: 1,
    expanded: new Map([["b", 3]]),
  });
  expect(groups.map((g) => [g.id, g.total, g.passageCount, g.hits.length])).toEqual([
    ["a", 4, 3, 1],
    ["b", 4, 3, 3],
  ]);
});

test("rank books, keep passages in order, and step beyond the list without changing editions", () => {
  const index = new SearchIndex([
    { id: "weak", passages: [{ id: "1", text: "a very long word ".repeat(20) + "Pear" }] },
    {
      id: "a",
      revision: "v1",
      passages: [
        { id: "0", text: "Before" },
        { id: "1", text: "yellow pear and Pear.", offset: 91 },
        { id: "2", text: "Pear Pear Pear" },
        { id: "3", text: "After" },
      ],
    },
  ]);
  const result = index.search("Pear", {
    order: "passage",
    caseSensitive: true,
    perDocument: 1,
    distinctPassages: true,
  });
  expect(result.groups.map((g) => g.id)).toEqual(["a", "weak"]);
  expect(result.groups[0]?.hits[0]?.passageId).toBe("1");
  const request = {
    documentId: "a",
    revision: "v1",
    query: "Pear",
    caseSensitive: true,
    passageId: "1",
  };
  const page = index.preview(request)!;
  expect(page.text.slice(page.start, page.end)).toBe("Pear");
  expect(page.before).toEqual(["Before"]);
  expect(page.previous).toBeUndefined();
  expect(page.next?.passageId).toBe("2");
  expect(index.preview({ ...request, passageId: "2" })?.previous?.start).toBe(107);
  expect(index.preview({ ...request, revision: "v2" })).toBeUndefined();
  expect(index.preview({ ...request, passageId: "9" })).toBeUndefined();
});

test("anchored notes require an exact edition location or unambiguous context", () => {
  const index = new SearchIndex([
    {
      id: "a",
      revision: "1",
      passages: [
        { id: "2.0", text: "blue iris", offset: 5 },
        { id: "2.1", text: "red iris", offset: 15 },
      ],
    },
  ]);
  const req = {
    documentId: "a",
    revision: "1",
    query: "note",
    passageId: "n",
    caseSensitive: false,
  };
  expect(index.preview({ ...req, anchor: { text: "iris" } })).toBeUndefined();
  expect(index.preview({ ...req, anchor: { text: "iris", prefix: "red " } })?.text).toBe(
    "red iris",
  );
  expect(index.preview({ ...req, anchor: { text: "iris", scope: "2.", offset: 10 } })?.text).toBe(
    "blue iris",
  );
  expect(
    index.preview({ ...req, anchor: { text: "iris", scope: "2.", offset: 11 } }),
  ).toBeUndefined();
});
