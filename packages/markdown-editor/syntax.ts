import { countColumn, StateEffect, type Line, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

type Span = { from: number; to: number };

class Checkbox extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly readOnly: boolean,
    readonly className: string,
  ) {
    super();
  }
  eq(other: Checkbox) {
    return (
      this.checked === other.checked &&
      this.readOnly === other.readOnly &&
      this.className === other.className
    );
  }
  toDOM(view: EditorView) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.disabled = this.readOnly;
    input.className = this.className;
    input.setAttribute("aria-label", this.checked ? "Reopen task" : "Complete task");
    input.onmousedown = (e) => e.preventDefault();
    input.onchange = () => {
      if (view.composing || view.state.readOnly) {
        input.checked = this.checked;
        return;
      }
      const from = view.posAtDOM(input);
      if (!/^\[[ xX]\]$/.test(view.state.sliceDoc(from, from + 3))) return;
      view.dispatch({
        changes: { from: from + 1, to: from + 2, insert: this.checked ? " " : "x" },
        userEvent: "input.task",
      });
    };
    return input;
  }
}

const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)");

// Both editors use Lezer's Markdown offsets. Work on just the tokens their
// viewport walks visit. Decorations never change the document or selection.
export function liveSyntax(view: EditorView, marks: Range<Decoration>[], scope: string) {
  const { state } = view;
  const editing = view.hasFocus && !state.readOnly;
  // On touch screens there isn't room for six hashes in the page margin.
  // Keep the text flush with the column unless the prefix itself is being edited.
  const touch = coarse && coarse.matches;
  // A caret just past a closing delimiter is already in the next run.
  // Likewise, a selection ending at a token's start doesn't select it.
  const active = (from: number, to: number) =>
    editing &&
    state.selection.ranges.some((r) => r.from < to && (r.empty ? r.to >= from : r.to > from));
  const mark = (from: number, to: number, cls: string, attributes?: Record<string, string>) => {
    if (to > from) marks.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  const replace = (from: number, to: number, widget?: WidgetType) => {
    if (to > from && state.doc.lineAt(from).to >= to)
      marks.push(Decoration.replace({ widget }).range(from, to));
  };
  const delimiter = (from: number, to: number, reveal: boolean) => {
    if (reveal) mark(from, to, scope + "-syntax");
    else replace(from, to);
  };

  function heading(line: Line, from: number, type: string) {
    const level = type.at(-1)!;
    const atx = type.startsWith("ATX");
    const end = from + Number(level);
    // Let a writer finish typing the prefix before changing the paragraph
    // size. Otherwise each # in a six-level heading resizes the line.
    if (atx && end === line.to) return false;
    const stop = end + (state.sliceDoc(end, end + 1) === " " ? 1 : 0);
    const reveal = touch && atx ? active(from, stop) : active(line.from, line.to + 1);
    const prefix = from - line.from <= 64 ? state.sliceDoc(line.from, from) : null;
    const listHeading = prefix && /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+$/.test(prefix);
    const hang = atx && (!touch || reveal) && (listHeading || prefix?.trim() === "");
    const hideInList = !!listHeading && !reveal;
    marks.push(
      Decoration.line({
        class:
          scope +
          "-heading " +
          scope +
          "-h" +
          level +
          (hang ? " cm-md-hang" : "") +
          (hideInList ? " cm-md-compact" : ""),
        attributes: { role: "heading", "aria-level": level, style: "--md-level:" + level },
      }).range(line.from),
    );
    if (!atx) return true;

    // Hang the whole line's first run, so a search or selection splitting
    // the marker into multiple spans cannot apply the outdent twice.
    if (!reveal && (hideInList || !hang)) replace(from, stop);
    else
      mark(
        from,
        stop,
        "cm-md-marker" + (reveal ? "" : " cm-md-resting"),
        reveal ? undefined : { "aria-hidden": "true" },
      );
    // CM paints the middle of a multi-line selection to the text column's
    // edge. Include any selected characters that hang outside that column.
    if (reveal) {
      for (const r of state.selection.ranges)
        if (!r.empty && r.from < line.from && r.to > from)
          mark(from, Math.min(stop, r.to), "cm-md-selected");
    }
    return true;
  }

  function list(line: Line, from: number, to: number, task?: Span | null) {
    const ordered = to - from > 1;
    const sameLine = task && task.to <= line.to;
    const indent = from - line.from <= 64 ? state.sliceDoc(line.from, from) : null;
    if (indent !== null && !indent.trim()) {
      const digits = ordered ? to - from - 2 : 0;
      const spaces = countColumn(indent, state.tabSize);
      marks.push(
        Decoration.line({
          class: "cm-md-list",
          attributes: {
            style:
              "--md-indent:" +
              spaces +
              ";--md-extra-digits:" +
              digits +
              (ordered && sameLine ? ";--md-check:1.32em" : ""),
          },
        }).range(line.from),
      );
      mark(line.from, from, "cm-md-indent");
    }
    if (ordered) mark(from, to, "cm-md-number " + scope + "-number");
    if (task && sameLine) {
      // A Vim block on the initial dash or space needs actual text too.
      const start = ordered ? task.from : from;
      if (active(start, task.to)) {
        mark(start, task.to, scope + "-syntax" + (ordered ? "" : " cm-md-task-source"));
      } else {
        const done = state.sliceDoc(task.from + 1, task.from + 2) !== " ";
        replace(start, task.from);
        replace(
          task.from,
          task.to,
          new Checkbox(done, state.readOnly, "cm-md-task " + scope + "-task"),
        );
        if (done) mark(task.to + 1, line.to, scope + "-complete");
      }
    } else if (!ordered && to < line.to) {
      mark(from, to, "cm-md-bullet " + (active(from, to) ? "cm-md-literal" : scope + "-bullet"));
    }
  }
  function quote(line: Line, from: number, to: number) {
    const stop = to + (state.sliceDoc(to, to + 1) === " " ? 1 : 0);
    const reveal = active(from, stop);
    if (from !== line.from || stop === to) return delimiter(from, stop, reveal);
    mark(
      from,
      stop,
      "cm-md-quote" + (reveal ? "" : " cm-md-resting"),
      reveal ? undefined : { "aria-hidden": "true" },
    );
  }
  return { active, mark, replace, delimiter, heading, list, quote };
}

// The pane (or Papers' writing desk) is the inline-size container. The
// difference from the text column is the space shared by its two margins.
// In a narrow split, reserve any excess prefix width on the line itself.
const syntaxTheme = EditorView.baseTheme({
  ".cm-md-marker,.cm-md-quote": {
    color: "var(--faint, var(--muted))",
    letterSpacing: "normal",
    whiteSpace: "pre",
  },
  ".cm-md-quote": { marginInlineStart: "-.91em" },
  ".cm-line.cm-md-hang": {
    "--md-width": "calc(.99ch * var(--md-level) + .267em)",
    "--md-room": "calc((100cqi - 100%) / 2 - 6px)",
    marginInlineStart: "clamp(0px, calc(var(--md-width) - var(--md-room)), var(--md-width))",
  },
  ".cm-line.cm-md-hang:not(.cm-md-compact)::before": {
    content: '""',
    marginInlineStart: "calc(-1 * var(--md-width))",
  },
  ".cm-gutters ~ .cm-content .cm-md-hang": { "--md-room": "8px" },
  ".cm-md-resting": { opacity: "0" },
  "@media (hover: hover) and (pointer: fine)": {
    ".cm-content[contenteditable=true] .cm-md-resting:hover": { opacity: ".72" },
  },
  ".cm-md-selected": { backgroundColor: "var(--editor-selection)" },
  ".cm-content .cm-line.cm-md-list": {
    "--md-counter": "calc(1.06em + var(--md-extra-digits) * .64em)",
    "--md-inset":
      "calc(var(--md-indent) * .66em + var(--md-counter) + .26em + var(--md-check, 0px))",
    paddingInlineStart: "var(--md-inset)",
    textIndent: "calc(-1 * var(--md-inset))",
  },
  ".cm-md-indent": { wordSpacing: ".4em", letterSpacing: "normal" },
  ".cm-md-bullet,.cm-md-number": {
    display: "inline-block",
    width: "var(--md-counter,1.06em)",
    textIndent: "0",
    textAlign: "center",
  },
  ".cm-md-number,.cm-md-literal": { color: "var(--muted)" },
  ".cm-md-number": { whiteSpace: "pre", textAlign: "end", fontVariantNumeric: "tabular-nums" },
  ".cm-md-task-source": {
    display: "inline-block",
    textAlign: "end",
    textIndent: "0",
    whiteSpace: "pre",
    minWidth: "2.1em",
    marginInlineStart: "-1.04em",
  },
  "input.cm-md-task": {
    appearance: "none",
    display: "inline-block",
    position: "relative",
    boxSizing: "border-box",
    border: "1.25px solid color-mix(in srgb, var(--muted) 72%, transparent)",
    backgroundColor: "var(--canvas, var(--bg))",
    margin: "0 .11em 0 0",
    width: ".95em",
    height: ".95em",
    fontSize: "inherit",
    verticalAlign: "-.11em",
    cursor: "pointer",
    accentColor: "var(--accent)",
    borderRadius: ".25em",
  },
  "input.cm-md-task:hover:not(:disabled)": { borderColor: "var(--accent)" },
  "input.cm-md-task:checked": { borderColor: "var(--accent)", backgroundColor: "var(--accent)" },
  "input.cm-md-task:checked::before": {
    content: '""',
    height: ".3em",
    width: ".54em",
    position: "absolute",
    top: "42%",
    left: "50%",
    borderLeft: "1.8px solid var(--canvas, var(--bg))",
    borderBottom: "1.8px solid var(--canvas, var(--bg))",
    transform: "translate(-50%, -50%) rotate(-45deg)",
    boxSizing: "content-box",
  },
  "input.cm-md-task:disabled": { cursor: "default" },
  "@media (forced-colors: active)": {
    "input.cm-md-task": { appearance: "auto" },
    "input.cm-md-task:checked::before": { display: "none" },
  },
});

// Keep the DOM being edited by the IME intact. Some browsers fire
// compositionend before applying the final mutation, so wait for CM to
// reconcile the text before replacing delimiters again.
export function inlinePresentation(
  decorate: (view: EditorView) => DecorationSet,
  changed: (update: ViewUpdate) => boolean,
) {
  const refresh = StateEffect.define<null>();
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = decorate(view);
      }
      update(update: ViewUpdate) {
        if (update.view.composing) {
          this.decorations = this.decorations.map(update.changes);
          return;
        }
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.focusChanged ||
          update.state.readOnly !== update.startState.readOnly ||
          changed(update) ||
          update.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))
        )
          this.decorations = decorate(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
  return [
    syntaxTheme,
    plugin,
    EditorView.domEventObservers({
      compositionend(_, view) {
        requestAnimationFrame(() => {
          if (view.plugin(plugin) && !view.composing) view.dispatch({ effects: refresh.of(null) });
        });
      },
    }),
  ];
}
