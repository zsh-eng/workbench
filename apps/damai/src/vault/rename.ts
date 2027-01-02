import type { VaultBackend } from "./backend";
import { parser } from "@lezer/markdown";
import { LinkGraph } from "../search/graph";
import { escapeWiki, parseNote, stem } from "../search/links";
import type { LinkHit, NoteMetadata } from "../search/types";
import type { Entry } from "./types";
import { changeText, directory, renameEntry } from "./records";
import { StaleFile } from "./write-state";

function relative(from: string, to: string, explicit: boolean) {
  const a = directory(from).split("/").filter(Boolean),
    b = to.split("/");
  while (a.length && b.length > 1 && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  const parts = [...a.map(() => ".."), ...b];
  if (explicit && !a.length) parts.unshift(".");
  return parts.join("/");
}
const escapeMarkdown = (value: string) =>
  value
    .split("/")
    .map((piece) => encodeURIComponent(piece).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");

function replacement(
  sourcePath: string,
  targetPath: string,
  raw: string,
  link: LinkHit,
  resolves: (raw: string) => boolean,
) {
  const explicit = /^\.\.?\//.test(link.destination);
  if (link.syntax === "wiki") {
    const prefix = link.embed ? "![[" : "[[";
    const old = raw.slice(prefix.length, -2),
      i = old.search(/[|#]/);
    const dest = explicit ? relative(sourcePath, targetPath, true) : targetPath;
    let key = escapeWiki(stem(link.destination) === link.destination ? stem(dest) : dest);
    // A same-named asset can shadow an extensionless note.
    if (!resolves(key)) key = escapeWiki(dest);
    if (!resolves(key)) return;
    return prefix + key + (i === -1 ? "" : old.slice(i)) + "]]";
  }
  // Let the Markdown parser find the literal URL, including inside a label
  // with nested brackets. Reference definitions are not inline destinations.
  const node = parser.parse(raw).topNode.firstChild?.firstChild;
  const url = node?.getChild("URL");
  if (!url || node?.from !== 0 || node.to !== raw.length) return;
  const original = raw.slice(url.from, url.to);
  const angled = original.startsWith("<") && original.endsWith(">");
  const value = angled ? original.slice(1, -1) : original;
  const fragment = value.includes("#") ? value.slice(value.indexOf("#")) : "";
  const next = escapeMarkdown(relative(sourcePath, targetPath, explicit));
  if (!resolves(next)) return;
  const literal = next + fragment;
  return raw.slice(0, url.from) + (angled ? "<" + literal + ">" : literal) + raw.slice(url.to);
}

const empty: NoteMetadata = { title: "", aliases: [], headings: [], tags: [] };

export async function move(vault: VaultBackend, entry: Entry, path: string, links: LinkHit[]) {
  if (entry.deleted || entry !== vault.entries.get(entry.id)) throw new StaleFile();
  const moved = renameEntry(entry, path, vault.actor);
  if (moved === entry) return { count: 0, skipped: 0 };
  const base = new Map<string, Entry>([[entry.id, entry]]);
  const edits = new Map<string, Map<number, LinkHit>>();
  for (const link of links) {
    if (
      !link.destination ||
      !link.targetId ||
      (link.targetId !== entry.id && link.sourceId !== entry.id)
    )
      continue;
    const source = vault.entries.get(link.sourceId),
      target = vault.entries.get(link.targetId);
    if (!source || source.deleted || source.path !== link.sourcePath || !target || target.deleted)
      throw new StaleFile();
    base.set(source.id, source);
    base.set(target.id, target);
    const current = edits.get(source.id) ?? new Map<number, LinkHit>();
    current.set(link.from, link);
    edits.set(source.id, current);
  }

  // Reuse the index's path resolution without rebuilding the full search
  // index. Parse only affected notes, and reject stale worker offsets.
  const graph = new LinkGraph(),
    nodes = new Map<string, Parameters<LinkGraph["bind"]>[0]>();
  if (vault.conflicts(path, entry)) throw Error("A file or folder already uses this path.");
  if (edits.size)
    for (const file of vault.entries.values()) {
      if (file.deleted) continue;
      const parsed = base.has(file.id) ? parseNote(file.path, file.text) : undefined;
      const node = { id: file.id, path: file.path, metadata: parsed?.metadata ?? empty, links: [] };
      graph.bind(node, true);
      if (!parsed) continue;
      nodes.set(file.id, node);
      const hits = edits.get(file.id);
      if (!hits) continue;
      const spans = new Map(parsed.links.map((link) => [link.from, link]));
      for (const link of hits.values()) {
        const current = spans.get(link.from);
        if (
          !current ||
          current.to !== link.to ||
          current.destination !== link.destination ||
          current.syntax !== link.syntax ||
          current.embed !== link.embed
        )
          throw new StaleFile();
      }
    }
  const resolves = (link: LinkHit, raw: string) =>
    graph.resolve(nodes.get(link.sourceId), raw, link.syntax).targetId === link.targetId;
  if (edits.size) {
    for (const hits of edits.values())
      for (const hit of hits.values())
        if (!resolves(hit, encodeURIComponent(hit.destination))) throw new StaleFile();
    const node = nodes.get(entry.id)!;
    graph.bind(node, false);
    node.path = path;
    graph.bind(node, true);
  }

  let count = 0,
    skipped = 0;
  const items: Entry[] = [];
  for (const value of base.values()) {
    let next = value.id === entry.id ? moved : value;
    let text = next.text;
    const hits = edits.get(value.id);
    if (hits)
      for (const link of [...hits.values()].sort((a, b) => b.from - a.from)) {
        const target = nodes.get(link.targetId!)!;
        if (
          link.targetId !== entry.id &&
          link.syntax === "wiki" &&
          !/^\.\.?\//.test(link.destination) &&
          resolves(link, encodeURIComponent(link.destination))
        )
          continue;
        const raw = text.slice(link.from, link.to);
        const altered = replacement(next.path, target.path, raw, link, (key) =>
          resolves(link, key),
        );
        if (!altered) {
          skipped++;
          continue;
        }
        if (altered !== raw) {
          text = text.slice(0, link.from) + altered + text.slice(link.to);
          count++;
        }
      }
    if (text !== next.text)
      next = vault.replica ? await changeText(next, text, vault.actor) : { ...next, text };
    if (next !== value) items.push(next);
  }
  await vault.commit(items, { unchanged: [...base.values()] });
  return { count, skipped };
}
