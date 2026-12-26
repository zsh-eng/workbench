import { expect, test } from "bun:test";
import { prepareHistory } from "../src/reader-history";
const book = { id: "a", title: "A", author: "B", libby: [], cover: null, recalledFinish: true };
test("Reader history is canonical, discards unknown fields, and has stable content IDs", () => {
  const input = JSON.stringify({ books: [{ ...book, rawAccount: "private" }], version: 1 });
  const { bytes, summary } = prepareHistory(input);
  expect(bytes.toString()).not.toContain("private");
  expect(prepareHistory(bytes.toString()).summary).toEqual(summary);
  expect(summary.books).toBe(1);
});
test("Rejects duplicates and third-party cover URLs without exposing private data", () => {
  for (const books of [[book, book], [{ ...book, cover: "https://example.org/private" }]]) {
    expect(() => prepareHistory(JSON.stringify({ version: 1, books }))).toThrow(
      /^Invalid Reader history at [\w.]+$/,
    );
  }
});
