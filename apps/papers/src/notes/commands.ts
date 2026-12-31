import { autocompletion, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import { keymap, EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { Snapshot } from "../library";
import { byline, type Mark, type FileRef } from "../model";
import { labelPrefix } from "./text";
import { figureReference } from "./figures";
import { excerpt } from "../Marginalia";
import { routeTo } from "../context";

type Action = (view: EditorView) => boolean;
function surround(before: string, after = before, placeholder = ""): Action {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const read = (start: number, end: number) => view.state.sliceDoc(Math.max(start, 0), end);
    const text = read(from, to);
    const wrapped =
      from >= before.length &&
      read(from - before.length, from) === before &&
      read(to, to + after.length) === after;
    const inner = text || placeholder;
    const start = wrapped ? from - before.length : from + before.length;
    view.dispatch({
      changes: wrapped
        ? { from: start, to: to + after.length, insert: text }
        : { from, to, insert: before + inner + after },
      selection: EditorSelection.range(start, start + (wrapped ? text : inner).length),
      userEvent: "input.format",
      scrollIntoView: true,
    });
    return true;
  };
}
function prefix(marker: string): Action {
  return (view) => {
    const { doc, selection } = view.state;
    const { from, to } = selection.main;
    const lines = [];
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(Math.max(to - 1, from)).number; n++)
      lines.push(doc.line(n));
    const remove = lines.every((line) => line.text.startsWith(marker));
    const changes = lines.map((line) => ({
      from: line.from,
      to: line.from + (remove ? marker.length : 0),
      insert: remove ? "" : marker,
    }));
    view.dispatch({
      changes,
      userEvent: "input.format",
      scrollIntoView: true,
      selection:
        from === to
          ? {
              anchor: remove ? Math.max(lines[0].from, from - marker.length) : from + marker.length,
            }
          : undefined,
    });
    return true;
  };
}
const link: Action = (view) => {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const isUrl = /^https?:\/\/\S+$/.test(text);
  const insert = "[" + (isUrl || !text ? "title" : text) + "](" + (isUrl ? text : "https://") + ")";
  const start = from + (!text || isUrl ? 1 : text.length + 3);
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.range(start, start + (!text || isUrl ? 5 : 8)),
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
};
// Pasting a single web address over prose creates one undoable link.
// In code, an existing link or Source mode, keep ordinary text paste.
export const pasteLink = EditorView.domEventHandlers({
  paste(event, view) {
    const { state } = view;
    const { from, to } = state.selection.main;
    if (from === to || state.selection.ranges.length !== 1 || event.clipboardData?.files.length)
      return false;
    const url = event.clipboardData?.getData("text/plain").trim();
    if (!url || !/^https?:\/\/[^\s<>\\]+$/i.test(url) || !URL.canParse(url)) return false;
    const label = state.sliceDoc(from, to);
    if (!label.trim() || /[[\]\n]/.test(label) || /^https?:\/\//i.test(label)) return false;
    let blocked = false;
    syntaxTree(state).iterate({
      from,
      to,
      enter({ name }) {
        if (
          ["InlineCode", "FencedCode", "CodeBlock", "CodeText", "Link", "Image", "URL"].includes(
            name,
          )
        )
          blocked = true;
      },
    });
    if (blocked) return false;
    const target = url.replaceAll("(", "%28").replaceAll(")", "%29");
    const insert = "[" + label + "](" + target + ")";
    event.preventDefault();
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: "input.paste",
      scrollIntoView: true,
    });
    return true;
  },
});
export const commands = {
  bold: surround("**"),
  italic: surround("*"),
  link,
  code: surround("`"),
  quote: prefix("> "),
  heading: prefix("## "),
  task: prefix("- [ ] "),
  strike: surround("~~"),
};
export function insertQuote(
  view: EditorView,
  mark: Mark,
  pdf?: FileRef,
  { title, append = false }: { title?: string; append?: boolean } = {},
) {
  // An invisible selection in a parked note is never consent to replace it.
  const { from, to } = append
    ? { from: view.state.doc.length, to: view.state.doc.length }
    : view.state.selection.main;
  const page = mark.pageLabel || mark.anchors[0]?.page;
  const pageName = page ? "Page " + String(page).replace(/[\\[\]\r\n]/g, "") : "Passage";
  const label = title
    ? title.replace(/\s+/g, " ").replace(/([\\`*_[\]<>~$])/g, "\\$1") + " · " + pageName
    : pageName;
  const quote = mark.quote
    .replace(/\r\n?/g, "\n")
    .trim()
    .replace(/([\\`*_{}[\]()<>#!|~$])/g, "\\$1")
    .replace(/\n/g, "\n> ");
  const figure = pdf && figureReference(mark, pdf);
  const before = view.state.sliceDoc(Math.max(0, from - 2), from);
  const after = view.state.sliceDoc(to, to + 2);
  const gap = !from || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const insert =
    gap +
    (figure
      ? "![Selected area on " + pageName + "](" + figure + ")\n\n["
      : "> " + quote + "\n>\n> [") +
    label +
    "](" +
    routeTo(mark.paperId, mark) +
    ")\n\n";
  view.dispatch({
    changes: { from, to: to + (after.match(/^\n+/)?.[0].length ?? 0), insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input.quote",
  });
  view.focus();
}
export const blocks = [
  ["Heading", "## ", "Heading", ""],
  ["Subheading", "### ", "Subheading", ""],
  ["Bullet list", "- ", "Item", ""],
  ["Task list", "- [ ] ", "Task", ""],
  ["Quote", "> ", "Passage", ""],
  ["Table", "| ", "Column", " | Value |\n| --- | --- |\n| A | 1 |\n"],
  ["Mermaid", "```mermaid\n", "flowchart LR\n  A --> B", "\n```\n"],
  ["Equation", "$$\n", "E = mc^2", "\n$$\n"],
  ["Code", "```", "ts", "\n\n```\n"],
  ["Divider", "---\n", "", ""],
] as const;
export function insertBlock(
  view: EditorView,
  index: number,
  range = view.state.selection.main as { from: number; to: number },
) {
  const [, prefix, select, after] = blocks[index];
  const { from, to } = range;
  const before = (view.state.doc.lineAt(from).from === from ? "" : "\n\n") + prefix;
  const start = from + before.length;
  view.dispatch({
    changes: { from, to, insert: before + select + after },
    selection: EditorSelection.range(start, start + select.length),
    userEvent: "input.block",
    scrollIntoView: true,
  });
  view.focus();
}
const completions: Completion[] = blocks.map(([label], i) => ({
  label,
  type: "keyword",
  boost: blocks.length - i,
  apply(view, _option, from, to) {
    insertBlock(view, i, { from: from - 1, to });
  },
}));
export type Links = () => Pick<Snapshot, "papers" | "notes" | "visits">;
type Suggestion = Completion & { search: string; recent: number };
function libraryLinks({ papers, notes, visits }: ReturnType<Links>) {
  // Offer a wiki-style shortcut while keeping portable Markdown on disk.
  const options: Suggestion[] = [];
  const option = (title: string, detail: string, path: string, recent: number, extra = "") => {
    const label = title.trim().replace(/\s+/g, " ");
    options.push({
      label,
      detail,
      recent,
      search: [label, detail, extra].join(" ").toLocaleLowerCase(),
      apply(view, _option, from, to) {
        const text = label.replace(/([\\`*_[\]<>~$])/g, "\\$1");
        const insert = "[" + text + "](" + path + ")";
        view.dispatch({
          changes: {
            from: from - 2,
            to: view.state.sliceDoc(to, to + 2) === "]]" ? to + 2 : to,
            insert,
          },
          selection: { anchor: from - 2 + insert.length },
          userEvent: "input.complete",
          scrollIntoView: true,
        });
      },
    });
  };
  const names = new Map<string, string>();
  for (const paper of papers) {
    names.set(paper.id, paper.title);
    option(
      paper.title,
      byline(paper),
      routeTo(paper.id),
      visits.get(paper.id) ?? paper.createdAt,
      [paper.shortTitle, paper.coverTitle, ...paper.authors, paper.doi, ...paper.tags].join(" "),
    );
  }
  for (const note of notes) {
    const title = names.get(note.paperId);
    if (!title || note.id === note.paperId || !note.body.trim()) continue;
    option(
      excerpt({ ...note, body: labelPrefix(note.body, 190) }).split("\n", 1)[0],
      "Note · " + title,
      routeTo(note.paperId, note),
      note.updatedAt,
    );
  }
  options.sort((a, b) => b.recent - a.recent);
  function pick(from: number, text: string): CompletionResult {
    const phrase = text.trim().toLocaleLowerCase();
    const terms = phrase.split(/\s+/);
    const prefix: Suggestion[] = [],
      other: Suggestion[] = [];
    for (const item of options) {
      if (!terms.every((t) => item.search.includes(t))) continue;
      if (item.search.startsWith(phrase)) prefix.push(item);
      else other.push(item);
      if (prefix.length === 40) break;
    }
    return {
      from,
      options: [...prefix, ...other].slice(0, 40),
      filter: false,
      update(_old, start, end, context) {
        if (start < 2 || context.state.sliceDoc(start - 2, start) !== "[[") return null;
        const query = context.state.sliceDoc(start, end);
        return /[[\]\n]/.test(query) ? null : pick(start, query);
      },
    };
  }
  return pick;
}
export const shortcuts = (links: Links, pick: () => void) => [
  keymap.of([
    { key: "Mod-i", run: commands.italic },
    { key: "Mod-k", run: commands.link },
    { key: "Mod-Shift-x", run: commands.strike },
    { key: "Mod-Shift-7", run: commands.task },
    { key: "Mod-`", run: commands.code },
  ]),
  autocompletion({
    override: [
      (context) => {
        const query = context.matchBefore(/\[\[[^[\]\n]*$/);
        const match = query ?? context.matchBefore(/^\/[\w -]*$/);
        if (!match || (!query && match.from !== context.state.doc.lineAt(match.from).from))
          return null;
        for (
          let node: import("@lezer/common").SyntaxNode | null = syntaxTree(
            context.state,
          ).resolveInner(match.from, 1);
          node;
          node = node.parent
        ) {
          if (["InlineCode", "FencedCode", "CodeBlock", "CodeText"].includes(node.name))
            return null;
        }
        if (query) return libraryLinks(links())(query.from + 2, query.text.slice(2));
        const highlights: Completion = {
          label: "Highlights",
          detail: "Insert passage or area",
          apply(view, _option, from, to) {
            view.dispatch({ changes: { from: from - 1, to }, userEvent: "input.complete" });
            pick();
          },
        };
        return {
          from: match.from + 1,
          options: [...completions, highlights],
          validFor: /^[\w -]*$/,
        };
      },
    ],
    activateOnTypingDelay: 45,
    interactionDelay: 0,
    icons: false,
    closeOnBlur: true,
  }),
];
