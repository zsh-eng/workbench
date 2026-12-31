import { Marked, type Token, type TokenizerAndRendererExtension } from "marked";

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
function noteParser(source: string) {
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
  const markdown = noteParser(text);
  void markdown.walkTokens(markdown.lexer(text), (token) => {
    if (token.type === "link" && (token.href === path || token.href.startsWith(path + "?")))
      found = true;
  });
  return found;
}

// Stable documents and CodeMirror previews use the same lexer. Keep note
// hard breaks and TeX separate from plain article and excerpt semantics.
const article = new Marked({ gfm: true });
export function documentTokens(source: string, visit?: (token: Token) => void) {
  const tokens = article.lexer(source);
  if (visit) void article.walkTokens(tokens, visit);
  return tokens;
}

// The host must resolve its assets and sanitize even when the source was
// Markdown. Marked preserves embedded HTML, including active attributes.
export function renderDocument(
  source: string,
  kind: "article" | "note" | "html",
  clean: (html: string) => DocumentFragment,
) {
  const reader = kind === "note" ? noteParser(source) : article;
  const html = kind === "html" ? source : reader.parse(source, { async: false });
  const dom = clean(html);
  if (/<(?:kbd|su[bp])\b/i.test(html)) {
    for (const el of dom.querySelectorAll("kbd,sub,sup")) el.setAttribute("data-md-mark", "");
  }
  return dom;
}
