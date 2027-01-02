import DOMPurify from "dompurify";
import { documentTokens, renderDocument } from "@workbench/markdown-reader/document";
import { fitTable } from "@workbench/markdown-editor/tables";
import "@workbench/markdown-editor/tables.css";
import type { NotesBackend } from "../vault/backend";
import type { Entry } from "../vault/types";
import { mime } from "../vault/note-files";
import type { Page } from "./catalog";

function clean(html: string) {
  // Templates keep images inert. Remove loading attributes before moving
  // anything to the live document. Resolve only through the vault below.
  const t = document.createElement("template");
  t.innerHTML = html;
  for (const img of t.content.querySelectorAll("img")) {
    img.setAttribute("data-file", img.getAttribute("src") ?? "");
  }
  for (const n of t.content.querySelectorAll("[src],[srcset]")) {
    n.removeAttribute("src");
    n.removeAttribute("srcset");
  }
  return DOMPurify.sanitize(t.innerHTML, {
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: [
      "p",
      "span",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "del",
      "a",
      "code",
      "pre",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "ul",
      "ol",
      "li",
      "blockquote",
      "hr",
      "img",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "sup",
      "sub",
      "kbd",
      "mark",
      "s",
      "details",
      "summary",
      "figure",
      "figcaption",
      "input",
    ],
    ALLOWED_ATTR: ["href", "alt", "data-file", "align", "start", "checked", "colspan", "rowspan"],
  });
}

function footnotes(text: string) {
  const defs = new Map<string, string>();
  if (!text.includes("[^")) return { text, defs };
  // Leave literal examples in fenced code alone. Only consume complete,
  // single-line definitions at the start of a paragraph.
  const body = documentTokens(text)
    .map((token) =>
      token.type === "paragraph" || token.type === "def"
        ? token.raw.replace(/^\[\^([^\]\s]+)\]:[ \t]+(.+)$/gm, (_, key, value) => {
            defs.set(key, value);
            return "";
          })
        : token.raw,
    )
    .join("");
  return { text: body, defs };
}

function annotate(dom: DocumentFragment, defs: Map<string, string>) {
  const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const numbers = new Map<string, number>();
  for (const node of nodes) {
    if (node.parentElement?.closest("code,pre,a,kbd")) continue;
    let at = 0;
    const fragment = document.createDocumentFragment();
    for (const match of node.data.matchAll(/\[\^([^\]\s]+)\]|(!?)\[\[([^[\]\r\n]+)\]\]/g)) {
      if (match[3]) {
        const [path, ...labels] = match[3].split("|");
        if (!path.trim() || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path.trim())) continue;
        const label = labels.join("|").trim() || path;
        const el = document.createElement(match[2] ? "img" : "a");
        if (el instanceof HTMLImageElement) {
          el.alt = label;
          el.dataset.file = path;
        } else {
          el.textContent = label;
          el.setAttribute("href", "#");
        }
        el.dataset.wiki = path;
        fragment.append(node.data.slice(at, match.index), el);
        at = match.index! + match[0].length;
        continue;
      }
      const key = match[1],
        value = defs.get(key);
      if (!value) continue;
      const num = numbers.get(key) ?? numbers.size + 1;
      numbers.set(key, num);
      const ref = document.createElement("button"),
        note = document.createElement("span"),
        label = document.createElement("b");
      ref.type = "button";
      ref.className = "guide-ref";
      ref.textContent = String(num);
      ref.setAttribute("aria-label", "Footnote " + num);
      note.className = "guide-margin";
      note.role = "note";
      label.textContent = String(num);
      const body = renderDocument(value, "article", clean);
      const line = body.querySelector("p");
      note.append(label, ...(line ? [...line.childNodes] : [value]));
      ref.onclick = () => {
        const show = note.classList.toggle("expanded");
        ref.setAttribute("aria-expanded", String(show));
      };
      fragment.append(node.data.slice(at, match.index), ref, note);
      at = match.index! + match[0].length;
    }
    if (at) {
      fragment.append(node.data.slice(at));
      node.replaceWith(fragment);
    }
  }
}

function loadImage(
  vault: NotesBackend,
  entry: Entry,
  img: HTMLImageElement,
  urls: Set<string>,
  signal: AbortSignal,
  changed: (() => boolean)[],
) {
  const path = img.getAttribute("data-file") ?? "";
  img.removeAttribute("data-file");
  const resolve = () =>
    vault.images.resolve(entry, path, img.dataset.wiki ? "wiki" : "markdown", (full, except) =>
      vault.byPath(full, except),
    );
  const id = resolve();
  const file = id ? vault.entries.get(id) : undefined;
  changed.push(() => resolve() !== id || (!!id && vault.entries.get(id) !== file));
  const missing = () => {
    img.replaceWith(document.createTextNode(img.alt || "Image unavailable"));
  };
  if (!file?.asset || file.deleted) return missing();
  img.dataset.loading = "true";
  img.onload = () => {
    delete img.dataset.loading;
    img.style.aspectRatio = "auto";
  };
  const frame = vault.images.size(file.id);
  if (frame) img.style.aspectRatio = frame.width + " / " + frame.height;
  img.decoding = "async";
  img.onerror = missing;
  void vault
    .read(file)
    .then((blob) => {
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob.slice(0, blob.size, mime(file.path)));
      urls.add(url);
      img.src = url;
    })
    .catch(missing);
}

export function renderPage(
  page: Pick<Page, "entry" | "source" | "offset">,
  vault: NotesBackend,
  signal: AbortSignal,
  invalidate: () => void,
) {
  const { text, defs } = footnotes(page.source.slice(page.offset));
  const dom = renderDocument(text, "article", clean);
  annotate(dom, defs);
  for (const field of dom.querySelectorAll("input")) {
    field.type = "checkbox";
    field.disabled = true;
  }
  for (const table of dom.querySelectorAll("table")) {
    const box = document.createElement("div");
    box.className = "md-table-scroll";
    table.before(box);
    box.append(table);
    fitTable(table, box);
  }
  const urls = new Set<string>();
  signal.addEventListener(
    "abort",
    () => {
      for (const url of urls) URL.revokeObjectURL(url);
    },
    { once: true },
  );
  const changed: (() => boolean)[] = [];
  for (const img of dom.querySelectorAll("img")) {
    if (img.parentElement?.localName === "p" && img.parentElement.childNodes.length === 1) {
      const fig = document.createElement("figure");
      img.parentElement.replaceWith(fig);
      fig.append(img);
      if (img.alt) {
        const caption = document.createElement("figcaption");
        caption.textContent = img.alt;
        fig.append(caption);
      }
    }
    loadImage(vault, page.entry, img, urls, signal, changed);
  }
  if (changed.length) {
    const stop = vault.subscribe(() => {
      if (changed.some((check) => check())) invalidate();
    });
    signal.addEventListener("abort", stop, { once: true });
  }
  return dom;
}
