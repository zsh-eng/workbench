import { describe, expect, it } from "vite-plus/test";
import {
  classesOf,
  parseMarkdown,
  promptMarkdown,
  textOf,
  wikiTarget,
  type MarkdownElement,
  type MarkdownNode,
} from "@/v2/behaviors/markdown";

/** Every element of a document, in its order. */
function elements(nodes: readonly MarkdownNode[]): MarkdownElement[] {
  return nodes.flatMap((node) =>
    node.type === "element" ? [node, ...elements(node.children)] : [],
  );
}
const tagsOf = (markdown: string, options?: Parameters<typeof parseMarkdown>[1]) =>
  elements(parseMarkdown(markdown, options).blocks.map((block) => block.node));
const find = (all: MarkdownElement[], tag: string) => all.filter((node) => node.tagName === tag);

describe("v2 Markdown: the same class of things as classic Med", () => {
  it("reads GitHub's Markdown: tables, task lists, nested and numbered lists, and marks", () => {
    const all = tagsOf(
      [
        "| a | b |",
        "|:--|--:|",
        "| 1 | 2 |",
        "",
        "1. one",
        "   - nested *em* ~~gone~~",
        "2. two",
        "",
        "- [x] done",
        "- [ ] todo",
        "",
        "A [link](https://example.com) and ![alt](https://example.com/a.png).",
      ].join("\n"),
    );
    expect(find(all, "th").map((cell) => cell.properties.align)).toEqual(["left", "right"]);
    expect(find(all, "ol")).toHaveLength(1);
    expect(find(all, "ul")).toHaveLength(2);
    expect(find(all, "em").map(textOf)).toEqual(["em"]);
    expect(find(all, "del").map(textOf)).toEqual(["gone"]);
    expect(find(all, "input").map((box) => Boolean(box.properties.checked))).toEqual([true, false]);
    expect(find(all, "a")[0]?.properties.href).toBe("https://example.com");
    expect(find(all, "img")[0]?.properties).toMatchObject({
      src: "https://example.com/a.png",
      alt: "alt",
    });
  });

  it("reads footnotes, folds and math", () => {
    const all = tagsOf(
      [
        "Term[^1] and $a+b$.",
        "",
        "<details><summary>Fold</summary>",
        "",
        "Inside.",
        "",
        "</details>",
        "",
        "$$",
        "x^2",
        "$$",
        "",
        "[^1]: Note.",
      ].join("\n"),
    );
    expect(find(all, "sup")).toHaveLength(1);
    expect(find(all, "section").map(classesOf)).toEqual([["footnotes"]]);
    expect(find(all, "summary").map(textOf)).toEqual(["Fold"]);
    const math = find(all, "code").filter((code) => classesOf(code).includes("language-math"));
    expect(math.map(textOf).map((tex) => tex.trim())).toEqual(["a+b", "x^2"]);
    expect(classesOf(math[1]!)).toContain("math-display");
  });

  it("names each heading, and numbers a name that repeats", () => {
    const { headings, blocks } = parseMarkdown("# Plan\n\n## Steps\n\ntext\n\n## Steps\n");
    expect(headings).toEqual([
      { id: "md-plan", text: "Plan", level: 1, line: 1 },
      { id: "md-steps", text: "Steps", level: 2, line: 3 },
      { id: "md-steps-1", text: "Steps", level: 2, line: 7 },
    ]);
    expect(blocks.map((block) => [block.start, block.end])).toEqual([
      [1, 1],
      [3, 3],
      [5, 5],
      [7, 7],
    ]);
  });

  it("reads a dollar as math in a document and as text in a reply", () => {
    const isMath = (code: MarkdownElement) => classesOf(code).includes("language-math");
    expect(tagsOf("Costs $5 and $HOME is set.", { kind: "reply" }).filter(isMath)).toEqual([]);
    expect(tagsOf("So $a+b$ holds.", { kind: "reply" }).filter(isMath)).toHaveLength(1);
    expect(tagsOf("So $a+b$ holds.", { kind: "document" }).filter(isMath)).toHaveLength(1);
  });

  it("keeps a table's source range through formatting, including tables in folds", () => {
    const html = "<table>\n<tr><th>Name</th></tr>\n<tr><td>Ice<br>cream</td></tr>\n</table>";
    const pipe = "| Key |\n|---|\n| <kbd>K</kbd> |";
    const { blocks } = parseMarkdown([pipe, html, "After."].join("\n\n"));
    expect(blocks.map((b) => [b.node.tagName, b.start, b.end, b.tableSource])).toEqual([
      ["table", 1, 3, pipe],
      ["table", 5, 8, undefined],
      ["p", 10, 10, undefined],
    ]);
    expect(
      parseMarkdown('<table style="color:red"><tr><td>A | B<br>\n- West</td></tr></table>')
        .blocks[0]?.tableSource,
    ).toBeUndefined();
    const folded = tagsOf("<details><summary>Menu</summary>\n" + html + "\n</details>");
    expect(find(folded, "table")).toHaveLength(1);
    expect(find(folded, "br")).toHaveLength(1);
    expect(find(folded, "summary").map(textOf)).toEqual(["Menu"]);
  });

  it("draws description images without importing scripts", () => {
    const html = '<img src="https://example.com/b.png" width="40"> <script>alert(1)</script>';
    const description = tagsOf(html, { kind: "description" });
    expect(find(description, "img")[0]?.properties.src).toBe("https://example.com/b.png");
    expect(find(description, "script")).toEqual([]);
    expect(find(tagsOf(html), "img")).toEqual([]);
  });

  it("makes wiki links only where the place has them", () => {
    const href = (options?: Parameters<typeof parseMarkdown>[1]) =>
      find(tagsOf("See [[Other Note|there]].", options), "a").map((a) => a.properties.href);
    expect(href({ wikiLinks: true })).toEqual(["med-vault:wiki:Other%20Note"]);
    expect(href()).toEqual([]);
    expect(wikiTarget("med-vault:wiki:Other%20Note")).toBe("Other Note");
    // A link that a description wrote by hand, with a target that does not decode.
    expect(wikiTarget("med-vault:wiki:%")).toBeUndefined();
    expect(wikiTarget("https://example.com")).toBeUndefined();
  });

  it("keeps a block's signature and key when the text above it changes", () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    const before = parseMarkdown(`First.\n\n${table}\n\nLast.`);
    const after = parseMarkdown(`First, changed.\n\nA new paragraph.\n\n${table}\n\nLast.`);
    const tableOf = (document: typeof before) =>
      document.blocks.find((block) => block.node.tagName === "table")!;
    expect(tableOf(after).signature).toBe(tableOf(before).signature);
    expect(tableOf(after).key).toBe(tableOf(before).key);
    expect(tableOf(after).start).toBe(tableOf(before).start + 2);
  });

  it("keeps the key of a reply's last block while the reply streams", () => {
    const start = "First.\n\n```ts\nconst a = 1;\n```\n\nThe last para";
    const before = parseMarkdown(start, { kind: "reply" });
    const after = parseMarkdown(`${start}graph grows.`, { kind: "reply" });
    expect(after.blocks.map((block) => block.key)).toEqual(before.blocks.map((block) => block.key));
    expect(after.blocks.at(-1)!.signature).not.toBe(before.blocks.at(-1)!.signature);
    expect(after.blocks[1]!.signature).toBe(before.blocks[1]!.signature);
  });

  it("has two signatures for words in bold and words after bold", () => {
    const signature = (markdown: string) => parseMarkdown(markdown).blocks[0]!.signature;
    expect(signature("> **a** b")).not.toBe(signature("> **a b**"));
  });

  it("reads what the user typed as plain text, or as Markdown with its line breaks", () => {
    expect(promptMarkdown("Use <Foo> here\nand there")).toBeUndefined();
    expect(promptMarkdown("Use `Foo` here\nand there")).toBe("Use `Foo` here  \nand there");
  });

  it("gives two equal blocks two keys", () => {
    const { blocks } = parseMarkdown("Same.\n\nSame.\n");
    expect(blocks[0]!.signature).toBe(blocks[1]!.signature);
    expect(new Set(blocks.map((block) => block.key)).size).toBe(2);
  });
});

it("draws a Mermaid fence only after it closes or its reply settles", () => {
  const open = "Route\n\n```mermaid\nflowchart LR\nA --> B\n";
  const last = (markdown: string, streaming = true) =>
    parseMarkdown(markdown, { kind: "reply", streaming }).blocks.at(-1)!;
  expect(last(open).node.properties.dataDiagramStreaming).toBe(true);
  expect(last(open + "```").node.properties.dataDiagramStreaming).toBeUndefined();
  expect(last(open).signature).not.toEqual(last(open + "```").signature);
  expect(last(open, false).node.properties.dataDiagramStreaming).toBeUndefined();
  expect(last("~~~mermaid\ninvalid prefix").node.properties.dataDiagramStreaming).toBe(true);
  expect(last("> ```mermaid\n> graph LR").signature).toContain("dataDiagramStreaming");
  expect(last(open + "```\n\nMore text").signature).not.toContain("dataDiagramStreaming");
});
