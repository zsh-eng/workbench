import { fitTable } from "@workbench/markdown-editor/tables";
import "@workbench/markdown-editor/tables.css";
import "@workbench/markdown-reader/marks.css";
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

function content(api: LiveApi) {
  return {
    text(parent: HTMLElement, text: string) {
      let index = 0;
      for (const ref of wikiTokens(text)) {
        parent.append(text.slice(index, ref.from), localButton(api, ref));
        index = ref.to;
      }
      parent.append(text.slice(index));
    },
    link(ref: Omit<Reference, "syntax">) {
      return localButton(api, { ...ref, syntax: "markdown" });
    },
  };
}

export async function table(host: HTMLElement, source: string, api: LiveApi) {
  const { localTable } = await import("@workbench/markdown-reader/local");
  const el = localTable(source, content(api));
  el.className = "dm-table";
  host.replaceChildren(el);
  fitTable(el, host);
}

export async function disclosure(text: string, api: LiveApi) {
  const { localBlocks } = await import("@workbench/markdown-reader/local");
  return localBlocks(text, content(api));
}

export async function noteExcerpt(text: string, api: LiveApi) {
  const { localExcerpt } = await import("@workbench/markdown-reader/local");
  const host = localExcerpt(text, content(api));
  host.className = "dm-excerpt";
  return host;
}
