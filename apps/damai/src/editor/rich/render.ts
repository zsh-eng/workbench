import type { Token, Tokens } from "marked";
import { fitTable } from "@workbench/markdown-editor/tables";
import "@workbench/markdown-editor/tables.css";
import { canFollow, wikiTokens, type Reference } from "./links";
import type { LiveApi } from "../live";

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
const symbols = {
  code: "m7 6-6 6 6 6 M17 6l6 6-6 6 M14 4l-4 16",
  copy: "M9 9h12v12H9z M15 6V3H3v12h3",
  check: "m4 12 5 5 11-11",
  file: "M6 3h8l5 5v13H6z M14 3v6h5 M9 13h7 M9 17h5",
  open: "M9 5H4v15h15v-5 M13 4h7v7 M20 4 10 14",
  note: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M8.5 3v18 M12 8h4 M12 12h2.5",
  tip: "M9 17c0-3-4-3-4-8a7 7 0 0 1 14 0c0 5-4 5-4 8z M10 21h4",
  warn: "M10.25 4.35a2 2 0 0 1 3.5 0l8 13.15A2 2 0 0 1 20 20.5H4a2 2 0 0 1-1.75-3Z M12 9v4.3 M12 16.75v.05",
  danger: "M21.25 12a9.25 9.25 0 1 1-18.5 0 9.25 9.25 0 1 1 18.5 0 M12 7.25v5.5 M12 16.6v.1",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5 M12 7v.5",
  question:
    "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9.5 9a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2 M12 16v.4",
};
export type SymbolName = keyof typeof symbols;
export function icon(name: SymbolName) {
  const ns = "http://www.w3.org/2000/svg",
    el = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("width", "16");
  el.setAttribute("height", "16");
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("fill", "none");
  el.setAttribute("stroke", "currentColor");
  el.setAttribute("stroke-width", "1.8");
  el.setAttribute("stroke-linejoin", "round");
  el.setAttribute("stroke-linecap", "round");
  path.setAttribute("d", symbols[name]);
  el.append(path);
  return el;
}

export function action(label: string, graphic: SymbolName, run: (event: MouseEvent) => void) {
  const button = element("button", "dm-action");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(graphic));
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = (e) => {
    e.stopPropagation();
    run(e);
  };
  return button;
}

export async function formula(host: HTMLElement, tex: string, display: boolean) {
  const [{ default: katex }] = await Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ]);
  katex.render(tex, host, {
    displayMode: display,
    trust: false,
    throwOnError: true,
    maxExpand: 500,
    maxSize: 8,
    strict: "ignore",
  });
}

function localButton(api: LiveApi, ref: Reference) {
  if (!canFollow(ref.target, ref.image)) return document.createTextNode(ref.label);
  const button = element("button", "dm-local-link", ref.label);
  button.type = "button";
  button.title = ref.target;
  button.onclick = (e) => {
    e.stopPropagation();
    api.follow(ref.target, ref.syntax, Boolean(e.metaKey || e.ctrlKey));
  };
  return button;
}

// Render a small subset of parsed inline tokens. Never parse user HTML into
// a live DOM, including HTML or Markdown images inside a table or transclusion.
function inline(parent: HTMLElement, tokens: Token[], api: LiveApi) {
  function plain(text: string) {
    let index = 0;
    for (const ref of wikiTokens(text)) {
      parent.append(text.slice(index, ref.from), localButton(api, ref));
      index = ref.to;
    }
    parent.append(text.slice(index));
  }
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
        parent.append(element("code", "dm-code", String(token.text)));
        break;
      case "br":
        parent.append(document.createElement("br"));
        break;
      case "image":
      case "link": {
        const target = String(token.href).split("|", 1)[0];
        parent.append(
          localButton(api, {
            target,
            label: String(token.text) || target,
            image: token.type === "image",
            syntax: "markdown",
          }),
        );
        break;
      }
      case "text":
        if (token.tokens) inline(parent, token.tokens, api);
        else plain(String(token.text));
        break;
      case "escape":
        parent.append(String(token.text));
        break;
      default:
        parent.append(token.raw);
    }
  }
}

export async function table(host: HTMLElement, source: string, api: LiveApi) {
  const { marked } = await import("marked");
  const token = marked.lexer(source, { gfm: true })[0];
  if (token?.type !== "table") throw Error("Invalid table");
  const data = token as Tokens.Table;
  const el = element("table", "dm-table");
  const lines = source.split("\n");
  let offset = 0;
  function row(cells: Tokens.TableCell[], number: number) {
    const row = element("tr"),
      line = lines[number] ?? "";
    const starts = [...line.matchAll(/(?<!\\)\|[ \t]*/g)].map((m) => m.index + m[0].length);
    if (!line.trimStart().startsWith("|")) starts.unshift(0);
    for (const [i, cell] of cells.entries()) {
      const td = element(cell.header ? "th" : "td");
      td.dataset.offset = String(offset + (starts[i] ?? 0));
      if (cell.align) td.style.textAlign = cell.align;
      inline(td, cell.tokens, api);
      row.append(td);
    }
    offset += line.length + 1;
    return row;
  }
  const header = element("thead"),
    body = element("tbody");
  el.append(header, body);
  header.append(row(data.header, 0));
  offset += (lines[1]?.length ?? 0) + 1;
  for (const [i, cells] of data.rows.entries()) body.append(row(cells, i + 2));
  host.replaceChildren(el);
  fitTable(el, host);
}

export async function noteExcerpt(text: string, api: LiveApi) {
  const { marked } = await import("marked");
  const host = element("div", "dm-excerpt");
  const parts = marked.lexer(text.slice(0, 4096), { gfm: true });
  for (const part of parts.slice(0, 12)) {
    if (part.type === "space") continue;
    if (part.type === "list") {
      const list = part as Tokens.List;
      const el = element(list.ordered ? "ol" : "ul");
      for (const item of list.items.slice(0, 8)) {
        const li = element("li");
        inline(li, item.tokens, api);
        el.append(li);
      }
      host.append(el);
    } else if (part.type === "code") host.append(element("pre", "", String(part.text)));
    else if (part.type === "heading" || part.type === "paragraph") {
      const el = element(part.type === "heading" ? "strong" : "p");
      inline(el, part.tokens ?? [], api);
      host.append(el);
    } else host.append(element("p", "", part.raw));
  }
  return host;
}
