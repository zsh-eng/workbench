import { syntaxTree } from "@codemirror/language";
import { Prec, type EditorState } from "@codemirror/state";
import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionStatus,
  moveCompletionSelection,
  pickedCompletion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { EditorView, keymap } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { directory, escapeWiki } from "../paths";
import type { LiveApi } from "../live";
import { editOnPhone } from "../phone";

export type Reference = {
  syntax: "wiki" | "markdown";
  target: string;
  label: string;
  image: boolean;
  width?: number;
  height?: number;
};

export type LinkToken = Reference & {
  from: number;
  to: number;
  labelFrom: number;
  labelTo: number;
};

// A pasted resource never becomes an href/src. Even URL-shaped note names
// go through this check before consulting the app's local resolver.
export function localTarget(target: string) {
  let probe = target.trim();
  try {
    probe = decodeURIComponent(probe).trim();
  } catch {
    /* Literal % in a vault name. */
  }
  return !!probe && !/^(?:[a-z][a-z\d+.-]*:|[/\\]{2}|\\)/i.test(probe) && !/[\r\n\0]/.test(probe);
}

// Web links require an explicit gesture and go through the host's open policy.
// Only localTarget is ever used for media and embedded document reads.
export function canFollow(target: string, image = false) {
  if (localTarget(target)) return true;
  if (image || target.length > 8192 || !/^https?:\/\/[^\s\\]+$/i.test(target)) return false;
  try {
    const url = new URL(target);
    return !url.username && !url.password && !!url.hostname;
  } catch {
    return false;
  }
}

export function literal(node: SyntaxNode | null, rawTable = false) {
  for (let part = node; part; part = part.parent) {
    if (rawTable && part.name === "Table") return true;
    if (
      /^(?:CodeBlock|FencedCode|InlineCode|HTMLBlock|HTMLTag|URL|LinkTitle|Comment|CommentBlock|Autolink|ProcessingInstruction|ProcessingInstructionBlock)$/.test(
        part.name,
      )
    )
      return true;
    if ((part.name === "Link" || part.name === "Image") && part.getChild("URL")) return true;
  }
  return false;
}

export function escaped(text: string, index: number) {
  let count = 0;
  while (index > 0 && text[--index] === "\\") count++;
  return count % 2 === 1;
}

export function* wikiTokens(text: string, offset = 0): Generator<LinkToken> {
  for (const match of text.matchAll(/!?\[\[([^[\]\n]+)\]\]/g)) {
    if (escaped(text, match.index)) continue;
    const raw = match[1],
      image = match[0][0] === "!";
    const split = raw.indexOf("|");
    const target = (split < 0 ? raw : raw.slice(0, split).replace(/\\$/, "")).trim();
    if (!target) continue;
    const alias = split < 0 ? "" : raw.slice(split + 1).trim();
    const size = image && /^(\d{1,4})(?:x(\d{1,4}))?$/i.exec(alias);
    const from = offset + match.index;
    // A full vault path makes a stable destination. Keep the directory in
    // Markdown (and the link title) without showing it in running prose.
    let label = alias && !size ? alias : target;
    let start = raw.indexOf(label, alias && !size ? split + 1 : 0);
    if (!alias && !image && target.includes("/") && localTarget(target)) {
      const hash = target.indexOf("#");
      const file = hash < 0 ? target : target.slice(0, hash);
      const offsetInPath = file.lastIndexOf("/") + 1;
      if (offsetInPath < file.length) {
        label = target.slice(offsetInPath);
        start += offsetInPath;
      }
    }
    const labelFrom = from + (image ? 3 : 2) + start;
    yield {
      syntax: "wiki",
      image,
      target,
      label,
      from,
      to: from + match[0].length,
      labelFrom,
      labelTo: labelFrom + label.length,
      width: size ? Number(size[1]) || undefined : undefined,
      height: size ? Number(size[2]) || undefined : undefined,
    };
  }
}

