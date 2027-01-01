import { markdownLanguage as base } from "@codemirror/lang-markdown";
import { Language, ParseContext } from "@codemirror/language";
import type { InlineContext, MarkdownParser } from "@lezer/markdown";

// Lezer emits no nodes for ordinary text, but normally tries every inline
// parser at every character. Stop at every possible delimiter, hard break
// and GFM URL, keeping the parser's original text and offsets.
const opener = /[\\&`<*_![\]~^:@]| {2}|www\.|https?:/g;

// A GFM address can start well before the @, even across underscores. Leave
// that whole word to Lezer. Scan for each @ only once per inline section.
function nextAddress(text: string, start: number) {
  const at = text.indexOf("@", start);
  if (at < 0) return { from: text.length, to: text.length };
  let from = at;
  while (from > start && !/\s/.test(text[from - 1])) from--;
  return { from, to: at + 1 };
}
const addresses = new WeakMap<InlineContext, ReturnType<typeof nextAddress>>();

export function proseParser(minDocumentLength: number) {
  return (base.parser as MarkdownParser).configure({
    parseInline: [
      {
        name: "Prose",
        before: "Escape",
        parse(cx, _next, pos) {
          const index = pos - cx.offset;
          if (
            index === 0 &&
            cx.text.length >= 32 &&
            (ParseContext.get()?.state.doc.length ?? 0) >= minDocumentLength
          )
            addresses.set(cx, nextAddress(cx.text, 0));
          let address = addresses.get(cx);
          if (!address) return -1;
          if (index >= address.to) {
            address = nextAddress(cx.text, index);
            addresses.set(cx, address);
          }
          if (index >= address.from) return -1;
          opener.lastIndex = index;
          const end = Math.min(opener.exec(cx.text)?.index ?? cx.text.length, address.from);
          return end === index ? -1 : cx.offset + end;
        },
      },
    ],
  });
}

// Preserve the GFM language data used by CodeMirror's Markdown keymap.
export const markdownLanguage = new Language(base.data, proseParser(64_000), [], base.name);
