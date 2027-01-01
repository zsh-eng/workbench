import { completionStatus } from "@codemirror/autocomplete";
import { indentLess, indentMore } from "@codemirror/commands";
import {
  Language,
  ParseContext,
  indentOnInput,
  indentUnit,
  languageDataProp,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { Parser, SyntaxNode } from "@lezer/common";
import { tagHighlighter, tags as t } from "@lezer/highlight";
import { parseCode } from "@lezer/markdown";
import { markdownLanguage, proseParser } from "@workbench/markdown-editor/language";
import { fenceEditing, sections } from "./markdown";

// Mount just the grammar over Lezer's CodeText ranges. No second document,
// language-specific keymap, completion service or HTML interpretation.
const grammars = new Map<string, () => Parser | null>();
function register(names: string, load: () => Promise<Language>) {
  let parser: Parser | null | undefined;
  let pending: Promise<void> | undefined;
  function get() {
    if (parser !== undefined) return parser;
    pending ??= load().then(
      (language) => {
        parser = language.parser;
      },
      // A stale or unavailable chunk still leaves ordinary, editable text.
      () => {
        parser = null;
      },
    );
    return ParseContext.getSkippingParser(pending);
  }
  for (const name of names.split(" ")) grammars.set(name, get);
}

const js = () => import("@codemirror/lang-javascript");
register("javascript js mjs cjs", async () => (await js()).javascriptLanguage);
register("typescript ts", async () => (await js()).typescriptLanguage);
register("jsx", async () => (await js()).jsxLanguage);
register("tsx", async () => (await js()).tsxLanguage);
register("python py", async () => (await import("@codemirror/lang-python")).pythonLanguage);
register("go golang", async () => (await import("@codemirror/lang-go")).goLanguage);
register("rust rs", async () => (await import("@codemirror/lang-rust")).rustLanguage);
register("c cpp c++", async () => (await import("@codemirror/lang-cpp")).cppLanguage);
register("java", async () => (await import("@codemirror/lang-java")).javaLanguage);
register("json", async () => (await import("@codemirror/lang-json")).jsonLanguage);
register("sql", async () => (await import("@codemirror/lang-sql")).StandardSQL.language);
register("css", async () => (await import("@codemirror/lang-css")).cssLanguage);
register("html htm", async () => (await import("@codemirror/lang-html")).htmlLanguage);

// A whole-note format can invalidate prose between every pair of
// fences, even in short notes. Skip token-free spans on these edits too.
const parser = proseParser(0).configure(
  parseCode({
    codeParser: (info) => grammars.get(info.split(/\s/, 1)[0].toLowerCase())?.() ?? null,
  }),
);

const highlight = tagHighlighter(
  [
    { tag: [t.keyword, t.operatorKeyword, t.tagName], class: "dm-keyword" },
    { tag: [t.string, t.regexp, t.attributeValue], class: "dm-string" },
    { tag: [t.number, t.bool, t.null, t.atom], class: "dm-literal" },
    {
      tag: [t.typeName, t.className, t.function(t.variableName), t.function(t.propertyName)],
      class: "dm-symbol",
    },
    { tag: t.comment, class: "dm-comment" },
  ],
  { scope: (type) => type.prop(languageDataProp) !== markdownLanguage.data },
);

const colors = EditorView.baseTheme({
  ".dm-keyword": { color: "color-mix(in srgb, #9666c4 70%, var(--ink))" },
  ".dm-string": { color: "var(--accent)" },
  ".dm-literal": { color: "color-mix(in srgb, #ce702b 68%, var(--ink))" },
  ".dm-symbol": { color: "color-mix(in srgb, #377fd2 66%, var(--ink))" },
  ".dm-comment": { color: "var(--faint)" },
});

function inCode(view: EditorView) {
  const { state } = view;
  if (
    state.readOnly ||
    !state.facet(EditorView.editable) ||
    view.composing ||
    completionStatus(state) === "active"
  )
    return false;
  const tree = syntaxTree(state);
  return state.selection.ranges.every(({ from, to, empty }) => {
    // Resolve in the outer tree even when the grammar is still loading.
    for (let node: SyntaxNode | null = tree.resolve(from, -1); node; node = node.parent) {
      if (node.name !== "FencedCode") continue;
      if (from <= state.doc.lineAt(node.from).to) return false;
      const close = node.lastChild;
      return close?.name === "CodeMark" && close.from > node.from
        ? (empty ? from : to - 1) < state.doc.lineAt(close.from).from
        : to <= node.to;
    }
    return false;
  });
}

const tab = Prec.high(
  keymap.of([
    {
      key: "Tab",
      run(view) {
        if (!inCode(view)) return false;
        if (view.scrollDOM.classList.contains("cm-vimMode")) return true;
        const { state } = view;
        if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
        view.dispatch(state.replaceSelection(state.facet(indentUnit)), {
          userEvent: "input.indent",
          scrollIntoView: true,
        });
        return true;
      },
      shift: (view) =>
        inCode(view) && (view.scrollDOM.classList.contains("cm-vimMode") || indentLess(view)),
    },
  ]),
);

// Use in place of markdownSupport. The normal Enter command now gets the
// mounted language's indentation, falling back to the previous line.
export const editableMarkdown: Extension = [
  new Language(markdownLanguage.data, parser, [], markdownLanguage.name),
  sections,
  fenceEditing.of(true),
  syntaxHighlighting(highlight),
  colors,
  indentOnInput(),
  tab,
];
