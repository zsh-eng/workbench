import { expect, it } from "vite-plus/test";
import { VaultIndex, type SearchEntry } from "../src/search";

function file(id: string, text: string, path = id + ".md", updatedAt = 1): SearchEntry {
  return { id, text, path, updatedAt };
}

it("keeps UTF-16 source ranges through case, compatibility, accents, whitespace and joined emoji", () => {
  const index = new VaultIndex();
  const text =
    "🪴 This is one line.\r\n\nA\u030a Åland  \tCafe\u0301; oﬃce — Straße.\n👩‍💻 研究   끝";
  index.replace([file("intro", text)]);
  for (const [query, expected, line] of [
    ["aland cafe", "Åland  \tCafe\u0301", 3],
    ["office - strasse", "oﬃce — Straße", 3],
    ["👩‍💻 研究", "👩‍💻 研究", 4],
    ["研究 끝", "研究   끝", 4],
    ["ffi", "ﬃ", 3],
  ] as const) {
    const hit = index.search('body:"' + query + '"')[0]!;
    expect(hit.line).toBe(line);
    expect(text.slice(hit.from, hit.to)).toBe(expected);
    expect(hit.highlights.map((m) => hit.snippet.slice(m.from, m.to))).toContain(expected);
  }
});

it("places the actual body jump first under filters, Unicode and the mark cap", () => {
  const index = new VaultIndex();
  for (const indent of ["", "   ", "🪴".repeat(40) + " ".repeat(9)]) {
    const text = "# Pigment\r\n" + indent + "Co\u0301balt coast " + "x ".repeat(60);
    index.replace([file("Pigment", text)]);
    for (const query of [
      "file:Pigment body:cobalt",
      "title:pigment content:cobalt",
      "body:x body:cobalt",
    ]) {
      const hit = index.search(query)[0]!;
      const first = hit.highlights[0]!;
      expect(hit.line).toBe(2);
      expect(hit.snippet.slice(first.from, first.to)).toBe("Co\u0301balt");
      expect(text.slice(hit.from, hit.to)).toBe("Co\u0301balt");
      expect(hit.highlights.length).toBeLessThanOrEqual(32);
    }
  }
});

it("orders quick open by name, allows subsequences and searches assets without blobs", () => {
  const index = new VaultIndex();
  const entries = [
    file("a", "# Distributed Systems", "Notes/Reading.md", 20),
    file("b", "only a mention of distributed systems", "Notes/Someone.md", 30),
    file("c", "", "Images/Map.png", 50),
    file("d", "draft", "Studies/Distributed Systems.md", 10),
  ];
  index.replace(entries);
  const open = (query: string) => index.search(query, { mode: "open" }).map((h) => h.id);
  expect(open("distributed systems")).toEqual(["d", "a"]);
  expect(open("dsy")).toContain("a");
  expect(open("only a mention")).toEqual([]);
  expect(open("")).toEqual(["c", "b", "a", "d"]);
  expect(index.search("distributed systems").map((h) => h.id)).toEqual(["d", "a", "b"]);
  expect(index.search("ext:.png path:images")[0]).toMatchObject({ id: "c", from: 0, to: 0 });
  expect(index.search("title:distributed")).toHaveLength(2);
  expect(index.search("")).toEqual([]);
  expect(index.search("a", { limit: 0 })).toEqual([]);
  const earlier = index.search("d");
  index.replace(entries.reverse());
  expect(index.search("d")).toEqual(earlier);
});

it("combines quoted phrases, tags, folders and exclusions and projects lightweight frontmatter", () => {
  const index = new VaultIndex();
  const text = [
    "---",
    "title: 'A notebook'",
    'aliases: [River, "Tides, Vol. 2"]',
    "tags:",
    "  - Reading",
    "  - topics/fdb",
    "---",
    "# Introduction",
    "There is a new  idea #café/espresso and #11. \u0060#noise\u0060",
    "## More",
    "[[See also#Heading]]",
  ].join("\n");
  index.replace([file("a", text, "Daily/read.md"), file("b", text + " draft", "Archive/read.md")]);
  expect(index.metadata("a")).toMatchObject({
    title: "A notebook",
    aliases: ["River", "Tides, Vol. 2"],
    tags: ["Reading", "topics/fdb", "café/espresso"],
    headings: [
      { level: 1, line: 8, title: "Introduction" },
      { level: 2, line: 10, title: "More" },
    ],
  });
  expect(index.search('tag:topics #cafe "new idea" -path:archive').map((h) => h.id)).toEqual(["a"]);
  expect(index.search('title:"Tides, Vol. 2" -body:draft')[0]?.id).toBe("a");
  expect(index.search("tag:top")).toEqual([]);
  expect(index.search("#heading")).toEqual([]);
  expect(index.search("title:river path:daily")[0]?.id).toBe("a");
  expect(index.search('body:"new idea" tag:#reading')[0]?.line).toBe(9);
});

it("keeps a bounded, stable top K across signature blocks, removals and ID reuse", () => {
  const index = new VaultIndex();
  const entries = Array.from({ length: 1543 }, (_, i) =>
    file(String(i), "seldom " + i, "Groups/" + i + ".md", i),
  );
  index.replace(entries);
  expect(index.size).toBe(entries.length);
  expect(index.search("seldom", { limit: 5 }).map((h) => h.id)).toEqual([
    "1542",
    "1541",
    "1540",
    "1539",
    "1538",
  ]);
  index.update([file("1542", "changed")], ["1541", "1540"]);
  expect(index.search("seldom", { limit: 2 }).map((h) => h.id)).toEqual(["1539", "1538"]);
  index.update([file("1541", "changed"), file("new", "new content")]);
  expect(index.search("changed").map((h) => h.id)).toEqual(["1541", "1542"]);
  expect(index.search("seldom", { limit: 999 })).toHaveLength(200);
  index.replace([]);
  expect(index.search("seldom")).toEqual([]);
  expect(index.size).toBe(0);
});
