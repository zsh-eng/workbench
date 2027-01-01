import type { Token, Tokens } from "marked";
import { inlineMark } from "@workbench/markdown-words/marks";
import { documentTokens } from "./document";

// Only the host knows which local references can be opened. The renderer
// never adds a fetchable URL, even for a Markdown image or raw HTML.
type LocalContent = {
  text: (parent: HTMLElement, text: string) => void;
  link: (reference: { target: string; label: string; image: boolean }) => Node;
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

// Render a small subset of parsed inline tokens. Never parse user HTML into
// a live DOM, including HTML or Markdown images inside a table or transclusion.
function inline(parent: HTMLElement, tokens: Token[], api: LocalContent) {
  let stack: { name: string; parent: HTMLElement; raw: string }[] | undefined;
  for (const token of tokens) {
    switch (token.type) {
      case "em":
      case "strong":
      case "del": {
        const mark = element(token.type);
        inline(mark, token.tokens ?? [], api);
        parent.append(mark);
        break;
      }
      case "codespan":
        parent.append(element("code", String(token.text)));
        break;
      case "br":
        parent.append(document.createElement("br"));
        break;
      case "image":
      case "link": {
        const target = String(token.href).split("|", 1)[0];
        parent.append(
          api.link({
            target,
            label: String(token.text) || target,
            image: token.type === "image",
          }),
        );
        break;
      }
      case "text":
        if (token.tokens) inline(parent, token.tokens, api);
        else api.text(parent, String(token.text));
        break;
      case "html": {
        const pair = inlineMark(token.raw);
        if (!pair) {
          parent.append(token.raw);
          break;
        }
        if (pair.closing) {
          if (stack?.at(-1)?.name === pair.name) parent = stack.pop()!.parent;
          else parent.append(token.raw);
        } else if (pair.mark === "br" || pair.mark === "wbr") {
          parent.append(document.createElement(pair.mark));
        } else if ((stack?.length ?? 0) < 32) {
          const node = document.createElement(pair.mark);
          if (pair.mark === "kbd" || pair.mark === "sub" || pair.mark === "sup")
            node.setAttribute("data-md-mark", "");
          (stack ??= []).push({ name: pair.name, parent, raw: token.raw });
          parent.append(node);
          parent = node;
        }
        break;
      }
      case "escape":
        parent.append(String(token.text));
        break;
      default:
        parent.append(token.raw);
    }
  }
  // A clipped excerpt can stop in the middle of a pair. Retain the
  // literal opener and its original children, including local links.
  while (stack?.length) {
    const top = stack.pop()!;
    const fragment = document.createDocumentFragment();
    fragment.append(top.raw);
    while (parent.firstChild) fragment.append(parent.firstChild);
    parent.replaceWith(fragment);
    parent = top.parent;
  }
}

export function localTable(source: string, api: LocalContent) {
  const token = documentTokens(source)[0];
  if (token?.type !== "table") throw Error("Invalid table");
  const data = token as Tokens.Table;
  const el = element("table");
  function row(cells: Tokens.TableCell[]) {
    const row = element("tr");
    for (const cell of cells) {
      const td = element(cell.header ? "th" : "td");
      if (cell.align) td.style.textAlign = cell.align;
      inline(td, cell.tokens, api);
      row.append(td);
    }
    return row;
  }
  const header = element("thead"),
    body = element("tbody");
  el.append(header, body);
  header.append(row(data.header));
  for (const cells of data.rows) body.append(row(cells));
  return el;
}

export function localExcerpt(text: string, api: LocalContent) {
  return localBlocks(text.slice(0, 4096), api, true);
}

export function localBlocks(text: string, api: LocalContent, excerpt = false) {
  const host = element("div");
  const parts = documentTokens(text);
  for (const part of excerpt ? parts.slice(0, 12) : parts) {
    if (part.type === "space") continue;
    if (part.type === "list") {
      const list = part as Tokens.List;
      const el = element(list.ordered ? "ol" : "ul");
      for (const item of excerpt ? list.items.slice(0, 8) : list.items) {
        const li = element("li");
        inline(li, item.tokens, api);
        el.append(li);
      }
      host.append(el);
    } else if (part.type === "code") host.append(element("pre", String(part.text)));
    else if (part.type === "heading" || part.type === "paragraph") {
      const el = element(part.type === "heading" ? "strong" : "p");
      inline(el, part.tokens ?? [], api);
      host.append(el);
    } else host.append(element("p", part.raw));
  }
  return host;
}
