import { isMap, isScalar, isSeq, parseDocument, type Scalar, type YAMLMap } from "yaml";

export type Property = {
  path: string[];
  value: string | number | boolean | string[] | null;
  editable: boolean;
};
export type Frontmatter = { from: number; to: number; fields: Property[] };

// Keep the parser off the document body, even for an unfinished header.
const limit = 32 * 1024;
const opening = /^\ufeff?---[ \t]*\r?\n/;
const closing = /^(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/m;

function inspect(text: string) {
  const offset = opening.exec(text.slice(0, limit))?.[0].length;
  if (!offset) return null;
  const end = closing.exec(text.slice(offset, limit + 2));
  if (!end) return null;
  const to = offset + end.index + end[0].length;
  if (to > limit) return null;
  const source = text.slice(offset, offset + end.index);
  const fields: Property[] = [];
  // Traverse syntax nodes only. Never construct JS objects from keys, expand
  // aliases, resolve application tags, or reserialize a user's entire header.
  function visit(map: YAMLMap, parent: string[]): boolean {
    if (map.anchor || map.tag || !map.items.length || parent.length > 12) return false;
    const seen = new Set<string>();
    for (const { key, value } of map.items) {
      if (
        !isScalar(key) ||
        key.anchor ||
        key.tag ||
        typeof key.value !== "string" ||
        !key.value ||
        key.value === "<<" ||
        seen.has(key.value) ||
        fields.length >= 128
      )
        return false;
      seen.add(key.value);
      const path = [...parent, key.value];
      if (isMap(value)) {
        if (!visit(value, path)) return false;
      } else if (isScalar(value)) {
        const v = value.value;
        if (value.anchor || value.tag || !value.range) return false;
        if (typeof v === "number") {
          if (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return false;
        } else if (v !== null && typeof v !== "string" && typeof v !== "boolean") return false;
        const raw = source.slice(value.range[0], value.range[1]);
        fields.push({
          path,
          value: v,
          // A text input strips CR/LF, including a quoted escape that
          // occupies one line of YAML but decodes to several lines of text.
          editable:
            !/[\r\n]/.test(raw) &&
            !(typeof v === "string" && /[\r\n]/.test(v)) &&
            !value.type?.startsWith("BLOCK"),
        });
      } else if (isSeq(value)) {
        if (value.anchor || value.tag || !value.range || value.items.length > 256) return false;
        const strings: string[] = [];
        let editable =
          !value.flow ||
          !value.comment ||
          !source.slice(value.range[0], value.range[1]).includes("#");
        for (const item of value.items) {
          if (
            !isScalar(item) ||
            item.tag ||
            item.anchor ||
            !item.range ||
            typeof item.value !== "string"
          )
            return false;
          strings.push(item.value);
          if (
            item.comment != null ||
            item.commentBefore != null ||
            /[\r\n]/.test(item.value) ||
            /[\r\n]/.test(source.slice(item.range[0], item.range[1]))
          )
            editable = false;
        }
        fields.push({ path, value: strings, editable });
      } else return false;
    }
    return true;
  }
  try {
    const doc = parseDocument(source, {
      prettyErrors: false,
      resolveKnownTags: false,
      uniqueKeys: false,
    });
    if (
      doc.errors.length ||
      doc.warnings.length ||
      !isMap(doc.contents) ||
      !visit(doc.contents, [])
    )
      return null;
    return { doc, offset, header: { from: 0, to, fields } };
  } catch {
    // Deeply nested imports and incomplete YAML stay editable as Markdown.
    return null;
  }
}

export function parseFrontmatter(text: string): Frontmatter | null {
  return inspect(text)?.header ?? null;
}

function encode(value: Property["value"], style?: Scalar["type"]) {
  if (typeof value !== "string") return String(value);
  if (style === "QUOTE_SINGLE" && !/[\r\n]/.test(value))
    return "'" + value.replaceAll("'", "''") + "'";
  if (
    style !== "QUOTE_DOUBLE" &&
    /^[\p{L}\p{N}_][\p{L}\p{M}\p{N} _./:-]*$/u.test(value) &&
    !/^(?:true|false|null)$/i.test(value) &&
    (!/^\d/.test(value) || /^\d{4}-\d\d-\d\d(?: |$)/.test(value)) &&
    !/:(?: |$)| $/.test(value)
  )
    return value;
  return JSON.stringify(value);
}

// Only return an edit if re-reading the patched header yields exactly the
// requested field and identical siblings. Re-read the current text on commit
// so offsets from an older revision cannot overwrite a different property.
export function propertyChange(
  text: string,
  path: string[],
  value: Property["value"],
  baseline?: Property,
) {
  const parsed = inspect(text);
  if (!parsed) return null;
  const { doc, offset, header } = parsed;
  const field = header.fields.find(
    (f) => f.path.length === path.length && path.every((k, i) => f.path[i] === k),
  );
  // React can still be showing the previous frame when a peer edit lands.
  if (baseline && JSON.stringify(field) !== JSON.stringify(baseline)) return null;
  if (!field?.editable || JSON.stringify(field.value) === JSON.stringify(value)) return null;
  const node = doc.getIn(path, true);
  if ((!isScalar(node) && !isSeq(node)) || !node.range) return null;
  const from = offset + node.range[0];
  let to = offset + node.range[1],
    insert: string;
  if (isScalar(node) && !Array.isArray(value)) {
    insert = encode(value, node.type);
    if (from === to) {
      if (text[from - 1] === ":") insert = " " + insert;
      if (text[to] === "#") insert += " ";
    }
  } else if (isSeq(node) && Array.isArray(value)) {
    const items = value.map((v, i) => {
      const item = node.items[i];
      if (isScalar(item) && item.value === v && item.range)
        return text.slice(offset + item.range[0], offset + item.range[1]);
      return encode(v, isScalar(item) ? item.type : undefined);
    });
    if (node.flow) {
      insert = "[" + items.join(", ") + "]";
    } else {
      const last = node.items.at(-1);
      if (!isScalar(last) || !last.range) return null;
      to = offset + last.range[1];
      const indent = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
      if (!/^ *$/.test(indent)) return null;
      const newline = text[from - 2 - indent.length] === "\r" ? "\r\n" : "\n";
      insert = items.length ? "- " + items.join(newline + indent + "- ") : "[]";
      if (!items.length && !indent) insert = "  []";
    }
  } else return null;
  const next = parseFrontmatter(text.slice(0, from) + insert + text.slice(to, header.to));
  const expected = header.fields.map((f) => [f.path, f === field ? value : f.value]);
  if (
    !next ||
    JSON.stringify(next.fields.map((f) => [f.path, f.value])) !== JSON.stringify(expected)
  )
    return null;
  return { from, to, insert };
}
