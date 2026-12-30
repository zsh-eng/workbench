import { syntaxTree } from "@codemirror/language";
import { Facet, StateField, type EditorState, type Range } from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  Decoration,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { formula, decorate } from "./embeds";
import { noteContent } from "./render";
import { showFigures } from "./figures";
import type { Media } from "./figures";
export const figures = Facet.define<Media>();

class Task extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: Task) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "live-task";
    input.setAttribute("aria-label", this.checked ? "Reopen task" : "Complete task");
    input.onmousedown = (e) => e.preventDefault();
    input.onchange = () => {
      const start = view.posAtDOM(input);
      if (!/^\[[ xX]\]$/.test(view.state.sliceDoc(start, start + 3))) return;
      view.dispatch({
        changes: { from: start + 1, to: start + 2, insert: this.checked ? " " : "x" },
        userEvent: "input.task",
      });
    };
    return input;
  }
}
class Equation extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }
  eq(other: Equation) {
    return this.tex === other.tex;
  }
  toDOM(view: EditorView) {
    const node = document.createElement("span");
    node.className = "live-math";
    node.textContent = this.tex;
    void formula(node, this.tex, false)
      .then(() => {
        if (node.isConnected) view.requestMeasure();
      })
      .catch(() => {});
    return node;
  }
  ignoreEvent() {
    return false;
  }
}
class Block extends WidgetType {
  private release?: () => void;
  constructor(readonly source: string) {
    super();
  }
  eq(other: Block) {
    return this.source === other.source;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "live-block prose";
    el.title = "Click to edit source";
    el.onmousedown = (e) => {
      if (e.target instanceof HTMLElement && e.target.closest("a,details,button")) return;
      e.preventDefault();
      const pos = view.posAtDOM(el);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    };
    el.textContent = this.source;
    void Promise.resolve()
      .then(() => {
        if (!el.isConnected) return;
        el.replaceChildren(noteContent(this.source));
        const release = decorate(el);
        const source = view.state.facet(figures)[0];
        const stop =
          source &&
          showFigures(el, source, () => {
            if (el.isConnected) view.requestMeasure();
          });
        this.release = () => {
          release();
          stop?.();
        };
        view.requestMeasure();
      })
      .catch(() => {
        el.textContent = this.source;
      });
    return el;
  }
  destroy() {
    this.release?.();
  }
}

function touches(state: EditorState, from: number, to: number) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}
function blockDecorations(state: EditorState) {
  const marks: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter(ref) {
      const { name, from, to } = ref;
      if (name !== "Table" && name !== "FencedCode" && name !== "Paragraph") return;
      if (state.doc.lineAt(from).from !== from || state.doc.lineAt(to).to !== to) return false;
      const beginning = state.sliceDoc(from, from + 2);
      if (name === "Paragraph" && beginning !== "$$" && beginning !== "![") return false;
      const source = state.sliceDoc(from, to);
      if (
        name === "FencedCode" &&
        !/^(?:`{3,}|~{3,})[^\n]*\n[\s\S]*\n(?:`{3,}|~{3,})[ \t]*$/.test(source)
      )
        return false;
      if (
        name === "Paragraph" &&
        (beginning === "!["
          ? !/^!\[[^\]\n]*\]\((?:papers-clip:[\d.:,a-f-]+|papers-image:[\w.:-]+)\)$/.test(source)
          : !source.endsWith("$$") || source.slice(2, -2).includes("$$"))
      )
        return false;
      marks.push(Decoration.replace({ block: true, widget: new Block(source) }).range(from, to));
      return false;
    },
  });
  return Decoration.set(marks, true);
}
// Keep the block index across navigation. Crossing an ordinary line
// shouldn't walk a book-length syntax tree or remount any diagrams.
function visibleBlocks(all: DecorationSet, state: EditorState) {
  if (!all.size) return all;
  const { selection } = state;
  if (selection.ranges.length === 1) {
    const { from, to } = selection.main;
    let inside = false;
    all.between(from, to, () => {
      inside = true;
      return false;
    });
    if (!inside) return all;
    return all.update({ filterFrom: from, filterTo: to, filter: (a, b) => a > to || b < from });
  }
  return all.update({ filter: (a, b) => !touches(state, a, b) });
}
type Blocks = { all: DecorationSet; visible: DecorationSet };
const blocks = StateField.define<Blocks>({
  create(state) {
    const all = blockDecorations(state);
    return { all, visible: visibleBlocks(all, state) };
  },
  update(value, tr) {
    const a = tr.startState,
      b = tr.state;
    const all = tr.docChanged || syntaxTree(a) !== syntaxTree(b) ? blockDecorations(b) : value.all;
    if (all === value.all && !tr.selection) return value;
    const visible = visibleBlocks(all, b);
    return visible === value.visible && all === value.all ? value : { all, visible };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.visible),
});

