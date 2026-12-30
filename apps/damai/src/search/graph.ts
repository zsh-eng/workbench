import { basename, destination, external, stem } from "./links";
import type { LinkHit, NoteLink, NoteMetadata, Resolution } from "./types";

interface Node {
  id: string;
  path: string;
  links: NoteLink[];
  metadata: NoteMetadata;
}

type Lookup = Map<string, Set<Node>>;
const key = (name: string) => name.normalize("NFC").toLowerCase();
function bind(map: Lookup, name: string, node: Node, add: boolean) {
  const k = key(name);
  let set = map.get(k);
  if (add) {
    if (!set) map.set(k, (set = new Set()));
    set.add(node);
  } else {
    set?.delete(node);
    if (!set?.size) map.delete(k);
  }
}

// Resolve against the virtual vault only. An invalid path must never escape
// into a host filesystem lookup, even if it was percent encoded.
function join(directory: string, name: string) {
  const parts = directory ? directory.split("/") : [];
  for (const part of name.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

function lookup(map: Lookup, name: string, exact?: (n: Node) => boolean): Resolution | undefined {
  const matches = map.get(key(name));
  if (!matches?.size) return;
  if (matches.size === 1) return { targetId: matches.values().next().value!.id, reason: null };
  const preferred = exact ? [...matches].filter(exact) : [];
  if (preferred.length === 1) return { targetId: preferred[0]!.id, reason: null };
  return { targetId: null, reason: "ambiguous" };
}

const missing: Resolution = { targetId: null, reason: "missing" };
const outside: Resolution = { targetId: null, reason: "outside-vault" };
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Attachment previews can use the same path precedence while the full-text
// worker is still indexing a vault. Only the worker owns note aliases.
export function resolveFile(
  source: { id: string; path: string } | undefined,
  path: string,
  syntax: NoteLink["syntax"],
  find: (full: string, byName: boolean) => Resolution | undefined,
  alias?: (name: string) => Resolution | undefined,
): Resolution {
  if (!source) return missing;
  if (!path) return { targetId: source.id, reason: null };
  const name = path.replace(/\\/g, "/");
  if (external.test(name) || name.startsWith("/") || name.includes("\0")) return outside;
  const dir = source.path.slice(0, Math.max(0, source.path.lastIndexOf("/")));
  const relative = join(dir, name);
  if (relative === null) return outside;
  const root = join("", name);
  const choices =
    root === null || /^\.\.?\//.test(name)
      ? [relative]
      : syntax === "markdown"
        ? [relative, root]
        : [root, relative];
  const suffixes = stem(name) === name ? ["", ".md", ".markdown"] : [""];
  for (const base of choices)
    for (const suffix of suffixes) {
      const full = base + suffix;
      const result = find(full, false);
      if (result) return result;
    }
  if (name.includes("/")) return missing;
  for (const suffix of suffixes) {
    const full = name + suffix;
    const result = find(full, true);
    if (result) return result;
  }
  return (syntax === "wiki" && alias?.(name)) || missing;
}

export class LinkGraph {
  private paths: Lookup = new Map();
  private names: Lookup = new Map();
  private aliases: Lookup = new Map();
  private references: Lookup = new Map();

  // Index references by the name *as written*. A rename, a new alias or
  // another file with the same name can change a link without a source edit.
  bind(node: Node, add: boolean) {
    bind(this.paths, node.path, node, add);
    bind(this.names, basename(node.path), node, add);
    for (const alias of node.metadata.aliases) bind(this.aliases, alias, node, add);
    for (const link of node.links) {
      const name = link.destination.replace(/\\/g, "/");
      bind(this.references, stem(basename(name || node.path)), node, add);
    }
  }

  resolve(source: Node | undefined, raw: string, syntax: NoteLink["syntax"] = "wiki") {
    const target = syntax === "wiki" ? raw.split("|", 1)[0]! : raw;
    return this.target(source, destination(target).destination, syntax);
  }

  private target(source: Node | undefined, path: string, syntax: NoteLink["syntax"]): Resolution {
    return resolveFile(
      source,
      path,
      syntax,
      (full, byName) =>
        byName
          ? lookup(this.names, full, (node) => basename(node.path) === full)
          : lookup(this.paths, full, (node) => node.path === full),
      (name) => lookup(this.aliases, name),
    );
  }

  outgoing(source?: Node): LinkHit[] {
    if (!source) return [];
    return source.links.map((link) => ({
      ...link,
      sourceId: source.id,
      sourcePath: source.path,
      ...this.target(source, link.destination, link.syntax),
    }));
  }

  backlinks(node?: Node) {
    if (!node) return [];
    const sources = new Set<Node>();
    for (const name of [basename(node.path), ...node.metadata.aliases]) {
      for (const source of this.references.get(key(stem(name))) ?? []) sources.add(source);
    }
    const hits = [...sources].flatMap((source) =>
      this.outgoing(source).filter((link) => link.targetId === node.id),
    );
    return hits.sort(
      (a, b) =>
        compare(a.sourcePath, b.sourcePath) || a.from - b.from || compare(a.sourceId, b.sourceId),
    );
  }
}
