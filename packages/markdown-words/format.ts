import type { Element, ElementContent, Properties, Root, RootContent } from "hast";
import { Parser } from "htmlparser2";
import { htmlOf, isHtml } from "./raw-html";

// Words leaves HTML inert. Recover familiar formatting by constructing
// new HAST nodes. No raw fragments or arbitrary attributes reach an app.
const marks = new Map([
  ["b", "strong"],
  ["strong", "strong"],
  ["i", "em"],
  ["em", "em"],
  ["del", "del"],
  ["s", "del"],
  ["kbd", "kbd"],
  ["sup", "sup"],
  ["sub", "sub"],
  ["code", "code"],
  ["br", "br"],
  ["wbr", "wbr"],
]);
const element = (
  tagName: string,
  children: ElementContent[] = [],
  properties: Properties = {},
): Element => ({ type: "element", tagName, properties, children });

function cell(name: string, { align, scope, colspan, rowspan }: Record<string, string>) {
  const props: Properties = {};
  if (align && /^(left|center|right)$/i.test(align)) props.align = align.toLowerCase();
  if (scope && /^(row|col|rowgroup|colgroup)$/i.test(scope)) props.scope = scope.toLowerCase();
  if (colspan && /^[1-9]\d{0,2}$/.test(colspan)) props.colSpan = Number(colspan);
  if (rowspan && /^(0|[1-9]\d{0,2})$/.test(rowspan)) props.rowSpan = Number(rowspan);
  return element(name, [], props);
}
/** Convert one complete, standalone block into the same elements as
 * Markdown. htmlparser2 never creates a browser document or loads URLs.
 * Build only the permitted nodes, discarding all untrusted attributes. */
export function htmlBlock(source: string, position: Element["position"]): Element | undefined {
  const kind = /^\s*<(table|p)[\s>]/i.exec(source)?.[1]?.toLowerCase();
  if (!kind || !(kind === "table" ? /<\/table\s*>\s*$/i : /<\/p\s*>\s*$/i).test(source)) return;
  let root: Element | undefined,
    invalid = false;
  // A missing entry hides a subtree. Transparent text containers keep
  // the parent's entry. Only cells, captions and prose can hold words.
  const stack: (Element | undefined)[] = [];
  new Parser({
    onopentag(name, attrs) {
      const parent = stack.at(-1);
      let next: Element | undefined;
      if (!stack.length) {
        if (root || name !== kind) invalid = true;
        else next = root = element(name);
      } else if (parent && stack.length < 36) {
        const tag = parent.tagName;
        if (tag === "table") {
          if (["thead", "tbody", "tfoot", "caption", "tr"].includes(name)) next = element(name);
        } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
          if (name === "tr") next = element("tr");
        } else if (tag === "tr") {
          if (name === "th" || name === "td") next = cell(name, attrs);
        } else {
          const mark = marks.get(name);
          if (mark) next = element(mark);
          else if (["span", "a", "p", "div", "small", "abbr"].includes(name)) {
            if ((name === "p" || name === "div") && parent.children.length)
              parent.children.push(element("br"));
            next = parent;
          }
        }
        if (next && next !== parent) parent.children.push(next);
      }
      stack.push(next);
    },
    ontext(data) {
      const p = stack.at(-1);
      if (!stack.length && data.trim()) invalid = true;
      if (p && !["table", "thead", "tbody", "tfoot", "tr"].includes(p.tagName)) {
        const tail = p.children.at(-1);
        if (tail?.type === "text") tail.value += data;
        else p.children.push({ type: "text", value: data });
      }
    },
    onclosetag() {
      stack.pop();
    },
  }).end(source);
  if (invalid || !root) return;
  if (root.tagName === "p") return root.children.length ? { ...root, position } : undefined;
  // Supply a body for bare rows so React and the browser see the same
  // tree. A row span cannot cross the border between head and body.
  const parts: Element[] = [];
  let body: Element | undefined;
  for (const node of root.children) {
    if (node.type !== "element" || !node.children.length) continue;
    if (node.tagName !== "tr") {
      body = undefined;
      parts.push(node);
      continue;
    }
    if (
      !body &&
      node.children.length &&
      node.children.every(
        (c) =>
          c.type === "element" &&
          c.tagName === "th" &&
          (c.properties.rowSpan === undefined || c.properties.rowSpan === 1),
      ) &&
      !parts.some((p) => p.tagName !== "caption")
    ) {
      parts.push(element("thead", [node]));
      continue;
    }
    if (!body) {
      body = element("tbody");
      parts.push(body);
    }
    body.children.push(node);
  }
  if (!parts.length) return;
  return { ...element("table", parts), position };
}

/** Opt in before rawHtml(). A Markdown parser already separated inline
 * tags from surrounding text, links, code and emphasis. Pair only exact
 * formatting tokens within a block, preserving those original nodes. */
export function formatWords(root: Root, images = false) {
  function visit(parent: Element | Root) {
    const children = parent.children;
    for (const child of children) if (child.type === "element" && !isHtml(child)) visit(child);
    if (!children.some(isHtml)) return;
    const result: RootContent[] = [];
    const open: { name: string; at: number }[] = [];
    for (const child of children) {
      if (!isHtml(child)) {
        result.push(child);
        continue;
      }
      const html = htmlOf(child);
      // A pull request can use a comparison grid of screenshots. Keep
      // those with their captions for the description's image handler.
      const block =
        child.position && !(images && /<img\b/i.test(html)) && htmlBlock(html, child.position);
      if (block) {
        result.push(block);
        continue;
      }
      const tag = /^<(\/?)([a-z]+)\s*\/?>$/i.exec(html);
      const name = tag?.[2]?.toLowerCase() ?? "";
      const mark = marks.get(name);
      if (!mark) {
        result.push(child);
      } else if (tag?.[1]) {
        const last = open.at(-1);
        if (last?.name === name) {
          open.pop();
          const inside = result.splice(last.at) as ElementContent[];
          result.push(element(mark, inside));
        }
      } else if (mark === "br" || mark === "wbr") {
        result.push(element(mark));
      } else if (open.length < 32) open.push({ name, at: result.length });
    }
    parent.children = result as typeof parent.children;
  }
  visit(root);
}
