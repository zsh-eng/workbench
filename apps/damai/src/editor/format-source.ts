import { diffChars } from "diff";
import { format } from "prettier/standalone";
import type { Plugin } from "prettier";

export type FormatRequest = {
  source: string;
  language: string;
  tabWidth: number;
  prefix: string;
};
export type Edit = { from: number; to: number; insert: string };
export type FormatResult = { edits: Edit[] } | { error: string };

const parsers = new Map([
  ["js", "babel"],
  ["javascript", "babel"],
  ["jsx", "babel"],
  ["mjs", "babel"],
  ["cjs", "babel"],
  ["ts", "typescript"],
  ["typescript", "typescript"],
  ["tsx", "typescript"],
  ["json", "json"],
  ["jsonc", "jsonc"],
  ["json5", "json5"],
  ["css", "css"],
  ["scss", "scss"],
  ["less", "less"],
  ["html", "html"],
  ["md", "markdown"],
  ["markdown", "markdown"],
]);

// Everything here runs in the worker. Load only the printers needed by
// this command, including those used by Markdown's embedded languages.
async function plugins(parser: string): Promise<Plugin[]> {
  const markdown = parser === "markdown";
  const web = markdown || parser === "html";
  const modules: Promise<Plugin>[] = [];
  if (markdown) modules.push(import("prettier/plugins/markdown"));
  if (web) modules.push(import("prettier/plugins/html"));
  if (web || ["css", "scss", "less"].includes(parser))
    modules.push(import("prettier/plugins/postcss"));
  if (web || parser === "typescript") modules.push(import("prettier/plugins/typescript"));
  if (web || parser === "babel" || parser.startsWith("json"))
    modules.push(import("prettier/plugins/babel"));
  if (web || parser === "typescript" || parser === "babel" || parser.startsWith("json"))
    modules.push(import("prettier/plugins/estree"));
  return Promise.all(modules);
}

export async function formatSource({
  source,
  language,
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
  // Strip and restore a top-level Markdown fence’s optional indentation.
  // Leave actual indentation inside template literals to the parser.
  const input = prefix
    ? source
        .split("\n")
        .map((line) => line.replace(/^ {0,3}/, (spaces) => spaces.slice(prefix.length)))
        .join("\n")
    : source;
  const loaded = await plugins(parser);
  let output;
  try {
    output = await format(input, {
      parser,
      plugins: loaded,
      tabWidth,
      proseWrap: "preserve",
      endOfLine: "lf",
    });
  } catch {
    return { error: "Check the syntax before formatting." };
  }
  if (prefix) output = output.replace(/^(?=.)/gm, prefix);
  if (!source.endsWith("\n")) output = output.replace(/\n$/, "");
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
      else last.to = at += part.value.length;
    } else at += part.value.length;
  }
  return { edits };
}
