import { Marked, type TokenizerAndRendererExtension } from "marked";
import { clean } from "../reader/content";
import type { Library } from "../library";
import type { Note } from "../model";
import { attachmentPictures } from "./attachments";

// Tokenize TeX before Markdown can eat its escapes, subscripts and emphasis.
// Code spans and fences stay literal. Display math can contain blank lines.
const inline = /^(?:\$(?![\s$])((?:\\[^\n]|[^$\n\\])+?)(?<!\s)\$(?![\d$])|\\\((.+?)\\\))/;
const display = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])/;
function tex(block: boolean): TokenizerAndRendererExtension {
  const name = block ? "mathBlock" : "mathInline";
  return {
    name,
    level: block ? "block" : "inline",
    start(src) {
      if (!block) return src.search(/\$|\\[([]/);
      // Stop at the next blank line unless its final newline introduces
      // a formula. Marked needs that exact offset to preserve line breaks.
      // The tokenizer still reads the entire formula, including blanks.
      const next = /(?:^|\n)(\$\$|\\\[)|\n[ \t]*\n(?!\$\$|\\\[)/.exec(src);
      return next?.[1] ? next.index : -1;
    },
    tokenizer(src) {
      const match = display.exec(src) ?? (!block && inline.exec(src));
      if (!match) return;
      const raw = match[0];
      const isDisplay = raw.startsWith("$$") || raw.startsWith("\\[");
      if (block && !/^(?:[ \t]*\n|[ \t]*$)/.test(src.slice(raw.length))) return;
      return { type: name, raw, text: match[1] ?? match[2], isDisplay };
    },
    renderer(token) {
      const source = document.createElement("span");
      source.dataset.formula = token.isDisplay ? "display" : "inline";
      source.textContent = token.text;
      return source.outerHTML;
    },
  };
}
const options = { gfm: true, breaks: true, extensions: [tex(true), tex(false)] };
const standard = new Marked(options);
export const longNoteLength = 64_000;
function parser(source: string) {
  if (source.length < longNoteLength) return standard;
  // On WebKit, a failed Setext heading match can scan the rest of the book
  // for each paragraph. An underline can't follow a blank line. Marked turns
  // off its other block prefix checks when a tokenizer is customized, so
  // keep the inexpensive checks for the other costly rules here too.
  // Returning false lets Marked parse each candidate with its full context.
  return new Marked({
    ...options,
    tokenizer: {
      lheading(src) {
        if (/\n(?:[ \t]*\n| {0,3}(=+|-+)[ \t]*(?:\n|$))/.exec(src)?.[1]) return false;
      },
      hr(src) {
        if (/^ {0,3}[-*_][ \t]*[-*_][ \t]*[-*_]/.test(src)) return false;
      },
      blockquote(src) {
        if (/^ {0,3}>/.test(src)) return false;
      },
      html(src) {
        if (/^ {0,3}</.test(src)) return false;
      },
    },
  });
}

// Read links from parsed Markdown. Examples in fenced or inline code,
// escaped brackets and plain URL fragments aren't outgoing references.
export function linksTo(text: string, path: string) {
  let found = false;
  const markdown = parser(text);
  void markdown.walkTokens(markdown.lexer(text), (token) => {
    if (token.type === "link" && (token.href === path || token.href.startsWith(path + "?")))
      found = true;
  });
  return found;
}
export function noteContent(source: string, images = new Map<string, string>(), html = false) {
  const value = html ? source : parser(source).parse(source, { async: false });
  return clean(value, images, false, true);
}

// Preserve original HTML for faithful reading. Converting a note to
// editable Markdown never rewrites the original or fetches images.
export async function editable(library: Library, note: Note, raw: string) {
  if (note.markdown || note.origin?.app !== "Zotero" || !note.original) return raw;
  const html = await (await library.file(note.original)).text();
  if (!originalMatches(html, raw)) return raw;
  const pictures = attachmentPictures(library.snapshot().editions, note.paperId);
  const ids = new Map([...pictures.keys()].map((key) => [key, "papers-image:" + key]));
  const fragment = noteContent(html, ids, true);
  const { default: Turndown } = await import("turndown");
  const converter = new Turndown({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
  });
  converter.keep(["u", "sub", "sup"]);
  converter.addRule("deleted", { filter: "del", replacement: (s) => "~~" + s + "~~" });
  return converter.turndown(fragment).trim() || raw;
}

// Match the plain projection used by the importer. Older local edits may
// still have an original HTML file. Never render that over the newer text.
export function originalMatches(html: string, plain: string) {
  const inert = document.createElement("template");
  inert.innerHTML = html;
  const root = inert.content;
  for (const el of root.querySelectorAll("script,style,noscript")) el.remove();
  for (const el of root.querySelectorAll("p,li,br,div,tr,h1,h2,h3,h4,blockquote")) el.after("\n");
  return (
    (root.textContent ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim() === plain
  );
}
