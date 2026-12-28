import { renderWords, wordsRoot } from "@workbench/markdown-words";
import type { Element, ElementContent, Root, RootContent } from "hast";
import { toHtml } from "hast-util-to-html";
import type { RenderedCard } from "./model";

// Pierre Words parses a card, in WebAssembly, into the markup that remark
// wrote (packages/markdown-words). Cards keep `$…$` inline math: imported and
// existing cards use it, as Markdown files do in Med. Raw HTML never
// renders: Words leaves it out, as remark-rehype did.

/** Longer sources show as plain code, so that one card cannot stall review. */
const MAX_HIGHLIGHT = 100_000;

const textOf = (node: RootContent | ElementContent): string =>
  node.type === "text" ? node.value : "children" in node ? node.children.map(textOf).join("") : "";

const classesOf = (node: Element) => {
  const value = node.properties.className;
  return Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
};

type Highlights = typeof import("./highlight");
type Katex = (typeof import("katex"))["default"];
let highlights: Promise<Highlights> | undefined;
let katex: Promise<{ default: Katex }> | undefined;

/** A failed chunk load is tried again by the next card that needs it. */
function retry<T>(loading: Promise<T>, forget: () => void) {
  return loading.catch((error) => {
    forget();
    throw error;
  });
}

// A formula's KaTeX HTML, kept by its TeX: cloze siblings and a deck's
// cards repeat the same formulas.
const FORMULAS = 256;
const formulas = new Map<string, string>();
/** Where a formula's HTML goes in the card's HTML. */
const SLOT = /<card-math data-slot="(\d+)"><\/card-math>/g;

/** KaTeX's HTML for a formula, with rehype-katex's options and fallbacks. */
function formula(render: Katex, tex: string, displayMode: boolean) {
  const key = `${displayMode ? "display" : "inline"}:${tex}`;
  let html = formulas.get(key);
  if (html !== undefined) return html;
  try {
    html = render.renderToString(tex, {
      strict: "ignore",
      displayMode,
      throwOnError: true,
    });
  } catch (error) {
    try {
      html = render.renderToString(tex, {
        strict: "ignore",
        displayMode,
        throwOnError: false,
      });
    } catch {
      html = toHtml({
        type: "element",
        tagName: "span",
        properties: {
          className: ["katex-error"],
          style: "color:#cc0000",
          title: String(error),
        },
        children: [{ type: "text", value: tex }],
      });
    }
  }
  if (formulas.size >= FORMULAS) formulas.delete(formulas.keys().next().value!);
  formulas.set(key, html);
  return html;
}

/** Renders one card side. `base` resolves relative image URLs (the page's URL). */
export async function renderCardMarkdown(text: string, base: string): Promise<RenderedCard> {
  const tree: Root = wordsRoot(renderWords(text, { singleDollarMath: true, sourceLines: false }));
  const images = new Set<string>();
  const diagrams: string[] = [];
  const code: { element: Element; language: string; source: string }[] = [];
  const math: { tex: string; displayMode: boolean }[] = [];

  /** A formula's place, which its KaTeX takes once the card is HTML. */
  function slot(tex: string, displayMode: boolean): Element {
    math.push({ tex, displayMode });
    return {
      type: "element",
      tagName: "card-math",
      properties: { dataSlot: math.length - 1 },
      children: [],
    };
  }

  function visit(node: Element, parent: Root | Element, index: number) {
    const classes = classesOf(node);
    if (classes.includes("math-inline") || classes.includes("math-display")) {
      parent.children[index] = slot(textOf(node), classes.includes("math-display"));
      return;
    }
    if (node.tagName === "img") {
      const raw = String(node.properties.src ?? "");
      let source: string | undefined;
      try {
        source = new URL(raw, base).href;
      } catch {
        /* Keep the source as written. */
      }
      if (source && /^https?:/.test(source)) {
        images.add(source);
        // Do not start a browser download before IndexedDB has been checked.
        node.properties.dataCacheSrc = source;
        delete node.properties.src;
        delete node.properties.srcSet;
      }
      node.properties.decoding = "async";
    }
    if (node.tagName === "a") {
      const href = String(node.properties.href ?? "");
      // A link opens beside the app, which keeps the review where it is.
      // Other schemes (javascript:, data:) and paths stay inert text.
      if (/^(https?:|mailto:)/i.test(href)) {
        node.properties.target = "_blank";
        node.properties.rel = ["noopener", "noreferrer"];
      } else if (!href.startsWith("#")) delete node.properties.href;
    }
    if (node.tagName === "table") {
      // A wide table scrolls inside the card instead of widening it.
      parent.children[index] = {
        type: "element",
        tagName: "div",
        properties: { className: ["card-table"] },
        children: [node],
      };
    }
    if (node.tagName === "pre") {
      const inner = node.children[0];
      if (inner?.type === "element" && inner.tagName === "code") {
        // A $$ block or a ```math fence: KaTeX's display takes the <pre>.
        const kinds = classesOf(inner);
        if (kinds.includes("math-display") || kinds.includes("language-math")) {
          parent.children[index] = slot(textOf(inner), true);
          return;
        }
        const language =
          kinds
            .find((name) => name.startsWith("language-"))
            ?.slice("language-".length)
            .toLowerCase() ?? "";
        const source = textOf(inner).replace(/\n$/, "");
        if (language) node.properties.dataLanguage = language;
        if (language === "mermaid") {
          node.properties.dataMermaid = "true";
          diagrams.push(source);
        } else if (language && source.length <= MAX_HIGHLIGHT)
          code.push({ element: inner, language, source });
        return;
      }
    }
    node.children.forEach((child, childIndex) => {
      if (child.type === "element") visit(child, node, childIndex);
    });
    // Only a picture on its own gets a frame. Keep images in prose, links,
    // lists and tables inline, including small symbols beside an equation.
    const only = node.children[0];
    if (
      parent.type === "root" &&
      node.tagName === "p" &&
      node.children.length === 1 &&
      only?.type === "element" &&
      only.tagName === "img" &&
      only.properties.dataCacheSrc
    ) {
      node.tagName = "button";
      node.properties = {
        type: "button",
        className: ["card-image"],
        disabled: true,
        ariaLabel: "Loading image",
      };
    }
  }
  tree.children.forEach((child, index) => {
    if (child.type === "element") visit(child, tree, index);
  });

  if (code.length) {
    const { highlightLines } = await (highlights ??= retry(
      import("./highlight"),
      () => (highlights = undefined),
    ));
    for (const block of code) {
      const lines = highlightLines(block.source, block.language);
      if (!lines) continue;
      block.element.properties.className = [...classesOf(block.element), "card-code"];
      block.element.children = lines.flatMap((line, index) => [
        ...(index ? [{ type: "text" as const, value: "\n" }] : []),
        ...line.map((token): ElementContent => ({
          type: "element",
          tagName: "span",
          properties: { style: token.style },
          children: [{ type: "text", value: token.content }],
        })),
      ]);
    }
  }
  // A line between blocks, as remark-rehype wrote.
  tree.children = tree.children.flatMap((child, index) =>
    index ? [{ type: "text", value: "\n" }, child] : [child],
  );
  let html = toHtml(tree);
  if (math.length) {
    const { default: render } = await (katex ??= retry(import("katex"), () => (katex = undefined)));
    const rendered = math.map(({ tex, displayMode }) => formula(render, tex, displayMode));
    html = html.replace(SLOT, (_, at: string) => rendered[Number(at)]!);
  }
  return { html, images: [...images], diagrams, math: math.length > 0 };
}
