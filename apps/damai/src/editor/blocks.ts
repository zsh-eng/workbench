import {
  pickedCompletion,
  type Completion,
  CompletionContext,
  completionStatus,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type Line } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getCM } from "@workbench/markdown-editor";
import { header } from "./header";

// Only touch prose. Resolve the outer Markdown node, even inside a nested
// language, and decline to guess if the parser is still catching up.
function prose(state: EditorState, line: Line, tree = ensureSyntaxTree(state, line.to, 5)) {
  const yaml = state.field(header, false);
  if (yaml && line.from <= yaml.length) return false;
  if (!tree) return false;
  for (let node = tree.resolve(line.from, 1); node.parent; node = node.parent) {
    if (["FencedCode", "CodeBlock", "HTMLBlock", "Table", "HorizontalRule"].includes(node.name))
      return false;
  }
  return true;
}

export function toggleTask(view: EditorView) {
  const { state } = view;
  if (state.readOnly || !state.facet(EditorView.editable) || view.composing) return;
  // Parse once for the whole selection. Don't partially rewrite an
  // unparsed range or spend a separate parse budget on every line.
  const end = state.selection.ranges.at(-1)!.to;
  const tree = ensureSyntaxTree(state, state.doc.lineAt(end).to, 5);
  if (!tree) return;
  const changes = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number;
    for (let i = state.doc.lineAt(range.from).number; i <= last; i++) {
      if (seen.has(i)) continue;
      seen.add(i);
      const line = state.doc.line(i);
      if ((!range.empty && !line.text.trim()) || !prose(state, line, tree)) continue;
      const prefix = /^(\s*(?:>\s*)*)((?:[-+*]|\d+[.)])\s+)?/.exec(line.text)!;
      const at = line.from + prefix[0].length;
      const task = /^\[([ xX])\](?=\s|$)/.exec(line.text.slice(prefix[0].length));
      if (task && prefix[2]) {
        changes.push({ from: at + 1, to: at + 2, insert: task[1] === " " ? "x" : " " });
      } else {
        changes.push({ from: at, insert: (prefix[2] ? "" : "- ") + "[ ] " });
      }
    }
  }
  if (!changes.length) return;
  const edits = state.changes(changes);
  view.dispatch({
    changes: edits,
    selection: state.selection.map(edits, 1),
    annotations: isolateHistory.of("full"),
    userEvent: "input.format",
    scrollIntoView: true,
  });
}

function block(label: string, detail: string, template: string, terms: string) {
  const caret = template.indexOf("|");
  const insert = template.replace("|", "");
  const option: Completion = {
    label,
    detail,
    apply(view, completion, from, to) {
      if (
        view.state.readOnly ||
        view.composing ||
        view.state.doc.sliceString(from - 1, from) !== "/"
      )
        return;
      const start = from - 1;
      view.dispatch({
        changes: { from: start, to, insert },
        selection: EditorSelection.cursor(start + caret),
        annotations: [pickedCompletion.of(completion), isolateHistory.of("full")],
        userEvent: "input.complete",
        scrollIntoView: true,
      });
    },
  };
  return { option, words: (label + " " + terms).toLowerCase().split(" ") };
}

const blocks = [
  block("To-do", "- [ ]", "- [ ] |", "todo task checkbox"),
  block("Heading 1", "#", "# |", "h1"),
  block("Heading 2", "##", "## |", "h2"),
  block("Heading 3", "###", "### |", "h3"),
  block("Bulleted list", "-", "- |", "bullet ul"),
  block("Numbered list", "1.", "1. |", "ol"),
  block("Quote", ">", "> |", "blockquote"),
  block("Code block", "```", "```|\n\n```", "fence"),
  block("Callout", "> [!note]", "> [!note] |\n> ", "note"),
  block("Equation", "$$", "$$\n|\n$$", "math latex"),
  block("Diagram", "Mermaid", "```mermaid\nflowchart LR\n    |\n```", "mermaid"),
];

export function blockCompletion(context: CompletionContext): CompletionResult | null {
  const { state, pos, view } = context;
  if (
    state.readOnly ||
    view?.composing ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty
  )
    return null;
  const match = context.matchBefore(/\/[a-z0-9-]*$/i);
  if (!match) return null;
  const line = state.doc.lineAt(pos);
  if (pos !== line.to || line.from !== match.from || !prose(state, line)) return null;
  const vim = view && getCM(view)?.state.vim;
  if (vim && !vim.insertMode) return null;
  const query = match.text.slice(1).toLowerCase();
  const options = blocks
    .filter(({ words }) => words.some((w) => w.startsWith(query)))
    .map((b) => b.option);
  return options.length
    ? {
        from: match.from + 1,
        filter: false,
        options,
        update: (_previous, _from, _to, next) => blockCompletion(next),
      }
    : null;
}

// The wiki menu waits briefly for a lookup. A complete local command can
// be accepted in the same event turn, before any menu is painted.
export function quickBlock(view: EditorView) {
  const { state } = view;
  if (completionStatus(state) !== "pending") return false;
  const pos = state.selection.main.head;
  const result = blockCompletion(new CompletionContext(state, pos, false, view));
  if (!result || result.options.length !== 1) return false;
  const option = result.options[0];
  if (typeof option.apply !== "function") return false;
  option.apply(view, option, result.from, pos);
  return true;
}
