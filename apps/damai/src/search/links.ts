import { parser } from "@lezer/markdown";
import { lineCounter } from "./text";
import type { NoteLink, NoteMetadata, Span } from "./types";

import { escapeWiki } from "@workbench/markdown-live/paths";
export { escapeWiki };
export function basename(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}
export function stem(path: string) {
  return path.replace(/\.(?:md|markdown)$/i, "");
}
function unquote(s: string) {
  return s.trim().replace(/^(['"])(.*)\1$/, "$2");
}

// Project just scalar and list forms of these fields. Frontmatter itself is
// never reserialized, evaluated, or used as a local filesystem path.
function frontmatter(text: string, meta: NoteMetadata) {
  const header = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*\r?(?:\n|$)/m;
  if (!/^\ufeff?---/.test(text)) return 0;
  const match = header.exec(text);
  if (!match || match.index !== 0) return 0;
  let list: string[] | undefined;
  for (const line of match[1]!.split(/\r?\n/)) {
    const item = /^\s*-\s+(.+)/.exec(line);
    if (item && list) {
      list.push(unquote(item[1]!));
      continue;
    }
    list = undefined;
    const field = /^(title|alias(?:es)?|tags?):\s*(.*)$/i.exec(line);
    if (!field) continue;
    const value = field[2]!.trim();
    const key = field[1]!.toLowerCase();
    if (key === "title") meta.title = unquote(value);
    else {
      list = key.startsWith("tag") ? meta.tags : meta.aliases;
      if (value.startsWith("[") && value.endsWith("]")) {
        for (const token of value.slice(1, -1).matchAll(/"[^"]*"|'[^']*'|[^,'"]+/g)) {
          if (token[0].trim()) list.push(unquote(token[0]));
        }
      } else if (value) list.push(unquote(value));
    }
  }
  return match[0].length;
}

function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function destination(raw: string) {
  const hash = raw.indexOf("#");
  return {
    destination: decode((hash < 0 ? raw : raw.slice(0, hash)).trim()),
    fragment: hash < 0 ? "" : decode(raw.slice(hash + 1).trim()),
  };
}
export const external = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const skipped = new Set([
  "CodeBlock",
  "FencedCode",
  "InlineCode",
  "HTMLBlock",
  "HTMLTag",
  "CommentBlock",
  "Comment",
  "Autolink",
  "ProcessingInstruction",
  "ProcessingInstructionBlock",
]);

function referenceLabel(s: string) {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

// Keep Lezer in charge of block structure, escapes, URLs and delimiters.
// Skip an uninterrupted run of prose in one step. Hard-break tokens aren't
// needed for links or source positions. This parser is for indexing only.
const prose = /[^\\&\x60<*_![\]]+/y;
const indexParser = parser.configure({
  parseInline: [
    {
      name: "Prose",
      before: "Escape",
      parse(cx, _next, pos) {
        prose.lastIndex = pos - cx.offset;
        return prose.test(cx.text) ? cx.offset + prose.lastIndex : -1;
      },
    },
  ],
});

export function parseNote(path: string, text: string) {
  const metadata: NoteMetadata = { title: "", tags: [], aliases: [], headings: [] };
  const links: NoteLink[] = [];
  const start = frontmatter(text, metadata);
  const headerTags = metadata.tags.length;
  const body = text.slice(start);
  const ignored: Span[] = [];
  const definitions = new Map<string, string>();
  const markdown: (Span & { url?: string; label: string; alias: string; embed: boolean })[] = [];
  const line = lineCounter(text);

  if (/[#[]|(?:^|\n)[=-]+[ \t]*\r?$/m.test(body))
    indexParser.parse(body).iterate({
      enter(node) {
        const name = node.name;
        const from = node.from + start;
        const to = node.to + start;
        if (skipped.has(name)) {
          ignored.push({ from, to });
          return false;
        }
        if (name.startsWith("ATXHeading") || name.startsWith("SetextHeading")) {
          const raw = text.slice(from, to);
          const title = name.startsWith("ATX")
            ? raw
                .replace(/^#{1,6}\s*/, "")
                .replace(/\s+#+\s*$/, "")
                .trim()
            : raw.slice(0, raw.lastIndexOf("\n")).trim();
          metadata.headings.push({ from, to, title, level: Number(name.at(-1)), line: line(from) });
        }
        if (name !== "Link" && name !== "Image" && name !== "LinkReference") return;
        if (text.startsWith("![[", from) || (text[from - 1] === "[" && text[to] === "]"))
          return false;
        const value = (type: string) => {
          const child = node.node.getChild(type);
          return child && text.slice(start + child.from, start + child.to);
        };
        const url = value("URL")
          ?.replace(/^<(.*)>$/, "$1")
          .replace(/\\([\\()[\]<>#])/g, "$1");
        const label = value("LinkLabel")?.slice(1, -1);
        if (name === "LinkReference") {
          if (url && label && !definitions.has(referenceLabel(label)))
            definitions.set(referenceLabel(label), url);
        } else {
          const marks = node.node.getChildren("LinkMark");
          const alias = marks[1] ? text.slice(start + marks[0]!.to, start + marks[1].from) : "";
          markdown.push({
            from,
            to,
            url,
            label: referenceLabel(label || alias),
            alias,
            embed: name === "Image",
          });
        }
        ignored.push({ from, to });
        return false;
      },
    });
  for (const { from, to, url, label, alias, embed } of markdown) {
    const raw = url ?? definitions.get(label);
    if (!raw || external.test(raw)) continue;
    links.push({ from, to, embed, alias, syntax: "markdown", line: 0, ...destination(raw) });
  }
  // Lezer treats the inside of [[wiki links]] as a possible reference.
  // Recognize wiki links and inline tags only outside markup, code and URLs.
  let skip = 0;
  for (const match of body.matchAll(
    /!?\[\[([^[\]\r\n]+)\]\]|(?<![\p{L}\p{M}\p{N}_#\\/])#([\p{L}\p{M}\p{N}_/-]+)/gu,
  )) {
    const from = start + match.index;
    const to = from + match[0].length;
    while (ignored[skip] && ignored[skip]!.to <= from) skip++;
    if (ignored[skip] && ignored[skip]!.from < to) continue;
    if (match[2]) {
      if (/[\p{L}\p{M}_-]/u.test(match[2])) metadata.tags.push(match[2]);
      continue;
    }
    let pos = from;
    while (pos && text[pos - 1] === "\\") pos--;
    if ((from - pos) % 2) continue;
    const [raw, ...parts] = match[1]!.split("|");
    if (!raw?.trim() || external.test(raw.trim())) continue;
    links.push({
      from,
      to,
      alias: parts.join("|").trim(),
      embed: match[0].startsWith("!"),
      syntax: "wiki",
      line: 0,
      ...destination(raw),
    });
  }
  const locate = lineCounter(text);
  links.sort((a, b) => a.from - b.from);
  for (const link of links) link.line = locate(link.from);
  metadata.title ||= metadata.headings.find((h) => h.level === 1)?.title || stem(basename(path));
  if (headerTags) metadata.bodyTags = [...new Set(metadata.tags.slice(headerTags))];
  metadata.tags = [...new Set(metadata.tags.map((tag) => tag.replace(/^#/, "")).filter(Boolean))];
  metadata.aliases = [...new Set(metadata.aliases.filter(Boolean))];
  return { metadata, links };
}
