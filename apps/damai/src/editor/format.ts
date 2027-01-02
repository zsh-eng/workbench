import { pluginEnabled } from "../pluginPreferences";
import { header } from "./header";
import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { plugin, unavailable } from "../plugins";

function fenceAtCursor(state: EditorState) {
  const at = state.selection.main.head;
  const tree = syntaxTree(state);
  function containing(side: 1 | -1) {
    for (let node: SyntaxNode | null = tree.resolve(at, side); node; node = node.parent)
      if (node.name === "FencedCode") return node;
  }
  return containing(1) ?? containing(-1);
}

function fenceLanguage(state: EditorState, node: SyntaxNode) {
  const info = node.getChild("CodeInfo");
  return info ? state.sliceDoc(info.from, info.to).split(/\s+/, 1)[0].toLowerCase() : "";
}

export function codeTarget(state: EditorState) {
  const { doc } = state;
  const node = fenceAtCursor(state);
  if (!node) throw Error("Place the cursor inside a fenced code block.");
  const close = node.lastChild;
  if (!close || close.name !== "CodeMark" || close.from === node.from)
    throw Error("Close the code block before formatting.");
  if (node.parent?.name !== "Document") throw Error("Code in a list or quote is kept unchanged.");
  const start = doc.lineAt(node.from);
  return {
    from: start.to + 1,
    to: doc.lineAt(close.from).from,
    prefix: state.sliceDoc(start.from, node.from),
    marker: state.sliceDoc(node.from, node.firstChild!.to),
    language: fenceLanguage(state, node),
  };
}

const loadFormatter = plugin(
  "formatter",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("./formatter"),
);

const active = new WeakSet<EditorView>();

export async function formatEditor(view: EditorView, block: boolean) {
  if (!pluginEnabled("formatter")) throw Error("Turn on Formatter in Settings → Plugins.");
  if (active.has(view) || view.state.readOnly || view.composing) return;
  const { state } = view;
  const yaml = state.field(header, false);
  const start = yaml ? Math.min(yaml.length + 1, state.doc.length) : 0;
  const { from, to, language, marker, prefix } = block
    ? codeTarget(state)
    : { from: start, to: state.doc.length, language: "markdown", prefix: "", marker: "" };
  if (start && from < start) throw Error("Edit frontmatter in YAML.");
  if (start && from === to) return;
  if (to - from > 512_000) throw Error("Format a smaller block of code.");
  active.add(view);
  try {
    const { request } = await loadFormatter();
    const result = await request({
      source: state.sliceDoc(from, to),
      language,
      marker,
      prefix,
      tabWidth: state.tabSize,
    });
    if (!view.dom.isConnected || view.state.readOnly || view.dom.closest("[inert]")) return;
    if (view.state.doc !== state.doc || view.state.tabSize !== state.tabSize || view.composing)
      throw Error("The note changed. Run format again.");
    if ("error" in result) throw Error(result.error);
    if (!result.edits.length) return;
    // Whole-note deltas start after any literal YAML header. Preserve the
    // individual ranges through undo, other panes and Loro.
    view.dispatch({
      changes:
        from === 0
          ? result.edits
          : result.edits.map((edit) => ({
              from: edit.from + from,
              to: edit.to + from,
              insert: edit.insert,
            })),
      annotations: isolateHistory.of("full"),
      userEvent: "input.format",
    });
  } finally {
    active.delete(view);
  }
}
