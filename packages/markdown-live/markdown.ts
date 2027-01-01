import { markdownKeymap, pasteURLAsLink } from "@codemirror/lang-markdown";
import { markdownLanguage } from "@workbench/markdown-editor/language";
import { foldService, syntaxTree } from "@codemirror/language";
import { Facet, Prec, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

function level(node: SyntaxNode) {
  const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
  return match ? Number(match[1]) : Infinity;
}

// A section ends just before its next sibling of equal or higher rank.
// Use parsed siblings so fenced hashes and headings in quotes stay local.
export const sections = foldService.of((state, start, end) => {
  let heading: SyntaxNode | null = syntaxTree(state).resolve(end, -1);
  while (heading && heading.from >= start) {
    const rank = level(heading);
    if (rank !== Infinity) {
      let last = heading;
      for (let next = heading.nextSibling; next && level(next) > rank; next = next.nextSibling)
        last = next;
      return last.to > end ? { from: end, to: last.to } : null;
    }
    heading = heading.parent;
  }
  return null;
});

export const fenceEditing = Facet.define<boolean, boolean>({
  combine: (flags) => flags.includes(true),
});

// The extended language already includes GFM. Keep raw HTML literal just
// like the preview, without embedding the HTML, JS and CSS editors.
export const markdownSupport: Extension = [markdownLanguage, sections];
export const markdownInput: Extension = [pasteURLAsLink, Prec.high(keymap.of(markdownKeymap))];