const styles: Record<string, string> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  Strikethrough: "strike",
  Link: "link",
  InlineCode: "code",
};
function literal(node: SyntaxNode | null) {
  while (node) {
    if (["InlineCode", "FencedCode", "Table", "CodeBlock", "Link", "URL"].includes(node.name))
      return true;
    node = node.parent;
  }
  return false;
}
function decorations(view: EditorView) {
  const marks: Range<Decoration>[] = [];
  const { state } = view;
  const title = (pos: number, cls: string) =>
    marks.push(Decoration.line({ class: "live-" + cls }).range(pos));
  const hide = (node: SyntaxNode) => {
    if (node.to > node.from && state.doc.lineAt(node.from).to >= node.to)
      marks.push(Decoration.replace({}).range(node.from, node.to));
  };
  const inner = (node: SyntaxNode, cls: string) => {
    const { from, to } = node;
    if (to <= from) return;
    marks.push(Decoration.mark({ class: "live-" + cls }).range(from, to));
    if (touches(state, from, to)) return;
    for (let child = node.firstChild; child; child = child.nextSibling)
      if (child.name.endsWith("Mark") || child.name === "URL" || child.name === "LinkTitle")
        hide(child);
  };
  const tree = syntaxTree(state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(ref) {
        const { name, from: start, to: end } = ref;
        const line = state.doc.lineAt(start);
        if (name.startsWith("ATXHeading")) title(line.from, "h" + name.at(-1));
        if (name === "HeaderMark" && !touches(state, line.from, line.to))
          marks.push(Decoration.replace({}).range(start, Math.min(end + 1, line.to)));
        if (name === "Blockquote") {
          for (
            let n = state.doc.lineAt(Math.max(from, start)).number;
            n <= state.doc.lineAt(Math.min(to, end)).number;
            n++
          )
            title(state.doc.line(n).from, "quote");
        }
        if (name === "QuoteMark" && !touches(state, line.from, line.to)) hide(ref.node);
        if (name === "HorizontalRule" && !touches(state, start, end)) title(line.from, "divider");
        if (name === "ListMark") {
          const marker = state.sliceDoc(start, end);
          const after = line.text.slice(end - line.from);
          const task = after.match(/^[ \t]+(\[[ xX]\])(?:\s|$)/);
          // Leave the source characters in the text node for Vim, IME,
          // Backspace and copy. Only the dash itself is painted as a dot.
          if (/^[-*+]$/.test(marker) && !task && /^\s/.test(after)) {
            marks.push(Decoration.mark({ class: "live-bullet" }).range(start, end));
            title(line.from, "bullet-line");
          } else if (/^\d+[.)]$/.test(marker)) {
            marks.push(Decoration.mark({ class: "live-number" }).range(start, end));
            title(line.from, "number-line");
          }
          if (
            task &&
            !touches(state, end + after.indexOf("["), end + after.indexOf("]") + 1) &&
            ref.node.parent?.getChild("Task")
          ) {
            marks.push(Decoration.replace({}).range(start, end + after.indexOf("[")));
          }
        }
        if (styles[name]) inner(ref.node, styles[name]);
        if (name === "TaskMarker" && !touches(state, start, end)) {
          const done = state.sliceDoc(start + 1, start + 2) !== " ";
          marks.push(Decoration.replace({ widget: new Task(done) }).range(start, end));
          if (done) title(line.from, "complete");
        }
        if (name === "FencedCode" || name === "CodeBlock" || name === "Table") {
          for (
            let n = state.doc.lineAt(Math.max(from, start)).number;
            n <= state.doc.lineAt(Math.min(to, end)).number;
            n++
          )
            title(state.doc.line(n).from, "mono");
          return false;
        }
      },
    });
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
      const line = state.doc.line(n);
      if (!line.text.includes("$")) continue;
      for (const m of line.text.matchAll(/(?<![\\$])\$(?![\s$])([^$\n]+?)(?<!\s)\$(?![$\d])/g)) {
        const a = line.from + m.index;
        if (touches(state, a, a + m[0].length) || literal(tree.resolveInner(a, 1))) continue;
        marks.push(Decoration.replace({ widget: new Equation(m[1]) }).range(a, a + m[0].length));
      }
    }
  }
  return Decoration.set(marks, true);
}
const inline = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = decorations(update.view);
    }
  },
  { decorations: (v) => v.decorations },
);
export const livePreview = [blocks, inline];
