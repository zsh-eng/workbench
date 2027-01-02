import { completionStatus } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { Prec, StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { vimSearchPreview } from "@workbench/markdown-editor";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { fenceEditing } from "../markdown";
import type { LiveApi } from "../live";
import { literal, markdownLink, wikiTokens } from "./links";
import { Preview, type RichBlock } from "./widgets";

type Span = { from: number; to: number };
export type Blocks = Span & {
  focused: boolean;
  hit?: Span;
  all: DecorationSet;
  visible: DecorationSet;
};

function around(state: EditorState, start: number, end: number): Span {
  const from = Math.max(0, start - 4096);
  const to = Math.min(state.doc.length, end + 4096);
  return { from, to };
}

function editCode(state: EditorState) {
  return state.facet(fenceEditing) && !state.readOnly && state.facet(EditorView.editable);
}

function scan(state: EditorState, api: LiveApi, range: Span) {
  const tree = syntaxTree(state),
    doc = state.doc;
  const proseStart = api.proseStart?.(state) ?? 0;
  const marks: Range<Decoration>[] = [];
  const add = (from: number, to: number, block: RichBlock) => {
    const widget = new Preview(api, block, true, state.readOnly);
    marks.push(Decoration.replace({ block: true, widget }).range(from, to));
  };
  tree.iterate({
    ...range,
    enter(ref) {
      const { from, to, name } = ref;
      if (from < proseStart && name !== "Document") return false;
      if (name !== "Table" && name !== "FencedCode" && name !== "Image") return;
      // Block replacements must cover whole lines. Keep malformed, nested
      // or enormous fences directly editable rather than folding arbitrary text.
      if (to - from > 65536 || doc.lineAt(from).from !== from || doc.lineAt(to).to !== to)
        return false;
      if (name === "Image") {
        const source = state.sliceDoc(from, to);
        const reference = markdownLink(state, ref.node) ?? wikiTokens(source).next().value;
        if (reference?.image) add(from, to, { kind: "embed", source, ref: reference });
      } else if (name === "Table")
        add(from, to, { kind: "table", source: state.sliceDoc(from, to) });
      else {
        const closing = ref.node.lastChild;
        if (!closing || closing.name !== "CodeMark" || closing.from === from) return false;
        const language = ref.node.getChild("CodeInfo");
        const lang = language
          ? state.sliceDoc(language.from, language.to).split(/\s+/)[0].toLowerCase()
          : "";
        const diagram = /^(?:mermaid|pele)$/.test(lang);
        if (!diagram && editCode(state)) return false;
        const code = state.sliceDoc(doc.lineAt(from).to + 1, closing.from).replace(/\n$/, "");
        add(from, to, {
          kind: diagram && code.length <= 20000 ? "diagram" : "code",
          source: state.sliceDoc(from, to),
          lang,
          code,
        });
      }
      return false;
    },
  });
  const first = doc.lineAt(range.from).number,
    last = doc.lineAt(range.to).number;
  for (let i = first; i <= last; i++) {
    const line = doc.line(i);
    if (line.from < proseStart || line.length > 8192) continue;
    // Fold only complete, top-level disclosures. The parser below never
    // inserts user-supplied HTML into the document.
    if (
      /^<details(?:\s+open)?\s*>/i.test(line.text) &&
      !/^(?:CodeBlock|FencedCode|CodeText)$/.test(tree.resolve(line.from, 1).name)
    ) {
      let end = line;
      while (
        !/<\/details\s*>/i.test(end.text) &&
        end.number < doc.lines &&
        end.number - i < 160 &&
        end.to - line.from < 32768
      )
        end = doc.line(end.number + 1);
      const source = state.sliceDoc(line.from, end.to);
      const match =
        /^<details(\s+open)?\s*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details\s*>\s*$/i.exec(
          source,
        );
      if (
        match &&
        source.length <= 32768 &&
        !/<\/?(?:details|summary)\b/i.test(match[2] + match[3])
      ) {
        for (let j = marks.length - 1; j >= 0; j--)
          if (marks[j].from >= line.from && marks[j].to <= end.to) marks.splice(j, 1);
        if (!marks.some((m) => m.from < end.to && m.to > line.from)) {
          add(line.from, end.to, {
            kind: "details",
            source,
            open: !!match[1],
            summary: match[2].trim(),
            body: match[3].trim(),
          });
          i = end.number;
          continue;
        }
      }
    }
    const open = /^(\$\$|\\\[)/.exec(line.text);
    if (!open || literal(tree.resolveInner(line.from, 1))) continue;
    const end = open[1] === "$$" ? "$$" : "\\]";
    let finish = line;
    if (!line.text.slice(2).trimEnd().endsWith(end)) {
      let j = i + 1;
      for (; j <= Math.min(doc.lines, i + 160); j++) {
        finish = doc.line(j);
        if (finish.to - line.from > 16384) break;
        if (finish.text.trimEnd() === end) break;
      }
      if (
        j > doc.lines ||
        j > i + 160 ||
        finish.to - line.from > 16384 ||
        finish.text.trimEnd() !== end
      )
        continue;
    }
    const source = state.sliceDoc(line.from, finish.to);
    const tex = source.trimEnd().slice(2, -2).trim();
    if (!tex || tex.includes(end)) continue;
    // A TeX block may enclose blank lines but never eat another block widget.
    if (marks.some((m) => m.from < finish.to && m.to > line.from)) continue;
    add(line.from, finish.to, { kind: "math", source, tex });
    i = finish.number;
  }
  return Decoration.set(marks, true);
}

function show(all: DecorationSet, state: EditorState, focused: boolean, hit?: Span) {
  if (!all.size || (!focused && !hit) || state.readOnly) return all;
  // The Vim prompt owns focus. Reveal the pending motion without moving
  // the actual selection, which may still anchor an operator such as d/.
  const ranges = hit ? [hit] : state.selection.ranges;
  return all.update({
    filterFrom: ranges[0].from,
    filterTo: ranges.at(-1)!.to,
    filter: (from, to) => !ranges.some((r) => r.from <= to && r.to >= from),
  });
}

// CM needs block replacements before layout. Track a padded viewport in a
// state field, then ask for a new window only as scrolling reaches its edge.
// A selection change only filters that window and never reparses the note.
export function blockPreview(api: LiveApi) {
  const updateWindow = StateEffect.define<Span>();
  const focus = StateEffect.define<boolean>();
  const field = StateField.define<Blocks>({
    create(state) {
      const pos = state.selection.main.head,
        range = around(state, pos, pos);
      const all = scan(state, api, range);
      return { ...range, all, focused: false, visible: all };
    },
    update(value, tr) {
      let range: Span = value,
        focused = value.focused,
        hit = tr.docChanged ? undefined : value.hit;
      for (const effect of tr.effects) {
        if (effect.is(updateWindow)) range = effect.value;
        if (effect.is(focus)) focused = effect.value;
        if (effect.is(vimSearchPreview)) hit = effect.value;
      }
      if (tr.docChanged && range === value) {
        range = { from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) };
        // Pasting a whole book must not expand the working window to book size.
        if (range.to - range.from > Math.max(24576, 2 * (value.to - value.from))) {
          const pos = tr.state.selection.main.head;
          range = around(tr.state, pos, pos);
        }
      }
      const all =
        range !== value ||
        tr.startState.readOnly !== tr.state.readOnly ||
        editCode(tr.startState) !== editCode(tr.state) ||
        syntaxTree(tr.startState) !== syntaxTree(tr.state)
          ? scan(tr.state, api, range)
          : value.all;
      // Empty RangeSets share an identity even when the viewport moved.
      if (
        range === value &&
        all === value.all &&
        !tr.selection &&
        focused === value.focused &&
        hit === value.hit
      )
        return value;
      return {
        from: range.from,
        to: range.to,
        focused,
        all,
        hit,
        visible: show(all, tr.state, focused, hit),
      };
    },
    provide: (field) => EditorView.decorations.from(field, (v) => v.visible),
  });
  const viewport = ViewPlugin.fromClass(
    class {
      private scheduled = false;
      private dead = false;
      constructor(readonly view: EditorView) {
        this.schedule();
      }
      update(update: ViewUpdate) {
        if (update.viewportChanged || update.focusChanged || update.docChanged) this.schedule();
      }
      private schedule() {
        if (this.scheduled) return;
        this.scheduled = true;
        queueMicrotask(() => {
          this.scheduled = false;
          if (this.dead) return;
          const { state, viewport, hasFocus } = this.view;
          const current = state.field(field);
          const effects: StateEffect<unknown>[] = [];
          if (current.focused !== hasFocus) effects.push(focus.of(hasFocus));
          if (
            (current.from > 0 && viewport.from < current.from + 512) ||
            (current.to < state.doc.length && viewport.to > current.to - 512) ||
            current.to - current.from > Math.max(24576, viewport.to - viewport.from + 12288)
          ) {
            const next = around(state, viewport.from, viewport.to);
            if (next.from !== current.from || next.to !== current.to)
              effects.push(updateWindow.of(next));
          }
          if (effects.length) this.view.dispatch({ effects });
        });
      }
      destroy() {
        this.dead = true;
      }
    },
  );
  // CodeMirror normally jumps straight over block widgets. Enter the source
  // from the row before/after a preview, preserving wrapped-line movement.
  const enter =
    (down: boolean, extend = false) =>
    (view: EditorView) => {
      const { state } = view,
        { doc, selection } = state,
        { main } = selection;
      if (
        state.readOnly ||
        view.composing ||
        selection.ranges.length !== 1 ||
        (!extend && !main.empty) ||
        completionStatus(state) === "active"
      )
        return false;
      const line = doc.lineAt(main.head);
      const edge = down ? line.to + 1 : line.from - 1;
      if (edge < 0 || edge > doc.length) return false;
      let preview = false;
      state.field(field).visible.between(edge, edge, (from, to) => {
        if (down ? from === edge : to === edge) preview = true;
      });
      if (
        !preview ||
        (line.length > 0 &&
          view.moveToLineBoundary(main, down).head !== (down ? line.to : line.from))
      )
        return false;
      const row = doc.lineAt(edge);
      const head = Math.min(row.to, row.from + main.head - line.from);
      view.dispatch({
        selection: safeSelection(doc, extend ? main.anchor : head, head),
        scrollIntoView: true,
        userEvent: "select",
      });
      return true;
    };
  const arrows = keymap.of([
    { key: "ArrowDown", run: enter(true), shift: enter(true, true) },
    { key: "ArrowUp", run: enter(false), shift: enter(false, true) },
  ]);
  return {
    field,
    extension: [
      field,
      viewport,
      // Before the default cursorLineDown/Up commands that skip widgets.
      Prec.high(arrows),
      EditorView.focusChangeEffect.of((_, yes) => focus.of(yes)),
    ],
  };
}
