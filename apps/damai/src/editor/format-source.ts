import { parsers } from "./format-languages";
import { formatEdits, type Edit } from "./format-edits";
import { parser as markdown } from "@lezer/markdown";
import { format, type Engine } from "./oxfmt";

// Only the block grammar determines the boundaries of code examples.
// Skip inline tokenization of prose, including links and emphasis.
const blocksOnly = markdown.configure({
  parseInline: [{ name: "SkipInline", before: "Escape", parse: (cx) => cx.end }],
});

export type FormatRequest = {
  source: string;
  marker?: string;
  language: string;
  tabWidth: number;
  prefix: string;
};
export type FormatResult = ({ edits: Edit[] } | { error: string }) & { recycle?: boolean };

export function formatSource(
  engine: Engine,
  { source, language, marker, prefix, tabWidth }: FormatRequest,
): FormatResult {
  const parser = parsers.get(language);
  if (!parser)
    return {
      error: language
        ? "No formatter for this language."
        : "Add a language to the opening fence first.",
    };
  let output;
  try {
    output = print(engine, source, parser, tabWidth, prefix);
    if (marker && closesFence(output, marker))
      return { error: "Formatting would close the surrounding code block." };
  } catch (error) {
    return {
      error: "Couldn’t safely format this text. Check the syntax and code fences.",
      recycle: !(error instanceof SyntaxError),
    };
  }
  if (output === source) return { edits: [] };
  // Keep the original character IDs and positions of unchanged spans in
  // split panes and in Loro. Never fall back to overwriting the whole note.
  const edits = formatEdits(source, output);
  if (!edits) return { error: "Too many changes at once. Try formatting one code block." };
  return { edits };
}

function closesFence(text: string, marker: string) {
  return text.split("\n").some((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith(marker) && !trimmed.split(marker[0]).join("");
  });
}

function print(engine: Engine, source: string, parser: string, tabWidth: number, prefix: string) {
  const input = prefix
    ? source.replace(/^ {1,3}/gm, (spaces) => spaces.slice(prefix.length))
    : source;
  let output = format(engine, parser, input, tabWidth);
  if (parser === "markdown") output = preserveExamples(engine, input, output, tabWidth);
  if (prefix) output = output.replace(/^(?=.)/gm, prefix);
  if (!source.endsWith("\n")) output = output.replace(/\n$/, "");
  return output;
}

// Even with embedded formatting disabled, a Markdown printer may change
// delimiters or trim significant whitespace in a diff or multiline string.
// Keep the original fences and format only explicitly supported bodies.
function preserveExamples(engine: Engine, input: string, output: string, tabWidth: number) {
  // Indented code requires at least four spaces or a tab. A fence
  // requires at least three backticks or tildes. Check both versions.
  const possible = /\t| {4}|```|~~~/;
  if (!possible.test(input) && !possible.test(output)) return output;
  function examples(text: string) {
    const blocks: {
      from: number;
      to: number;
      body: number;
      end: number;
      prefix: string;
      language: string;
      marker: string;
      nested: boolean;
    }[] = [];
    blocksOnly.parse(text).iterate({
      enter(ref) {
        if (ref.name === "CodeBlock") {
          // Indented code has no language marker. Keep the complete lines,
          // including indentation and whitespace inside string literals.
          const from = text.lastIndexOf("\n", ref.from - 1) + 1;
          blocks.push({
            from,
            to: ref.to,
            body: ref.from,
            end: ref.to,
            prefix: text.slice(from, ref.from),
            language: "",
            marker: "",
            nested: ref.node.parent?.name !== "Document",
          });
          return false;
        }
        if (ref.name !== "FencedCode") return;
        const node = ref.node;
        const close = node.lastChild;
        if (close?.name !== "CodeMark" || node.from === close.from)
          throw Error("Incomplete example");
        const info = node.getChild("CodeInfo");
        const from = text.lastIndexOf("\n", node.from - 1) + 1;
        blocks.push({
          from,
          to: node.to,
          body: text.indexOf("\n", node.from) + 1,
          end: text.lastIndexOf("\n", close.from - 1) + 1,
          prefix: text.slice(from, node.from),
          language: info ? text.slice(info.from, info.to).split(/\s+/)[0].toLowerCase() : "",
          marker: text.slice(node.from, node.firstChild!.to),
          nested: node.parent?.name !== "Document",
        });
        return false;
      },
    });
    return blocks;
  }
  const before = examples(input),
    after = input === output ? before : examples(output);
  if (before.length !== after.length) throw Error("Example count changed");
  const result: string[] = [];
  let at = 0;
  for (const [i, block] of before.entries()) {
    const next = after[i];
    if (block.language !== next.language || !!block.marker !== !!next.marker)
      throw Error("Example type changed");
    result.push(output.slice(at, next.from));
    const original = input.slice(block.from, block.to);
    const printer = parsers.get(block.language);
    // A renumbered list can change how much indentation belongs to
    // its item. Restoring the old bytes could turn code into prose.
    if (
      (block.nested || next.nested) &&
      (block.nested !== next.nested || block.prefix !== next.prefix)
    )
      throw Error("Nested example indentation changed");
    if (block.nested || !block.marker || !printer || printer === "markdown") result.push(original);
    else {
      const code = print(
        engine,
        input.slice(block.body, block.end),
        printer,
        tabWidth,
        block.prefix,
      );
      if (closesFence(code, block.marker)) throw Error("Example delimiter collision");
      result.push(input.slice(block.from, block.body), code, input.slice(block.end, block.to));
    }
    at = next.to;
  }
  return result.join("") + output.slice(at);
}
