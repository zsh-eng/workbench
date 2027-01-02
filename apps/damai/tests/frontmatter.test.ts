import assert from "node:assert/strict";
import { expect, it } from "vite-plus/test";
import { parse } from "yaml";
import { parseFrontmatter, propertyChange, type Property } from "../src/editor/frontmatter";

function update(text: string, path: string[], value: Property["value"]) {
  const edit = propertyChange(text, path, value);
  assert(edit);
  return text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
}

it("retains original keys, dates and line endings through a journal edit", () => {
  const journal =
    "\ufeff--- \r\ncreation date: 2026-12-31 02:32\r\nmodification date: 11/05/2024 09:37 02\r\n... \r\nbody";
  expect(parseFrontmatter(journal)).toEqual({
    from: 0,
    to: journal.indexOf("\r\nbody"),
    fields: [
      { path: ["creation date"], value: "2026-12-31 02:32", editable: true },
      { path: ["modification date"], value: "11/05/2024 09:37 02", editable: true },
    ],
  });
  expect(update(journal, ["creation date"], "2026-12-31 20:48")).toBe(
    journal.replace("02:32", "20:48"),
  );
});

it("edits nested Kindle metadata by key path, retaining quotes, numeric types and comments", () => {
  const book =
    "---\nkindle-sync:\n  bookId: '1234'\n  title: 'A: book'\n  author: Ann # byline\n  highlightsCount: 102\ntitle: Other\n---\n🌊";
  const title = ["kindle-sync", "title"];
  expect(parseFrontmatter(book)?.fields.map((f) => f.value)).toEqual([
    "1234",
    "A: book",
    "Ann",
    102,
    "Other",
  ]);
  expect(update(book, title, "Sam's: memoir")).toBe(book.replace("'A: book'", "'Sam''s: memoir'"));
  expect(update(book, ["kindle-sync", "author"], "A # B")).toBe(book.replace("Ann", '"A # B"'));
  expect(update(book, ["kindle-sync", "highlightsCount"], 103)).toBe(book.replace("102", "103"));
  expect(propertyChange(book, ["kindle-sync.title"], "stale")).toBeNull();
  expect(propertyChange(book, title, "A: book")).toBeNull();
});

it("preserves IDs, blank fields, booleans and adjacent source comments", () => {
  const note =
    '---\n# Sync\nid: "001"\ntags: [] # tags\nhidden: false\nsource: # url\nurl: ""\n---';
  expect(update(note, ["tags"], ["korean", "languagelearning"])).toBe(
    note.replace("[]", "[korean, languagelearning]"),
  );
  expect(update(note, ["hidden"], true)).toBe(note.replace("false", "true"));
  expect(update(note, ["source"], "Book")).toBe(note.replace("# url", "Book # url"));
  expect(update(note, ["url"], "true")).toBe(note.replace('""', '"true"'));
});

it("preserves block indentation, including a CRLF block list and a final delimiter", () => {
  const list = "---\r\ntags:\r\n  - korean\r\n  - 'languagelearning'\r\n---";
  expect(update(list, ["tags"], ["korean", "new", "end"])).toBe(
    list.replace("languagelearning'", "new'\r\n  - end"),
  );
  expect(update(list, ["tags"], [])).toBe("---\r\ntags:\r\n  []\r\n---");
  const plain = "---\ntags:\n- a\n- b\nother: 1\n---";
  expect(parseFrontmatter(update(plain, ["tags"], []))?.fields[0]?.value).toEqual([]);
});

it("won't flatten multiline prose or discard comments inside lists", () => {
  for (const item of [
    '"first\\nsecond"',
    '["first\\rsecond"]',
    "|\n  first\n  second",
    ">-\n  text",
    "[ # keep\n ]",
    "[one, # keep\n two]",
    "\n  - x\n  # preserve\n  - y",
  ]) {
    const text = "---\nkey: " + item + "\nextra: 1\n---";
    expect(parseFrontmatter(text)?.fields[0]?.editable).toBe(false);
    expect(propertyChange(text, ["key"], item.startsWith("[") ? ["test"] : "test")).toBeNull();
    expect(update(text, ["extra"], 2)).toBe(text.replace("extra: 1", "extra: 2"));
  }
});

it("leaves invalid, ambiguous, unsupported and oversized headers entirely in source", () => {
  for (const bad of [
    "",
    "key: [bad",
    "key: a\nkey: b",
    "key: &a xxx\nother: *a",
    "key: !!binary YQ==",
    "tags: [one, 2]",
    "tags: [*a]",
    "x: " + "a".repeat(32768),
    "key: .inf",
    "key: 123456789123456789123456789",
    "mapping: {}",
  ]) {
    expect(parseFrontmatter("---\n" + bad + "\n---")).toBeNull();
  }
  for (const text of [
    "body\n---\ntags: []\n---",
    "---\ntitle: open",
    "-----\ntitle: rule\n---",
    " ---\ntitle: prose\n---",
  ])
    expect(parseFrontmatter(text)).toBeNull();
});

it("round-trips deterministic scalar and array edits without introducing YAML keys or changing the note body", () => {
  const choices = [
    "🛶",
    "a",
    "水",
    "---",
    "\n",
    "'",
    '"',
    "'",
    ": ",
    "#",
    "!",
    "*",
    "1",
    "[",
    "]",
    "true",
    "null",
    "~",
    "\\",
    "\t",
    "\r",
    " ",
  ];
  let state = 8539;
  const pick = (n: number) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  const word = () => Array.from({ length: pick(9) }, () => choices[pick(choices.length)]).join("");
  const suffix = "\nkeep: 12 # preserved\n---\nOriginal body\n---";
  for (let i = 0; i < 180; i++) {
    const old = ["'before'", '"before"', "before", "[foo, bar]", "\n  - foo\n  - bar"][i % 5]!;
    const next = i % 5 < 3 ? word() : [word(), word()];
    const result = update("---\nkey: " + old + suffix, ["key"], next);
    assert(result.endsWith(suffix));
    const yaml = result.slice(4, result.indexOf("\n---\n"));
    assert.deepEqual(parse(yaml), { key: next, keep: 12 });
  }
});

it("rejects a stale form even if React hasn't rerendered, accepting unrelated updates", () => {
  const source = "---\ntitle: One\nauthor: First\n---";
  const author = parseFrontmatter(source)!.fields[1];
  expect(
    propertyChange(source.replace("First", "Second"), author.path, "Third", author),
  ).toBeNull();
  expect(
    propertyChange(source.replace("One", "A longer title"), author.path, "Third", author)?.insert,
  ).toBe("Third");
});
