import { describe, expect, it } from "vite-plus/test";
import { matchRanges, searchPalette, type PaletteCommandItem } from "@/v2/behaviors/palette";

const items: PaletteCommandItem[] = [
  { id: "new", group: "Go to", title: "New thread" },
  { id: "note", group: "Go to", title: "Open note", opens: "notes", keywords: "obsidian vault" },
  { id: "review", group: "View", title: "Show Review" },
  { id: "threads", group: "View", title: "Hide threads", keywords: "sidebar" },
  { id: "theme", group: "Settings", title: "Use Med Light", keywords: "theme appearance" },
];
const ids = (query: string, limit?: number) =>
  searchPalette(items, query, limit).rows.map((row) => row.item.id);

describe("v2 palette search", () => {
  it("shows every item in sections, in order, while the query is empty", () => {
    const results = searchPalette(items, "  ");
    expect(results.sections.map((section) => [section.group, section.rows.length])).toEqual([
      ["Go to", 2],
      ["View", 2],
      ["Settings", 1],
    ]);
    expect(results.rows.map((row) => row.item.id)).toEqual([
      "new",
      "note",
      "review",
      "threads",
      "theme",
    ]);
    expect(results.rows.every((row) => row.ranges === undefined)).toBe(true);
  });

  it("ranks a title that starts with the query, then a word that starts with it, then the rest", () => {
    // "th": no title starts with it; "thread" and "threads" start a word.
    expect(ids("th")).toEqual(["new", "threads", "theme"]);
    // "Show Review" starts with it; nothing else has it.
    expect(ids("show")).toEqual(["review"]);
    // "e" is inside words of every title: the items keep their order.
    expect(ids("e")).toEqual(["new", "note", "review", "threads", "theme"]);
  });

  it("puts a complete shortcut before scattered letters", () => {
    const commands = [
      { id: "palette", title: "Command palette", keywords: "cmd k" },
      { id: "symbols", title: "Find symbol", keywords: "cmd shift o" },
      { id: "find", title: "Find file", keywords: "cmd shift k cmd o" },
    ];
    expect(searchPalette(commands, "cmd o").rows[0]?.item.id).toBe("find");
  });

  it("puts a query in one list without sections", () => {
    const results = searchPalette(items, "o");
    expect(results.sections).toHaveLength(1);
    expect(results.sections[0]?.group).toBeUndefined();
  });

  it("finds a row by its keywords, after the rows that match by title", () => {
    expect(ids("sidebar")).toEqual(["threads"]);
    expect(ids("theme")).toEqual(["theme"]);
    expect(ids("vault note")).toEqual(["note"]);
  });

  it("matches each word of a query in any order", () => {
    expect(ids("light med")).toEqual(["theme"]);
    expect(ids("light dark")).toEqual([]);
  });

  it("returns no section when nothing matches", () => {
    const results = searchPalette(items, "zzz");
    expect(results.sections).toEqual([]);
    expect(results.total).toBe(0);
  });

  it("stops at the limit and reports how many match", () => {
    const results = searchPalette(items, "", 3);
    expect(results.rows).toHaveLength(3);
    expect(results.total).toBe(5);
    // The last section is cut, not dropped.
    expect(results.sections.map((section) => section.rows.length)).toEqual([2, 1]);
    expect(searchPalette(items, "e", 2).total).toBe(5);
  });
});

describe("v2 palette match ranges", () => {
  it("marks the query where it shows, without regard to case", () => {
    expect(matchRanges("New thread", "THR")).toEqual([[4, 7]]);
    expect(matchRanges("New thread", "")).toBeUndefined();
    expect(matchRanges("New thread", "xyz")).toBeUndefined();
  });

  it("marks each word of a query, in the title's order", () => {
    expect(matchRanges("Use Med Light", "light use")).toEqual([
      [0, 3],
      [8, 13],
    ]);
  });

  it("joins ranges that touch or overlap", () => {
    expect(matchRanges("threads", "thr hre")).toEqual([[0, 4]]);
  });

  it("marks nothing when one word is not in the title", () => {
    expect(matchRanges("Use Med Light", "light dark")).toBeUndefined();
  });
});
