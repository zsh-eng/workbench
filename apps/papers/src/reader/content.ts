import "@workbench/markdown-reader/marks.css";
import DOMPurify from "dompurify";
import { proseBlocks, pdfParagraphs, textParagraphs, markdownParagraphs } from "./paragraphs";
import { renderDocument } from "@workbench/markdown-reader/document";
import { articleRef, version, type Edition } from "../model";
import { prepareTable } from "./tables";
import { prepareFigures } from "./figures";
import { figureBox, pageSections, readProjection } from "../projection";
import type { Library } from "../library";
import { external } from "../ui";

export function clean(
  value: string,
  images: Map<string, string>,
  snapshot: boolean,
  note = false,
  projected = false,
) {
  const template = document.createElement("template");
  const local = new Map<string, string>();
  template.innerHTML = value;
  // Old Papers projections include both visual HTML and MathML for a
  // formula. Rebuild once from the embedded TeX, never reuse imported CSS.
  for (const node of template.content.querySelectorAll(".katex")) {
    const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (!tex) continue;
    const display = node.closest(".katex-display");
    (display ?? node).replaceWith(
      document.createTextNode((display ? "\\[" : "\\(") + tex + (display ? "\\]" : "\\)")),
    );
  }
  // A template is inert. Remove every fetch-capable attribute before allowing
  // the page, or the sanitizer's parser, to see the tree in a live document.
  for (const el of template.content.querySelectorAll("*")) {
    if (el.localName === "img") {
      const src = el.getAttribute("src") ?? "";
      const key = src.replace(/^\.?\/?figures\//, "");
      const attachment = note
        ? (el.getAttribute("data-attachment-key") ?? key.replace(/^papers-image:/, ""))
        : key;
      el.removeAttribute("data-figure");
      if (images.has(attachment)) el.setAttribute("data-figure", attachment);
      else if (
        src.length < 150 &&
        ((note && /^papers-(?:clip|image):/.test(src)) || (projected && figureBox(src)))
      ) {
        // No custom URL protocols enter the sanitized DOM as fetchable
        // attributes. Only the local figure renderer interprets the locator.
        const id = "local-" + local.size;
        local.set(id, src);
        el.setAttribute("data-figure", id);
      }
    }
    if (note && el.localName === "input" && el.getAttribute("type") === "checkbox") {
      const span = template.ownerDocument.createElement("span");
      span.setAttribute("data-task", el.hasAttribute("checked") ? "done" : "todo");
      span.textContent = el.hasAttribute("checked") ? "☑" : "☐";
      el.replaceWith(span);
      continue;
    }
    if (note && el.localName === "code" && el.classList.contains("language-mermaid"))
      el.setAttribute("data-diagram", "mermaid");
    if (
      el.hasAttribute("align") &&
      (!el.matches("td,th") || !/^(left|right|center)$/i.test(el.getAttribute("align")!))
    )
      el.removeAttribute("align");
    if (
      el.hasAttribute("scope") &&
      (!el.matches("th") || !/^(row|col|rowgroup|colgroup)$/.test(el.getAttribute("scope")!))
    )
      el.removeAttribute("scope");
    for (const attr of [...el.attributes])
      if (
        !(note && ["data-diagram", "data-formula"].includes(attr.name)) &&
        ![
          "href",
          "alt",
          "align",
          "scope",
          "title",
          "colspan",
          "rowspan",
          "data-figure",
          "id",
        ].includes(attr.name)
      )
        el.removeAttribute(attr.name);
  }
  const article = snapshot ? template.content.querySelector("article,main") : null;
  const valueToClean =
    article && article.textContent.length > 400 ? article.innerHTML : template.innerHTML;
  const dom = DOMPurify.sanitize(valueToClean, {
    ALLOWED_TAGS: [
      "article",
      "section",
      "header",
      "footer",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "div",
      "p",
      "span",
      "br",
      "b",
      "strong",
      "em",
      "i",
      "u",
      "del",
      "sup",
      "sub",
      "small",
      "code",
      "pre",
      "a",
      "blockquote",
      "ul",
      "ol",
      "li",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "caption",
      "figure",
      "figcaption",
      "img",
      "hr",
      "dl",
      "dt",
      "dd",
      "aside",
      "cite",
      "q",
      "kbd",
      "samp",
    ],
    ALLOWED_ATTR: [
      "alt",
      "title",
      "href",
      "align",
      "scope",
      "colspan",
      "rowspan",
      "data-figure",
      "id",
      ...(note ? ["data-task", "data-diagram", "data-formula"] : []),
    ],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  dom.querySelectorAll("[id]").forEach((el) => {
    el.id = "source-" + el.id;
  });
  dom.querySelectorAll("img").forEach((el) => {
    const src = images.get(el.dataset.figure ?? "");
    if (src) {
      el.src = src;
      el.decoding = "async";
    } else if (el.dataset.figure && local.has(el.dataset.figure)) {
      el.dataset.figure = local.get(el.dataset.figure)!;
      el.alt ||= el.dataset.figure.startsWith("papers-clip:") ? "PDF selection" : "Image";
    } else if (el.alt) el.replaceWith(document.createTextNode(el.alt));
    else el.remove();
  });
  dom.querySelectorAll("a").forEach((el) => {
    const href = el.getAttribute("href");
    el.removeAttribute("href");
    if (note && href && /^#\/paper\/[\w.:-]+(?:\?(?:note|mark|edition)=[\w.:-]+)?$/.test(href))
      el.href = href;
    else if (href?.startsWith("#")) el.dataset.dest = "source-" + href.slice(1);
    else {
      const url = external(href ?? undefined);
      if (url) {
        el.href = url;
        el.target = "_blank";
        el.rel = "noopener noreferrer";
      }
    }
  });
  for (const table of dom.querySelectorAll("table")) prepareTable(table);
  return dom;
}
function typeset(section: HTMLElement, blocks: string[]) {
  for (const value of blocks)
    for (const { tag, text } of proseBlocks(value)) {
      const node = document.createElement(tag);
      node.textContent = text;
      section.append(node);
    }
}
export async function articleContent(
  library: Library,
  e: Edition,
  signal: AbortSignal,
  urls: string[],
  progress: (s: string) => void,
) {
  const body = document.createElement("div");
  const preferred = articleRef(e);
  const markdown = !!preferred && preferred !== e.text && preferred !== e.html;
  const images = new Map<string, string>();
  if (preferred) {
    const text = await (await library.file(preferred)).text();
    signal.throwIfAborted();
    if (preferred === e.text) {
      const pages = text.split("\f");
      pages.forEach((page, i) => {
        const section = document.createElement("section");
        if (pages.length > 1) section.dataset.page = String(i + 1);
        typeset(section, textParagraphs(page));
        body.append(section);
      });
    } else {
      for (const f of version(e) ? [] : (e.images ?? [])) {
        const blob = await library.file(f);
        signal.throwIfAborted();
        const src = URL.createObjectURL(blob);
        urls.push(src);
        images.set(f.name, src);
      }
      const header = markdown && readProjection(text);
      if (header) {
        pageSections(text, header).forEach((part, i) => {
          const section = document.createElement("section");
          section.dataset.page = String(i + 1);
          const bound =
            !!e.pdf && e.pdf.id === header.source && (!e.pageCount || e.pageCount === header.pages);
          // A validated crop occupies its own line. Give it a block of
          // its own, even if its caption starts on the very next line.
          const blocks = part.replace(
            /^[ \t]*(!\[[^\]\n]+\]\(papers-figure:[\d,]+\))[ \t]*\r?$/gm,
            "\n\n$1\n\n",
          );
          section.append(
            renderDocument(blocks, "article", (value) => clean(value, images, false, false, bound)),
          );
          if (bound) prepareFigures(section, header, i);
          body.append(section);
        });
      } else {
        body.append(
          renderDocument(text, markdown ? "article" : "html", (value) =>
            clean(
              value,
              images,
              preferred === e.html &&
                (e.projection === "Zotero snapshot" || e.projection === "Recovered web page"),
            ),
          ),
        );
      }
    }
  } else if (e.pdf) {
    const file = await library.file(e.pdf);
    const { openPDF } = await import("./pdf");
    signal.throwIfAborted();
    const task = openPDF(new Uint8Array(await file.arrayBuffer()), "text");
    try {
      const pdf = await task.promise;
      for (let n = 1; n <= pdf.numPages; n++) {
        signal.throwIfAborted();
        if (n % 8 === 1) progress("Reading page " + n + " of " + pdf.numPages + "…");
        const page = await pdf.getPage(n);
        const { items } = await page.getTextContent();
        const section = document.createElement("section");
        section.dataset.page = String(n);
        typeset(section, pdfParagraphs(items));
        body.append(section);
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
  }
  if (!body.textContent.trim() && !body.querySelector("img"))
    throw Error(
      e.pdf
        ? "This PDF has no selectable text. Use area highlights in the PDF or attach Markdown in Details."
        : "No readable text was found. Attach Markdown in Details.",
    );
  if (
    preferred &&
    preferred !== e.text &&
    /\\\(|\\\[|\$\$|\$[^\s$][^$\n]{0,120}\$/.test(body.textContent)
  ) {
    const [{ default: render }] = await Promise.all([
      import("katex/contrib/auto-render"),
      import("katex/dist/katex.min.css"),
    ]);
    render(body, {
      throwOnError: false,
      trust: false,
      maxExpand: 500,
      maxSize: 8,
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "\\(", right: "\\)", display: false },
        ...(markdown ? [{ left: "$", right: "$", display: false }] : []),
      ],
    });
  }
  if (markdown) markdownParagraphs(body);
  // Keep the source order and text offsets intact. Affiliation blocks are
  // available in one click without repeating them above the abstract.
  if (markdown || e.projection === "Papers") {
    const first = body.querySelector("section[data-page='1']") ?? body;
    const heading = Array.from(first.children)
      .slice(0, 18)
      .find((el) => /^h[1-5]$/i.test(el.localName) && /^abstract$/i.test(el.textContent.trim()));
    if (heading && heading.previousElementSibling) {
      const front = document.createElement("details");
      const label = document.createElement("summary");
      label.setAttribute("aria-label", "Author information");
      front.className = "affiliations";
      front.append(label);
      while (first.firstChild && first.firstChild !== heading) front.append(first.firstChild);
      first.prepend(front);
      heading.classList.add("abstract-heading");
    }
  }
  return body;
}
