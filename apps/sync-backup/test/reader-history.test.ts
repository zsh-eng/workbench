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

test("Play Books library and mark precision survive seed preparation", () => {
  const mark = {
    date: "2021-03-14",
    text: "words",
    kind: "highlight",
    page: 18,
    modifiedAt: 1615723200000,
    note: "thought",
  };
  const playBooks = { titles: ["The book"], marks: [mark] };
  const input = {
    version: 1,
    books: [
      { ...book, recalledFinish: undefined, playBooks: { ...playBooks, rawAccount: "private" } },
    ],
  };
  const { bytes, summary } = prepareHistory(JSON.stringify(input));
  expect(summary.playBooks).toBe(1);
  expect(JSON.parse(bytes.toString()).books[0].playBooks).toEqual(playBooks);
});

test("keeps loan dates without archiving receipt IDs or Readest test sessions", () => {
  const nlb = [{ borrowed: "2021-02-12", messageIds: ["private"] }];
  const mark = { date: "2021-02-12", kind: "highlight", text: "a", note: "", chapter: "", placedAt: 1613120000000 };
  const seed = (loan: object) => prepareHistory(JSON.stringify({
    version: 1,
    books: [{ ...book, recalledFinish: undefined, nlb: [loan], readest: { marks: [mark], sessions: ["private"] } }],
  }));
  const {bytes,summary} = seed(nlb[0]);
  expect(bytes.toString()).not.toContain("private");
  expect(summary).toMatchObject({readest: 1,nlb: 1,printLoans: 1});
  expect(() => seed({...nlb[0],returned:"2020-12-12"})).toThrow(/Invalid Reader history/);
});
