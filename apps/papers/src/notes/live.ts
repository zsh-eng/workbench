import { syntaxTree } from "@codemirror/language";
import { Facet, StateField, type EditorState, type Range } from "@codemirror/state";
import { EditorView, Decoration, WidgetType, type DecorationSet } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { tableEditOffset } from "@workbench/markdown-editor/tables";
import { liveSyntax, inlinePresentation } from "@workbench/markdown-editor/syntax";
import { formula, decorate } from "./embeds";
import { noteContent } from "./render";
import { showFigures } from "./figures";
import type { Media } from "./figures";
export const figures = Facet.define<Media>();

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
      if (view.composing || view.state.readOnly || !(e.target instanceof Element)) return;
      if (e.target.closest("a,details,button")) return;
      e.preventDefault();
      const pos = view.posAtDOM(el) + tableEditOffset(this.source, e.target);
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
  const { active, mark, replace, delimiter, heading, list, quote } = liveSyntax(
    view,
    marks,
    "live",
  );
  const inner = (node: SyntaxNode, cls: string) => {
    const { from, to } = node;
    const reveal = active(from, to);
    mark(from, to, "live-" + cls);
    for (let child = node.firstChild; child; child = child.nextSibling)
      if (child.name.endsWith("Mark")) delimiter(child.from, child.to, reveal);
  };
  const link = (node: SyntaxNode) => {
    // Bare brackets are ordinary prose. Only style a parsed destination,
    // and keep any title or whitespace out of the visible label.
    const url = node.getChild("URL");
    if (!url || state.doc.lineAt(node.from).to < node.to) return;
    const [open, close] = node.getChildren("LinkMark");
    if (!open || !close || open.to >= close.from) return;
    const reveal = active(node.from, node.to);
    mark(
      open.to,
      close.from,
      "live-link",
      reveal ? undefined : { title: state.sliceDoc(url.from, url.to) },
    );
    delimiter(node.from, open.to, reveal);
    delimiter(close.from, node.to, reveal);
  };
  const tree = syntaxTree(state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(ref) {
        const { name, from: start, to: end } = ref;
        const line = state.doc.lineAt(start);
        if (/^(?:ATX|Setext)Heading\d$/.test(name)) {
          if (!heading(line, start, name)) return false;
          const next = state.doc.lineAt(end).number + 1;
          if (next <= state.doc.lines && !state.doc.line(next).length)
            title(state.doc.line(next).from, "after-heading");
        }
        if (name === "HeaderMark" && start !== ref.node.parent?.from)
          delimiter(start, end, active(line.from, line.to + 1));
        if (name === "Blockquote") {
          for (
            let n = state.doc.lineAt(Math.max(from, start)).number;
            n <= state.doc.lineAt(Math.min(to, end)).number;
            n++
          )
            title(state.doc.line(n).from, "quote");
        }
        if (name === "QuoteMark") quote(line, start, end);
        if (name === "HorizontalRule" && !active(start, end + 1)) title(line.from, "divider");
        if (name === "ListMark")
          list(line, start, end, ref.node.parent?.getChild("Task")?.getChild("TaskMarker"));
        if (name === "Link") link(ref.node);
        if (styles[name]) inner(ref.node, styles[name]);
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
        if (active(a, a + m[0].length) || literal(tree.resolveInner(a, 1))) continue;
        replace(a, a + m[0].length, new Equation(m[1]));
      }
    }
  }
  return Decoration.set(marks, true);
}
export const livePreview = [
  blocks,
  inlinePresentation(
    decorations,
    (update) => syntaxTree(update.startState) !== syntaxTree(update.state),
  ),
];