export function markdownLink(state: EditorState, node: SyntaxNode): LinkToken | undefined {
  // GFM identifies bare URLs and bracketed autolinks. Avoid styling the
  // hidden destination of a Markdown link a second time.
  if (node.name === "URL" || node.name === "Autolink") {
    const bare = node.name === "URL";
    const part = bare ? node : node.getChild("URL");
    if (!part || node.to - node.from > 8192) return;
    if (bare && literal(node.parent)) return;
    const label = state.sliceDoc(part.from, part.to);
    const target = /^www\./i.test(label) ? "https://" + label : label;
    if (!/^https?:\/\//i.test(target) || !canFollow(target)) return;
    return {
      syntax: "markdown",
      target,
      label,
      image: false,
      from: node.from,
      to: node.to,
      labelFrom: part.from,
      labelTo: part.to,
    };
  }
  const url = node.getChild("URL"),
    [opening, closing] = node.getChildren("LinkMark");
  if (
    !url ||
    !opening ||
    !closing ||
    node.to - node.from > 8192 ||
    state.doc.lineAt(node.from).to < node.to
  )
    return;
  const href = state.sliceDoc(url.from, url.to).replace(/^<([\s\S]*)>$/, "$1");
  const label = state.sliceDoc(opening.to, closing.from);
  const image = node.name === "Image";
  const size = image && /\|(\d{1,4})(?:x(\d{1,4}))?$/.exec(label);
  return {
    syntax: "markdown",
    target: href.split("|", 1)[0].trim(),
    label: size ? label.slice(0, size.index) : label,
    image,
    from: node.from,
    to: node.to,
    labelFrom: opening.to,
    labelTo: closing.from,
    width: size ? Number(size[1]) || undefined : undefined,
    height: size ? Number(size[2]) || undefined : undefined,
  };
}

export function atCaret(state: EditorState) {
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  if (line.length > 16384) return;
  const tree = syntaxTree(state);
  for (const ref of wikiTokens(line.text, line.from)) {
    if (pos >= ref.from && pos <= ref.to && !literal(tree.resolveInner(ref.from, 1))) return ref;
  }
  for (const side of [-1, 1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (/^(?:Link|Image|URL|Autolink)$/.test(node.name)) {
        const ref = markdownLink(state, node);
        if (ref) return ref;
      }
    }
  }
}

export const linkAttrs = (ref: Reference, reading: boolean): Record<string, string> => ({
  ...(reading ? { tabindex: "0" } : {}),
  "data-damai-path": ref.target,
  "data-damai-syntax": ref.syntax,
  role: "link",
  title: ref.target,
});

export function editAt(view: EditorView, pos: number) {
  if (view.state.readOnly || view.composing) return;
  if (editOnPhone(view, pos)) return;
  view.dispatch({
    selection: { anchor: Math.min(pos, view.state.doc.length) },
    userEvent: "select.pointer",
    scrollIntoView: true,
  });
  view.focus();
}

export function wikiCompletion(api: LiveApi): CompletionSource {
  return async (context) => {
    if (context.view?.composing || context.state.readOnly) return null;
    const match = context.matchBefore(/\[\[[^[\]#|\r\n]*$/);
    if (!match || literal(syntaxTree(context.state).resolveInner(match.from, 1))) return null;
    const left = context.state.doc.lineAt(match.from);
    if (escaped(context.state.sliceDoc(left.from, match.from), match.from - left.from)) return null;
    const query = match.text.slice(2);
    const results = await api.search(query).catch(() => []);
    if (context.aborted || !results.length) return null;
    return {
      from: match.from + 2,
      filter: false,
      options: results.slice(0, 40).map(({ name, path }) => ({
        label: name,
        type: /\.(md|markdown)$/i.test(path) ? "text" : "variable",
        detail: directory(path) || undefined,
        apply(view, completion, from, to) {
          const suffix = view.state.sliceDoc(to, Math.min(to + 2048, view.state.doc.lineAt(to).to));
          const tail = /^[^[\]#|]*([#|][^[\]]*)?\]\]/.exec(suffix);
          // Complete a partially edited target without dropping an alias, or
          // leave the closing bracket inserted by the keyboard in the right place.
          const file = escapeWiki(path);
          const insert = file + (tail?.[1] ?? "") + "]]";
          const end = to + (tail?.[0].length ?? (suffix.startsWith("]") ? 1 : 0));
          view.dispatch({
            changes: { from, to: end, insert },
            selection: { anchor: from + insert.length },
            annotations: pickedCompletion.of(completion),
            userEvent: "input.complete",
            scrollIntoView: true,
          });
        },
      })),
    };
  };
}

function linkElement(event: MouseEvent | KeyboardEvent) {
  return event.target instanceof Element
    ? event.target.closest<HTMLElement>("[data-damai-path]")
    : null;
}

export function completionMenu(...sources: CompletionSource[]) {
  const whileOpen = (run: (view: EditorView) => boolean) => (view: EditorView) =>
    !view.composing && completionStatus(view.state) === "active" && run(view);
  return [
    autocompletion({
      override: sources,
      activateOnTypingDelay: 55,
      maxRenderedOptions: 10,
      interactionDelay: 0,
      icons: false,
    }),
    Prec.highest(
      keymap.of([
        { key: "Tab", run: whileOpen(acceptCompletion) },
        { key: "Enter", run: whileOpen(acceptCompletion) },
        { key: "Escape", run: whileOpen(closeCompletion) },
        { key: "Ctrl-j", run: whileOpen(moveCompletionSelection(true)) },
        { key: "Ctrl-k", run: whileOpen(moveCompletionSelection(false)) },
      ]),
    ),
  ];
}

export function navigation(api: LiveApi) {
  const follow = (split: boolean) => (view: EditorView) => {
    if (view.composing) return false;
    const ref = atCaret(view.state);
    if (!ref || !canFollow(ref.target, ref.image)) return false;
    api.follow(ref.target, ref.syntax, split);
    return true;
  };
  return [
    completionMenu(wikiCompletion(api), ...(api.completions ?? [])),
    Prec.highest(keymap.of([{ key: "Mod-Enter", run: follow(false), shift: follow(true) }])),
    EditorView.domEventHandlers({
      keydown(event, view) {
        const el = linkElement(event);
        if (
          (!view.state.readOnly && view.state.facet(EditorView.editable)) ||
          !el ||
          event.key !== "Enter" ||
          event.altKey ||
          event.isComposing
        )
          return false;
        const target = el.dataset.damaiPath;
        if (!target || !canFollow(target)) return false;
        api.follow(
          target,
          el.dataset.damaiSyntax === "wiki" ? "wiki" : "markdown",
          event.metaKey || event.ctrlKey,
        );
        return true;
      },
      mousedown(event) {
        if (event.button !== 0 || event.altKey || !linkElement(event)) return false;
        // Keep the label mounted until click, even when the editor was blurred.
        event.preventDefault();
        return true;
      },
      click(event) {
        const element = linkElement(event);
        const target = element?.dataset.damaiPath;
        if (event.altKey || !element || !target || !canFollow(target)) return false;
        api.follow(
          target,
          element.dataset.damaiSyntax === "wiki" ? "wiki" : "markdown",
          event.metaKey || event.ctrlKey,
        );
        return true;
      },
    }),
  ];
}
