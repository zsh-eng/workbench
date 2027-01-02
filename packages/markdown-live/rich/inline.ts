import { syntaxTree } from "@codemirror/language";
import type { StateField, Range } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { liveSyntax, inlinePresentation } from "@workbench/markdown-editor/syntax";
import { fenceEditing } from "../markdown";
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
import { Badge, Preview } from "./widgets";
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
  danger: "danger",
  error: "danger",
  failure: "danger",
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
  const {
    active: selected,
    mark,
    replace,
    delimiter,
    heading,
    list,
    quote,
  } = liveSyntax(view, ranges, "dm");
  const active = (from: number, to: number) =>
    selected(from, to) || (!!blocks.hit && blocks.hit.from < to && blocks.hit.to >= from);
  const lineStyle = (from: number, cls: string, attributes?: Record<string, string>) => {
    ranges.push(Decoration.line({ class: cls, attributes }).range(from));
  };
  const link = (ref: LinkToken) => {
    const { from, to, labelFrom, labelTo } = ref;
    const reveal = active(from, to);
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
      !reveal && canFollow(ref.target, ref.image)
        ? linkAttrs(ref, state.readOnly || !state.facet(EditorView.editable))
        : undefined,
    );
    if (from < labelFrom) delimiter(from, labelFrom, reveal);
    if (labelTo < to) delimiter(labelTo, to, reveal);
  };

  const proseStart = api.proseStart?.(state) ?? 0;
  const visited = new Set<number>();
  for (const viewport of view.visibleRanges) {
    const { to } = viewport;
    const from = Math.max(viewport.from, proseStart);
    if (from > to) continue;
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
          if (active(formula.from, formula.to)) mark(formula.from, formula.to, "dm-math-source");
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
        if (start < proseStart && name !== "Document") return false;
        const line = doc.lineAt(start);
        if (line.length > 16384 && end <= line.to) return false;
        if (name === "Table" || name === "FencedCode" || name === "CodeBlock") {
          const fence = name === "FencedCode" && state.facet(fenceEditing);
          const closing =
            fence && ref.node.lastChild?.name === "CodeMark" && ref.node.lastChild.from > start;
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
                (fence ? " dm-fence" : "") +
                (row.from <= start && start <= row.to ? " dm-first" : "") +
                (row.to === end && (!fence || closing) ? " dm-last" : ""),
              fence ? { spellcheck: "false", autocapitalize: "off" } : undefined,
            );
          }
          return false;
        }
        if (name === "Blockquote") {
          const header = state.sliceDoc(start, Math.min(start + 320, line.to));
          const call = /^>[ \t]*\[!([\w-]+)\][+-]?[ \t]*/.exec(header);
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
            if (!active(start, b)) {
              const explicit = header.slice(call[0].length).trim().length > 0;
              replace(a, b, new Badge(symbol, kind, explicit));
            } else mark(a, b, "dm-syntax");
          }
          return;
        }
        if (name === "QuoteMark") {
          quote(line, start, end);
          return;
        }
        if (/^(?:ATX|Setext)Heading\d$/.test(name)) {
          if (!heading(line, start, name)) return false;
          const next = doc.lineAt(end).number + 1;
          if (next <= doc.lines && !doc.line(next).length)
            lineStyle(doc.line(next).from, "dm-after-heading");
        }
        if (name === "HeaderMark" && start !== ref.node.parent?.from)
          delimiter(start, end, active(line.from, line.to + 1));
        if (name === "HorizontalRule" && !active(start, end + 1)) lineStyle(line.from, "dm-rule");
        if (name === "ListMark") {
          list(line, start, end, ref.node.parent?.getChild("Task")?.getChild("TaskMarker"));
          return;
        }
        if (specials.get(line.from)?.some((r) => r.from <= start && r.to >= end)) return false;
        if (name === "Link" || name === "Image" || name === "URL" || name === "Autolink") {
          const reference = markdownLink(state, ref.node);
          if (reference) {
            link(reference);
            if (reference.image || name === "Autolink") return false;
          }
          return;
        }
        const cls = styles[name];
        if (cls) {
          mark(start, end, cls);
          const reveal = active(start, end);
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
  return inlinePresentation(
    (view) => inline(view, api, view.state.field(field)),
    (update) =>
      update.state.field(field) !== update.startState.field(field, false) ||
      syntaxTree(update.state) !== syntaxTree(update.startState),
  );
}
