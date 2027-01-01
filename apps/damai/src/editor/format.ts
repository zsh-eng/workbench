import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { FormatRequest, FormatResult } from "./format-source";

export function codeTarget(state: EditorState) {
  const { doc, selection } = state;
  const at = selection.main.head;
  const tree = syntaxTree(state);
  function containing(side: 1 | -1) {
    for (let node: SyntaxNode | null = tree.resolve(at, side); node; node = node.parent)
      if (node.name === "FencedCode") return node;
  }
  const node = containing(1) ?? containing(-1);
  if (!node) throw Error("Place the cursor inside a fenced code block.");
  const close = node.lastChild;
  if (!close || close.name !== "CodeMark" || close.from === node.from)
    throw Error("Close the code block before formatting.");
  if (node.parent?.name !== "Document")
    throw Error("Format the whole note for code in a list or quote.");
  const info = node.getChild("CodeInfo");
  const language = info ? state.sliceDoc(info.from, info.to).split(/\s+/)[0].toLowerCase() : "";
  const start = doc.lineAt(node.from);
  return {
    from: start.to + 1,
    to: doc.lineAt(close.from).from,
    prefix: state.sliceDoc(start.from, node.from),
    marker: state.sliceDoc(node.from, node.firstChild!.to),
    language,
  };
}

function request(data: FormatRequest): Promise<FormatResult> {
  const worker = new Worker(new URL("./format.worker.ts", import.meta.url), { type: "module" });
  let timer: number;
  return new Promise<FormatResult>((resolve, reject) => {
    timer = window.setTimeout(() => reject(Error("Formatting took too long.")), 5000);
    worker.onmessage = (e) => resolve(e.data);
    worker.onerror = () => reject(Error("Couldn’t start the formatter."));
    worker.postMessage(data);
  }).finally(() => {
    window.clearTimeout(timer);
    worker.terminate();
  });
}

const active = new WeakSet<EditorView>();

export async function formatEditor(view: EditorView, block: boolean) {
  if (active.has(view) || view.state.readOnly || view.composing) return;
  const { state } = view;
  const { from, to, language, prefix, marker } = block
    ? codeTarget(state)
    : { from: 0, to: state.doc.length, language: "markdown", prefix: "", marker: undefined };
  if (to - from > 512_000) throw Error("Format a smaller block of code.");
  active.add(view);
  try {
    const result = await request({
      source: state.sliceDoc(from, to),
      language,
      prefix,
      marker,
      tabWidth: state.tabSize,
    });
    if (!view.dom.isConnected || view.state.readOnly || view.dom.closest("[inert]")) return;
    if (view.state.doc !== state.doc || view.composing)
      throw Error("The note changed. Run format again.");
    if ("error" in result) throw Error(result.error);
    if (result.edits.length)
      view.dispatch({
        changes: result.edits.map((edit) => ({
          ...edit,
          from: edit.from + from,
          to: edit.to + from,
        })),
        annotations: isolateHistory.of("full"),
        userEvent: "input.format",
      });
  } finally {
    active.delete(view);
  }
}
