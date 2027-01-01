import { diffChars } from "diff";
import { format, loadOxfmt } from "./oxfmt";

export type FormatRequest = {
  source: string;
  marker?: string;
  language: string;
  tabWidth: number;
  prefix: string;
};
export type Edit = { from: number; to: number; insert: string };
export type FormatResult = { edits: Edit[] } | { error: string };

const parsers = new Map([
  ["javascript", "js"],
  ["typescript", "ts"],
  ["md", "markdown"],
  ["yml", "yaml"],
]);
for (const language of [
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "mts",
  "cts",
  "json",
  "jsonc",
  "json5",
  "css",
  "scss",
  "less",
  "html",
  "markdown",
  "yaml",
])
  parsers.set(language, language);

export async function formatSource({
  source,
  language,
  marker,
  prefix,
  tabWidth,
}: FormatRequest): Promise<FormatResult> {
  const parser = parsers.get(language);
  if (!parser)
    return {
      error: language
        ? "No formatter for this language."
        : "Add a language to the opening fence first.",
    };
  await loadOxfmt();
  let output;
  try {
    output = await print(source, parser, tabWidth, prefix);
    if (marker && closesFence(output, marker))
      return { error: "Formatting would close the surrounding code block." };
  } catch {
    return { error: "Couldn’t safely format this text. Check the syntax and code fences." };
  }
  if (output === source) return { edits: [] };
  // Keep the original character IDs and positions of unchanged spans in
  // split panes and in Loro. Never fall back to overwriting the whole note.
  const diff = diffChars(source, output, { timeout: 800, maxEditLength: 8192 });
  if (!diff) return { error: "Too many changes at once. Try formatting one code block." };
  const edits: Edit[] = [];
  let at = 0;
  for (const part of diff) {
    if (part.added || part.removed) {
      let last = edits.at(-1);
      if (!last || last.to !== at) {
        last = { from: at, to: at, insert: "" };
        edits.push(last);
      }
      if (part.added) last.insert += part.value;
      else {
        at += part.value.length;
        last.to = at;
      }
    } else at += part.value.length;
  }
  return { edits };
}

function closesFence(text: string, marker: string) {
  return text.split("\n").some((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith(marker) && !trimmed.split(marker[0]).join("");
  });
}

async function print(source: string, parser: string, tabWidth: number, prefix: string) {
  const input = prefix
    ? source.replace(/^ {1,3}/gm, (spaces) => spaces.slice(prefix.length))
    : source;
  let output = format(await loadOxfmt(), parser, input, tabWidth);
  if (parser === "markdown") output = await preserveExamples(input, output, tabWidth);
  if (prefix) output = output.replace(/^(?=.)/gm, prefix);
  if (!source.endsWith("\n")) output = output.replace(/\n$/, "");
  return output;
}

// Even with embedded formatting disabled, a Markdown printer may change
// delimiters or trim significant whitespace in a diff or multiline string.
// Keep the original fences and format only explicitly supported bodies.
async function preserveExamples(input: string, output: string, tabWidth: number) {
  const { parser } = await import("@lezer/markdown");
  function examples(text: string) {
    const blocks: {
      from: number;
      to: number;
      body: number;
      end: number;
      prefix: string;
      language: string;
      marker: string;
    }[] = [];
    parser.parse(text).iterate({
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
        });
        return false;
      },
    });
    return blocks;
  }
  const before = examples(input),
    after = examples(output);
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
    if (!block.marker && /^\s+$/.test(block.prefix) && /^\s+$/.test(next.prefix))
      result.push(original);
    else if (!/^ {0,3}$/.test(block.prefix) || !/^ {0,3}$/.test(next.prefix)) {
      if (original !== output.slice(next.from, next.to)) throw Error("Nested example changed");
      result.push(original);
    } else if (!printer || printer === "markdown") result.push(original);
    else {
      const code = await print(input.slice(block.body, block.end), printer, tabWidth, block.prefix);
      if (closesFence(code, block.marker)) throw Error("Example delimiter collision");
      result.push(input.slice(block.from, block.body), code, input.slice(block.end, block.to));
    }
    at = next.to;
  }
  return result.join("") + output.slice(at);
}
