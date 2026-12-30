import { syntaxTree } from "@codemirror/language";
import { StateEffect, type StateField, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import type { LiveApi } from "../live";
import type { Blocks } from "./blocks";
import {
  canFollow,
  escaped,
  linkAttrs,
  literal,
  localTarget,
  markdownLink,
  wikiTokens,
  type LinkToken,
} from "./links";
import { Badge, Preview, Task } from "./widgets";
import type { SymbolName } from "./render";

const styles: Record<string, string> = {
  StrongEmphasis: "dm-strong",
  Emphasis: "dm-em",
  Strikethrough: "dm-strike",
  InlineCode: "dm-code",
};
const callouts: Record<string, SymbolName> = {
  note: "note",
  tip: "tip",
  hint: "tip",
  success: "check",
  done: "check",
  check: "check",
  warning: "warn",
  caution: "warn",
  important: "warn",
  danger: "warn",
  error: "warn",
  failure: "warn",
  question: "question",
  help: "question",
};

export function* formulas(text: string, offset = 0) {
  for (const match of text.matchAll(
    /(?<!\$)\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![$\d])|\\\((.+?)\\\)/g,
  )) {
    if (escaped(text, match.index)) continue;
    yield {
      from: offset + match.index,
      to: offset + match.index + match[0].length,
      tex: match[1] ?? match[2],
      source: match[0],
    };
  }
}

