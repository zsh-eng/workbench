import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import { ChangeSet, type EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parsers } from "./format-languages";
import type { FormatRequest, FormatResult } from "./format-source";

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
  if (node.parent?.name !== "Document")
    throw Error("Format the whole note for code in a list or quote.");
  const start = doc.lineAt(node.from);
  return {
    from: start.to + 1,
    to: doc.lineAt(close.from).from,
    prefix: state.sliceDoc(start.from, node.from),
    marker: state.sliceDoc(node.from, node.firstChild!.to),
    language: fenceLanguage(state, node),
  };
}

// Lease the worker exclusively so two panes can never consume each other's
// replies. Only one instance is retained, and only briefly between commands.
let idle: Worker | undefined;
function discardIdle() {
  prepared = undefined;
  idle?.terminate();
  idle = undefined;
  cancelExpiry();
}

let expiry: number | undefined;
function cancelExpiry() {
  window.clearTimeout(expiry);
  document.removeEventListener("visibilitychange", discardIdle);
}
let warmup: number | undefined;

function createWorker() {
  return new Worker(new URL("./format.worker.ts", import.meta.url), { type: "module" });
}

function release(worker: Worker) {
  if (document.hidden) prepared = undefined;
  if (idle || document.hidden) {
    worker.terminate();
    return;
  }
  idle = worker;
  worker.onmessage = null;
  worker.onerror = discardIdle;
  document.addEventListener("visibilitychange", discardIdle);
  expiry = window.setTimeout(discardIdle, 30_000);
}

type Target = ReturnType<typeof codeTarget>;
type Prepared = {
  doc: WeakRef<EditorState["doc"]>;
  target: Target;
  tabWidth: number;
  changes: Promise<ChangeSet | { error: string }>;
};

// A single snapshot across panes. Text is immutable, so document identity
// plus the fence bounds and tab width also fix the language and indentation.
let prepared: Prepared | undefined;
let preparing = false;

function plan(state: EditorState, target: Target, ahead = false) {
  const { from, to, language, marker, prefix } = target;
  const { doc, tabSize: tabWidth } = state;
  if (
    prepared?.doc.deref() === doc &&
    prepared.target.from === from &&
    prepared.target.to === to &&
    prepared.tabWidth === tabWidth &&
    prepared.target.language === language
  )
    return prepared.changes;

  // Normalize all edits once, before dispatch. Keep the individual ranges
  // so CodeMirror can map selections and Loro can retain character IDs.
  const length = doc.length;
  const changes = request({
    source: state.sliceDoc(from, to),
    language,
    marker,
    prefix,
    tabWidth,
  }).then((result) => {
    if ("error" in result) return result;
    return ChangeSet.of(
      result.edits.map((edit) => ({
        from: edit.from + from,
        to: edit.to + from,
        insert: edit.insert,
      })),
      length,
    );
  });
  if (ahead) {
    preparing = true;
    prepared = { doc: new WeakRef(doc), target, tabWidth, changes };
    void changes.then(
      (result) => {
        preparing = false;
        if ("error" in result) prepared = undefined;
      },
      () => {
        preparing = false;
        prepared = undefined;
      },
    );
  }
  return changes;
}

// Keep WASM off the startup and typing paths. Check the syntax tree once the
// cursor settles in an editable, supported fence, never on mobile or in prose.
export const prepareFormat = EditorView.updateListener.of(
  ({ view, focusChanged, selectionSet, docChanged, transactions }) => {
    if ((!focusChanged && !selectionSet && !docChanged) || !view.hasFocus) return;
    if (docChanged) prepared = undefined;
    window.clearTimeout(warmup);
    if (transactions.some((tr) => tr.isUserEvent("input.format"))) return;
    warmup = window.setTimeout(() => {
      if (
        preparing ||
        active.has(view) ||
        document.hidden ||
        !view.hasFocus ||
        view.state.readOnly ||
        view.composing
      )
        return;
      const node = fenceAtCursor(view.state);
      if (node?.parent?.name !== "Document" || !parsers.has(fenceLanguage(view.state, node)))
        return;
      try {
        if (node.to - node.from <= 2048) {
          void plan(view.state, codeTarget(view.state), true);
        } else if (!idle) release(createWorker());
      } catch {
        // Explicit commands surface worker startup failures.
      }
    }, 150);
  },
);

function request(data: FormatRequest): Promise<FormatResult> {
  window.clearTimeout(warmup);
  // The snapshot and idle worker share an expiry. Drop both on a cache miss.
  prepared = undefined;
  const worker = idle ?? createWorker();
  idle = undefined;
  cancelExpiry();
  let reusable = false;
  let timer: number;
  return new Promise<FormatResult>((resolve, reject) => {
    timer = window.setTimeout(() => reject(Error("Formatting took too long.")), 5000);
    worker.onmessage = (e: MessageEvent<FormatResult>) => {
      // Syntax errors are common while typing. A normal reply leaves the
      // engine usable. Timeouts and worker failures still discard it.
      reusable = ("edits" in e.data || !!e.data.invalidSyntax) && data.source.length < 128_000;
      resolve(e.data);
    };
    worker.onerror = () => reject(Error("Couldn’t start the formatter."));
    worker.postMessage(data);
  }).finally(() => {
    window.clearTimeout(timer);
    if (reusable) release(worker);
    else worker.terminate();
  });
}

const active = new WeakSet<EditorView>();

export async function formatEditor(view: EditorView, block: boolean) {
  if (active.has(view) || view.state.readOnly || view.composing) return;
  const { state } = view;
  const target = block
    ? codeTarget(state)
    : { from: 0, to: state.doc.length, language: "markdown", prefix: "", marker: "" };
  if (target.to - target.from > 512_000) throw Error("Format a smaller block of code.");
  active.add(view);
  try {
    const changes = await plan(state, target);
    if (!view.dom.isConnected || view.state.readOnly || view.dom.closest("[inert]")) return;
    if (view.state.doc !== state.doc || view.state.tabSize !== state.tabSize || view.composing)
      throw Error("The note changed. Run format again.");
    if ("error" in changes) throw Error(changes.error);
    if (!changes.empty)
      view.dispatch({
        changes,
        annotations: isolateHistory.of("full"),
        userEvent: "input.format",
      });
  } finally {
    active.delete(view);
  }
}
