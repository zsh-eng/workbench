import { expect, it } from "vite-plus/test";
import { parser } from "@lezer/markdown";
import { parseNote, VaultIndex } from "../src/search";

const file = (id: string, path: string, text = "") => ({ id, path, text, updatedAt: 1 });

it("retains code-unit offsets and syntax for local links, wiki aliases, images and references", () => {
  const text = [
    "---",
    "title: [[not a reference]]",
    "---",
    "🪴 [[Notes/Lake#Shore|the lake]] and ![[pic.png|400]]",
    '[See it](<Notes/Lake.md#Lake%20shore> "Caption") ![lake](Assets/pic.png)',
    "[source][key] [KEY][] [Key]",
    "",
    "[key]: Notes/Lake.md",
    "",
    "Inline \u0060[[hidden]] [gone](no.md)\u0060 and \\[[escape]]",
    "~~~md",
    "[[also hidden]] #bad",
    "~~~",
    "",
    "<!-- [[not visible]] -->",
    "",
    "[external](https://example.org/a) [mail](mailto:user@example.org)",
  ].join("\r\n");
  const { links, metadata } = parseNote("A.md", text);
  expect(metadata.tags).toEqual([]);
  expect(links.map((l) => text.slice(l.from, l.to))).toEqual([
    "[[Notes/Lake#Shore|the lake]]",
    "![[pic.png|400]]",
    '[See it](<Notes/Lake.md#Lake%20shore> "Caption")',
    "![lake](Assets/pic.png)",
    "[source][key]",
    "[KEY][]",
    "[Key]",
  ]);
  expect(links[0]).toMatchObject({
    line: 4,
    destination: "Notes/Lake",
    fragment: "Shore",
    alias: "the lake",
    embed: false,
  });
  expect(links[1]).toMatchObject({ line: 4, destination: "pic.png", embed: true, alias: "400" });
  expect(links[2]).toMatchObject({
    line: 5,
    destination: "Notes/Lake.md",
    fragment: "Lake shore",
    alias: "See it",
  });
  expect(links[3]).toMatchObject({ embed: true, syntax: "markdown", alias: "lake" });
  for (const link of links.slice(4))
    expect(link).toMatchObject({ line: 6, destination: "Notes/Lake.md" });
});

it("resolves relative, root, self, escaped paths, aliases and embedded assets without leaving a vault", () => {
  const index = new VaultIndex();
  index.replace([
    file(
      "s",
      "Folder/index.md",
      "[[Name]] [a](Name.md) [[#Here]] ![[Slide%20A.png]] [[Other name]] [#](../A%23B.md)",
    ),
    file("r", "Name.md", "---\naliases: [Other name]\n---\n"),
    file("n", "Folder/Name.md"),
    file("i", "Assets/Slide A.png"),
    file("h", "A#B.md"),
  ]);
  expect(index.outgoing("s").map((l) => l.targetId)).toEqual(["r", "n", "s", "i", "r", "h"]);
  expect(index.resolve("s", "./name")).toEqual({ targetId: "n", reason: null });
  expect(index.resolve("s", "../Name#Something|alias")).toEqual({ targetId: "r", reason: null });
  expect(index.resolve("s", "%2e%2e/%2e%2e/Name.md").reason).toBe("outside-vault");
  expect(index.resolve("s", "/Name.md").reason).toBe("outside-vault");
  expect(index.resolve("s", "file:///Name.md").reason).toBe("outside-vault");
  expect(index.resolve("s", "missing").reason).toBe("missing");
  expect(index.backlinks("r").map((l) => l.alias)).toEqual(["", ""]);
  expect(index.backlinks("h")[0]?.fragment).toBe("");
  expect(index.backlinks("i")[0]?.embed).toBe(true);
});

it("updates incoming links even if only a target changes, and leaves ambiguous names unresolved", () => {
  const index = new VaultIndex();
  const source = file("s", "Book.md", "[[Chapter]] [[Alias]] [[FUTURE]]");
  const first = file("1", "One/Chapter.md", "---\nalias: Alias\n---\n");
  index.replace([first, source]);
  expect(index.backlinks("1")).toHaveLength(2);
  index.update([file("2", "Two/Chapter.md"), file("3", "Future.md")]);
  expect(index.outgoing("s").map((l) => l.reason)).toEqual(["ambiguous", null, null]);
  expect(index.backlinks("1")).toHaveLength(1);
  expect(index.backlinks("3")).toHaveLength(1);
  index.update([file("1", "One/Changed.md")]);
  expect(index.backlinks("2")).toHaveLength(1);
  expect(index.backlinks("1")).toHaveLength(0);
  index.remove("s");
  expect(index.backlinks("2")).toEqual([]);
  expect(index.backlinks("3")).toEqual([]);
});

it("matches Lezer link spans through emphasis, prose, escaped punctuation, code and hard breaks", () => {
  const prose = "A sentence about a topic. ".repeat(50);
  const text = [
    prose + "**[bold link](bold.md)**  \nText",
    "[📚](a_(b).md)\\\n![alt](image.png)",
    "  * [hello \\] world](two.md)",
    "\u0060[x](ignored.md)\u0060",
    "~~~",
    "[bad](no.md)",
    "~~~",
  ].join("\n\n");
  const reference: string[] = [];
  parser.parse(text).iterate({
    enter(node) {
      if ((node.name === "Link" || node.name === "Image") && node.node.getChild("URL"))
        reference.push(text.slice(node.from, node.to));
    },
  });
  expect(reference).toHaveLength(4);
  expect(parseNote("Any.md", text).links.map((link) => text.slice(link.from, link.to))).toEqual(
    reference,
  );
});