function inline(view: EditorView, api: LiveApi, blocks: Blocks) {
  const { state } = view,
    doc = state.doc,
    tree = syntaxTree(state);
  const ranges: Range<Decoration>[] = [];
  const editing = view.hasFocus && !state.readOnly;
  const active = (from: number, to: number) =>
    editing && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const mark = (from: number, to: number, cls: string, attributes?: Record<string, string>) => {
    if (to > from) ranges.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  const lineStyle = (from: number, cls: string) => {
    ranges.push(Decoration.line({ class: cls }).range(from));
  };
  const replace = (from: number, to: number, widget?: Preview | Task | Badge) => {
    if (to > from && doc.lineAt(from).to >= to)
      ranges.push(Decoration.replace({ widget }).range(from, to));
  };
  const delimiter = (from: number, to: number, reveal: boolean) => {
    if (reveal) mark(from, to, "dm-syntax");
    else replace(from, to);
  };
  const link = (ref: LinkToken) => {
    const { from, to, labelFrom, labelTo } = ref;
    const reveal = active(from, to - 1);
    if (ref.image && !reveal) {
      replace(
        from,
        to,
        new Preview(
          api,
          { kind: "embed", source: state.sliceDoc(from, to), ref },
          false,
          state.readOnly,
        ),
      );
      return;
    }
    if (labelTo <= labelFrom) return;
    const local = localTarget(ref.target);
    mark(
      labelFrom,
      labelTo,
      local ? "dm-link" : "dm-link dm-external",
      !reveal && canFollow(ref.target, ref.image) ? linkAttrs(ref, state.readOnly) : undefined,
    );
    delimiter(from, labelFrom, reveal);
    delimiter(labelTo, to, reveal);
  };

  const visited = new Set<number>();
  for (const viewport of view.visibleRanges) {
    const { from, to } = viewport;
    const specials = new Map<number, { from: number; to: number }[]>();
    for (let i = doc.lineAt(from).number, last = doc.lineAt(to).number; i <= last; i++) {
      const line = doc.line(i);
      if (visited.has(i) || line.length > 16384) continue;
      visited.add(i);
      let hidden = false;
      blocks.visible.between(line.from, line.to, (a, b) => {
        if (a <= line.from && b >= line.to) {
          hidden = true;
          return false;
        }
      });
      if (hidden) continue;
      const text = line.text;
      const reserved: { from: number; to: number }[] = [];
      if (text.includes("[[")) {
        for (const ref of wikiTokens(text, line.from)) {
          if (literal(tree.resolveInner(ref.from, 1), true)) continue;
          reserved.push(ref);
          link(ref);
        }
      }
      if (text.includes("$") || text.includes("\\(")) {
        for (const formula of formulas(text, line.from)) {
          if (
            literal(tree.resolveInner(formula.from, 1), true) ||
            reserved.some((s) => s.to > formula.from && s.from < formula.to)
          )
            continue;
          reserved.push(formula);
          if (active(formula.from, formula.to - 1))
            mark(formula.from, formula.to, "dm-math-source");
          else
            replace(
              formula.from,
              formula.to,
              new Preview(api, { kind: "math", ...formula }, false, state.readOnly),
            );
        }
      }
      if (reserved.length) specials.set(line.from, reserved);
    }

    tree.iterate({
      from,
      to,
      enter(ref) {
        const { name, from: start, to: end } = ref;
        const line = doc.lineAt(start);
        if (line.length > 16384 && end <= line.to) return false;
        if (name === "Table" || name === "FencedCode" || name === "CodeBlock") {
          for (
            let n = doc.lineAt(Math.max(start, from)).number,
              last = doc.lineAt(Math.min(end, to)).number;
            n <= last;
            n++
          ) {
            const row = doc.line(n);
            lineStyle(
              row.from,
              "dm-raw-block" +
                (row.from === start ? " dm-first" : "") +
                (row.to === end ? " dm-last" : ""),
            );
          }
          return false;
        }
        if (name === "Blockquote") {
          const header = state.sliceDoc(start, Math.min(start + 320, line.to));
          const call = /^>[ \t]*\[!([\w-]+)\][+-]?/.exec(header);
          const kind = call?.[1].toLowerCase() ?? "";
          const symbol = Object.hasOwn(callouts, kind) ? callouts[kind] : "info";
          for (
            let n = doc.lineAt(Math.max(start, from)).number,
              last = doc.lineAt(Math.min(end, to)).number;
            n <= last;
            n++
          ) {
            const row = doc.line(n);
            const cls = call ? "dm-callout dm-tone-" + symbol : "dm-quote";
            lineStyle(
              row.from,
              cls +
                (row.number === line.number ? " dm-first" : "") +
                (row.to === end ? " dm-last" : ""),
            );
          }
          if (call && line.to >= from) {
            const a = start + call[0].indexOf("["),
              b = start + call[0].length;
            if (!active(a, b)) {
              const title = header.slice(call[0].length).trim()
                ? ""
                : kind[0].toUpperCase() + kind.slice(1);
              replace(a, b, new Badge(symbol, title));
            } else mark(a, b, "dm-syntax");
          }
          return;
        }
        if (name === "QuoteMark") {
          const stop = end + (state.sliceDoc(end, end + 1) === " " ? 1 : 0);
          delimiter(start, stop, active(start, end));
          return;
        }
        if (/^(?:ATX|Setext)Heading\d$/.test(name)) {
          lineStyle(line.from, "dm-heading dm-h" + name.at(-1));
          const next = doc.lineAt(end).number + 1;
          if (next <= doc.lines && !doc.line(next).length)
            lineStyle(doc.line(next).from, "dm-after-heading");
        }
        if (name === "HeaderMark") {
          const stop = end + (state.sliceDoc(end, end + 1) === " " ? 1 : 0);
          const reveal = active(start, end);
          if (reveal && line.from === start && state.sliceDoc(start, start + 1) === "#") {
            mark(start, stop, "dm-syntax dm-heading-marker", {
              style: "--marker-width:" + (stop - start) + "ch",
            });
          } else delimiter(start, stop, reveal);
        }
        if (name === "HorizontalRule" && !active(start, end)) lineStyle(line.from, "dm-rule");
        if (name === "ListMark") {
          const task = ref.node.parent?.getChild("Task")?.getChild("TaskMarker");
          if (task) {
            if (!active(task.from, task.to - 1)) replace(start, task.from);
            lineStyle(line.from, "dm-task-line");
          } else if (!active(start, end - 1)) {
            const ordered = end - start > 1;
            mark(start, end, ordered ? "dm-number" : "dm-bullet");
            lineStyle(line.from, ordered ? "dm-number-line" : "dm-bullet-line");
          }
          return;
        }
        if (name === "TaskMarker" && !active(start, end - 1)) {
          const checked = state.sliceDoc(start + 1, start + 2) !== " ";
          replace(start, end, new Task(checked, state.readOnly));
          if (checked) lineStyle(line.from, "dm-complete");
          return;
        }
        if (specials.get(line.from)?.some((r) => r.from <= start && r.to >= end)) return false;
        if (name === "Link" || name === "Image") {
          const reference = markdownLink(state, ref.node);
          if (reference) {
            link(reference);
            if (reference.image) return false;
          }
          return;
        }
        const cls = styles[name];
        if (cls) {
          mark(start, end, cls);
          const reveal = active(start, end - 1);
          for (let child = ref.node.firstChild; child; child = child.nextSibling)
            if (child.name.endsWith("Mark")) delimiter(child.from, child.to, reveal);
          if (name === "InlineCode") return false;
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

export function inlinePreview(api: LiveApi, field: StateField<Blocks>) {
  const refresh = StateEffect.define<null>();
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = inline(view, api, view.state.field(field));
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
          update.state.field(field) !== update.startState.field(field, false) ||
          syntaxTree(update.state) !== syntaxTree(update.startState) ||
          update.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))
        ) {
          this.decorations = inline(update.view, api, update.state.field(field));
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
  return [
    plugin,
    EditorView.domEventObservers({
      compositionend(_, view) {
        // A compositionend can precede the final DOM mutation, especially on mobile.
        // Wait for the editor to reconcile it before replacing any Markdown.
        requestAnimationFrame(() => {
          if (view.plugin(plugin) && !view.composing) view.dispatch({ effects: refresh.of(null) });
        });
      },
    }),
  ];
}
