import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { EditorState } from "@codemirror/state";
import { markdownSupport } from "@workbench/markdown-live/markdown";
import { formatSource } from "../src/editor/format-source";
import { loadOxfmt } from "../src/editor/oxfmt";
import { codeTarget } from "../src/editor/format";

beforeAll(async () => {
  const wasm = await readFile(new URL("../src/editor/oxfmt.wasm", import.meta.url));
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(wasm)));
});
afterAll(() => vi.unstubAllGlobals());

function target(doc: string, anchor: number) {
  return codeTarget(
    EditorState.create({ doc, selection: { anchor }, extensions: markdownSupport }),
  );
}

async function formatted(source: string, language: string, prefix = "", tabWidth = 2) {
  const result = formatSource(await loadOxfmt(), { source, language, prefix, tabWidth });
  if ("error" in result) throw Error(result.error);
  return EditorState.create({ doc: source }).update({ changes: result.edits }).state.doc.toString();
}

describe("format in place", () => {
  test("only a complete top-level fence can be targeted independently", () => {
    const doc = "Essay\n\n  ~~~TS meta\n  const value=1\n  ~~~\n\nEnd";
    for (const anchor of [
      doc.indexOf("~~~"),
      doc.indexOf("meta"),
      doc.indexOf("const"),
      doc.lastIndexOf("~~~") + 3,
    ]) {
      const { from, to, prefix, language } = target(doc, anchor);
      expect({ prefix, language }).toEqual({ prefix: "  ", language: "ts" });
      expect(doc.slice(from, to)).toBe("  const value=1\n");
    }
    expect(() => target(doc, 1)).toThrow("cursor");
    expect(() => target("~~~js\nlet a", 8)).toThrow("Close");
    expect(() => target("> ~~~js\n> let a\n> ~~~", 11)).toThrow("list or quote");
  });
  test("format an indented fence with the configured width and preserve Unicode", async () => {
    expect(await formatted('  function go(){return "🌊"}\n', "ts", "  ", 4)).toBe(
      '  function go() {\n      return "🌊";\n  }\n',
    );
  });
  test("GFM with embedded code keeps wiki links, tasks and diagram source", async () => {
    const md =
      "> [!note] Tide\n> [[Pier|Map]]\n\n- [x] 🌊\n\n~~~ts\nconst x=1\n~~~\n\n~~~mermaid\nflowchart LR\nA-->B\n~~~";
    const output = await formatted(md, "markdown");
    expect(output).toContain("[[Pier|Map]]");
    expect(output).toContain("- [x] 🌊");
    expect(output).toContain("const x = 1;");
    expect(output).toContain("flowchart LR\nA-->B");
    expect(await formatted(output, "markdown")).toBe(output);
  });
  test.each([
    ["js", "let a=1", "let a = 1;"],
    ["json", '{"ok":true}', '{ "ok": true }'],
    ["css", "a{x:y}", "a {\n  x: y;\n}"],
    ["html", "<div   id='a'>ABC</div>", '<div id="a">ABC</div>'],
    ["scss", "$x:1;", "$x: 1;"],
    ["less", "@x:1;", "@x: 1;"],
    ["yaml", "foo:   1", "foo: 1"],
  ])("formats %s", async (language, source, expected) => {
    expect(await formatted(source, language)).toBe(expected);
  });
  test("preserves Unicode after growing the worker buffer across fences", async () => {
    const value = "🦋".repeat(40_000);
    const source = '~~~js\nconst x="' + value + '"\n~~~\n\n~~~yaml\nwave:    🌊\n~~~';
    const output = await formatted(source, "md");
    expect(output).toContain(value);
    expect(output).toContain("wave: 🌊");
    expect(await formatted(output, "md")).toBe(output);
  });
  test("invalid and unsupported snippets return no edits", async () => {
    await expect(formatted("const =", "js")).rejects.toThrow("syntax");
    await expect(formatted("A-->B", "mermaid")).rejects.toThrow("formatter");
  });
});

test("Markdown preserves opaque fenced literals, diff context, markers and metadata", async () => {
  const examples = [
    '```python title="hello"',
    's = """foo  ',
    "bar   ",
    '"""',
    "```",
    "",
    "~~~~diff",
    " hello",
    " ",
    "+bye",
    "~~~~",
  ].join("\n");
  expect(await formatted("#  Heading\n\n" + examples, "markdown")).toBe("# Heading\n\n" + examples);
});

test("Markdown inside Markdown cannot close the outer fence", async () => {
  const source = "~~~ts\nconst a=2\n~~~\n";
  const result = formatSource(await loadOxfmt(), {
    source,
    language: "md",
    prefix: "",
    marker: "```",
    tabWidth: 2,
  });
  if ("error" in result) throw Error(result.error);
  const doc = EditorState.create({ doc: source })
    .update({ changes: result.edits })
    .state.doc.toString();
  expect(doc).toBe("~~~ts\nconst a = 2;\n~~~\n");
});

test("indented code preserves exact whitespace in multiline strings", async () => {
  const source = '    x="""foo  \n    bar    \n    """\n';
  expect(await formatted(source, "markdown")).toBe(source);
});

test("format 400 functions without replacing their identifiers or braces", async () => {
  const code = Array.from(
    { length: 400 },
    (_, i) => "export function level" + i + "(x:number){return x>" + i + "}",
  ).join("\n");
  const result = formatSource(await loadOxfmt(), {
    source: code,
    language: "ts",
    prefix: "",
    tabWidth: 2,
  });
  if ("error" in result) throw Error(result.error);
  expect(result.edits).toHaveLength(2400);
  expect(result.edits.every((e) => e.from === e.to && /^[\s;]+$/.test(e.insert))).toBe(true);
  const output = EditorState.create({ doc: code })
    .update({ changes: result.edits })
    .state.doc.toString();
  expect(output).toContain("return x > 399;");
  expect(await formatted(output, "ts")).toBe(output);
});

test.each(["9. Q\n2. Text\n\n       x=1\n", "-  text\n\n       x=1\n"])(
  "declines list indentation changes that would reinterpret literal code in %s",
  async (source) => {
    await expect(formatted(source, "markdown")).rejects.toThrow("safely");
  },
);
test("nested examples stay literal even when a supported language is named", async () => {
  const source = "- Text\n\n  ~~~js\n  const x=1\n  ~~~";
  expect(await formatted(source, "markdown")).toBe(source);
});
test("a second format still checks code when Markdown is already clean", async () => {
  const source =
    "Text with *emphasis* and a [link](https://example.org).\n\n~~~js\nconst x=1\n~~~\n";
  const output = await formatted(source, "markdown");
  expect(output).toContain("const x = 1;");
  expect(await formatted(output, "markdown")).toBe(output);
});
