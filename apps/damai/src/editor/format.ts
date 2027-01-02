import { header } from "./header";
import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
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

// Keep one warm engine per desktop window. Overlapping commands from
// different panes lease separate workers so neither can steal a reply.
let idle: Worker | undefined;
let started = false;

function createWorker() {
  if (!started) {
    // Keep the worker across resizes and back/forward cache visits. The
    // mobile breakpoint can detach the warm-up effect before pagehide.
    window.addEventListener("pagehide", (event) => {
      if (event.persisted) return;
      idle?.terminate();
      idle = undefined;
    });
    started = true;
  }
  return new Worker(new URL("./format.worker.ts", import.meta.url), { type: "module" });
}

function release(worker: Worker) {
  if (idle) {
    worker.terminate();
    return;
  }
  idle = worker;
  worker.onmessage = null;
  worker.onerror = () => {
    if (idle === worker) idle = undefined;
    worker.terminate();
  };
}

export function warmFormatter() {
  if (started) return;
  const start = () => {
    detach();
    if (started) return;
    try {
      release(createWorker());
    } catch {
      // An explicit command can retry and report a startup failure.
    }
  };
  let cancel: () => void;
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(start, { timeout: 2000 });
    cancel = () => window.cancelIdleCallback(id);
  } else {
    const timer = window.setTimeout(start, 300);
    cancel = () => window.clearTimeout(timer);
  }
  // WebKit can invoke a pending timer between beforeunload and pagehide,
  // after its module loader has already begun shutting down.
  function detach() {
    window.removeEventListener("beforeunload", stop);
    window.removeEventListener("pagehide", stop);
  }
  function stop() {
    detach();
    cancel();
  }
  window.addEventListener("beforeunload", stop);
  window.addEventListener("pagehide", stop);
  return stop;
}

function request(data: FormatRequest): Promise<FormatResult> {
  const worker = idle ?? createWorker();
  idle = undefined;
  let reusable = false;
  let timer: number;
  return new Promise<FormatResult>((resolve, reject) => {
    timer = window.setTimeout(() => reject(Error("Formatting took too long.")), 5000);
    worker.onmessage = (e: MessageEvent<FormatResult>) => {
      reusable = !e.data.recycle && data.source.length < 128_000;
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
