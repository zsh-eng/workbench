import { parseFrontmatter } from "../editor/frontmatter";
import { displayName } from "../vault/records";
import type { Entry } from "../vault/types";

function day(value: unknown) {
  if (typeof value !== "string") return;
  const date = value.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/)?.[1];
  if (!date) return;
  const d = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) return;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function pageInfo(path: string, source: string) {
  const fm = parseFrontmatter(source);
  const fields = new Map(
    fm?.fields.filter((f) => f.path.length === 1).map((f) => [f.path[0], f.value]),
  );
  const title = fields.get("title"),
    order = fields.get("order");
  const start = fm?.to ?? 0;
  const heading = source.slice(start, start + 2048).match(/^\s*#\s+([^\r\n]+)(?:\r?\n|$)/);
  const headingTitle = heading?.[1].trim();
  const name = (typeof title === "string" && title.trim()) || headingTitle || displayName(path);
  const offset = start + (heading && name === headingTitle ? heading[0].length : 0);
  const created = day(fields.get("created")),
    updated = day(fields.get("updated"));
  return {
    title: name,
    offset,
    created,
    updated: updated === created ? undefined : updated,
    order: typeof order === "number" ? order : Infinity,
  };
}

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
// Vault revisions can be unrelated to this guide. Reuse parsed metadata
// for committed, immutable entries without retaining superseded documents.
const info = new WeakMap<Entry, ReturnType<typeof pageInfo>>();
function metadata(entry: Entry, source: string) {
  if (source !== entry.text) return pageInfo(entry.path, source);
  const hit = info.get(entry);
  if (hit) return hit;
  const result = pageInfo(entry.path, source);
  info.set(entry, result);
  return result;
}
export function catalog(root: string, entries: Iterable<Entry>, read: (entry: Entry) => string) {
  const pages = [];
  for (const e of entries) {
    if (
      e.deleted ||
      e.kind !== "note" ||
      !e.path.startsWith(root + "/") ||
      !/\.(md|markdown)$/i.test(e.path)
    )
      continue;
    const parts = e.path.slice(root.length + 1).split("/");
    if (parts.length > 2) continue;
    const source = read(e);
    pages.push({
      entry: e,
      group: parts.length === 2 ? parts[0] : "",
      index: /^index\.(?:md|markdown)$/i.test(parts.at(-1)!),
      source,
      ...metadata(e, source),
    });
  }
  return pages.sort(
    (a, b) =>
      compare.compare(a.group, b.group) ||
      Number(b.index) - Number(a.index) ||
      a.order - b.order ||
      compare.compare(a.title, b.title) ||
      a.entry.path.localeCompare(b.entry.path),
  );
}
export type Page = ReturnType<typeof catalog>[number];
