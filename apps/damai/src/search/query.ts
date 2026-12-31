import { basename, parseNote, stem } from "./links";
import { excerpt, fold, lineCounter, sourceSpan } from "./text";
import type { SearchEntry, SearchHit, SearchOptions } from "./types";

export function prepare(entry: SearchEntry) {
  const { metadata, links } = parseNote(entry.path, entry.text);
  return {
    ...entry,
    metadata,
    links,
    slot: -1,
    body: fold(entry.text),
    fullPath: fold(entry.path),
    name: fold(stem(basename(entry.path))),
    title: fold(metadata.title),
    aliases: metadata.aliases.map(fold),
    tags: metadata.tags.map(fold),
  };
}
export type IndexedEntry = ReturnType<typeof prepare>;

interface Term {
  scope: string;
  value: string;
  exclude: boolean;
  fuzzy: boolean;
}

export function queryPlan(query: string, options: SearchOptions) {
  const terms: Term[] = [];
  const open = options.mode === "open";
  for (const m of query
    .slice(0, 1024)
    .matchAll(/(-?)(?:(path|file|title|body|content|tag|ext):)?(?:"([^"]*)"|(\S+))/giu)) {
    const exclude = !!m[1];
    let scope = (m[2] ?? "").toLowerCase();
    let value = fold(m[3] ?? m[4]!).trim();
    if (!scope && m[3] === undefined && value.startsWith("#") && value.length > 1) scope = "tag";
    if (scope === "tag") value = value.replace(/^#/, "");
    if (scope === "ext") value = value.replace(/^\./, "");
    if (!value) continue;
    terms.push({
      scope,
      value,
      exclude,
      fuzzy: open && !scope && !exclude && !m[3] && value.length >= 2,
    });
    if (terms.length === 32) break;
  }
  const positive = terms.filter((t) => !t.exclude);
  return {
    open,
    terms,
    needles: positive.map((t) => t.value),
    bodyNeedles: positive
      .filter((t) => !t.scope || t.scope === "body" || t.scope === "content")
      .map((t) => t.value),
    literals: positive.filter((t) => !t.fuzzy).map((t) => t.value),
    limit: Math.max(0, Math.min(200, Math.floor(options.limit ?? 40))),
  };
}
type Plan = ReturnType<typeof queryPlan>;

function fuzzy(value: string, needle: string) {
  let cursor = 0,
    bonus = 0,
    gaps = 0;
  for (let i = 0; i < needle.length; i++) {
    const found = value.indexOf(needle[i]!, cursor);
    if (found < 0) return 0;
    if (!found || /[\s/._-]/.test(value[found - 1]!)) bonus += 12;
    if (cursor === found) bonus += 4;
    gaps += found - cursor;
    cursor = found + 1;
  }
  return 60 + Math.min(100, bonus) - Math.min(55, gaps);
}

function wordScore(text: string, value: string) {
  const at = text.indexOf(value);
  if (at === -1) return 0;
  if (text === value) return 500;
  if (!at) return 340;
  return /[\s/._-]/.test(text[at - 1]!) ? 230 : 170;
}
export interface Match {
  row: IndexedEntry;
  field: SearchHit["field"];
  score: number;
  needle: string;
  alias?: string;
  bodyAt: number;
  bodyLength: number;
}

export function rank(row: IndexedEntry, plan: Plan): Match | undefined {
  let field: SearchHit["field"] = "path",
    score = 0,
    best = 0;
  let needle = "",
    alias: string | undefined;
  let bodyAt = -1,
    bodyLength = 0;
  for (const { value, scope, exclude, fuzzy: allowFuzzy } of plan.terms) {
    let points = 0,
      kind: SearchHit["field"] = "path";
    let aliasMatch: string | undefined;
    if (!scope || scope === "path" || scope === "file") {
      const base = wordScore(row.name, value);
      const path = wordScore(row.fullPath, value);
      points = Math.max(base && base + 500, path && path + 150);
    } else if (scope === "ext" && row.fullPath.endsWith("." + value)) points = 200;
    if (!scope || scope === "title") {
      const title = wordScore(row.title, value);
      if (title && title + 450 > points) {
        points = title + 450;
        kind = "title";
      }
      for (let i = 0; i < row.aliases.length; i++) {
        const match = wordScore(row.aliases[i]!, value);
        if (match && match + 300 > points) {
          points = match + 300;
          kind = "title";
          aliasMatch = row.metadata.aliases[i];
        }
      }
    }
    if (scope === "tag" || (!scope && !plan.open && points < 620)) {
      if (row.tags.some((tag) => tag === value || tag.startsWith(value + "/"))) {
        points = 620;
        kind = "tag";
      }
    }
    if (scope === "body" || scope === "content" || (!scope && !plan.open)) {
      const at = row.body.indexOf(value);
      if (at !== -1) {
        if (bodyAt === -1 || at < bodyAt) {
          bodyAt = at;
          bodyLength = value.length;
        }
        if (!points) {
          points = 100 + Math.max(0, 30 - Math.floor(at / 80));
          kind = "body";
        }
      }
    }
    if (!points && allowFuzzy) {
      const path = fuzzy(row.fullPath, value);
      const title = fuzzy(row.title, value);
      points = Math.max(path, title);
      kind = title > path ? "title" : "path";
    }
    if (exclude ? points : !points) return;
    if (exclude) continue;
    score += points;
    if (points > best) {
      best = points;
      field = kind;
      needle = value;
      alias = aliasMatch;
    }
  }
  return { row, field, score, needle, alias, bodyAt, bodyLength };
}

export function compare(a: Match, b: Match) {
  return (
    b.score - a.score ||
    b.row.updatedAt - a.row.updatedAt ||
    (a.row.path < b.row.path
      ? -1
      : a.row.path > b.row.path
        ? 1
        : a.row.id < b.row.id
          ? -1
          : a.row.id > b.row.id
            ? 1
            : 0)
  );
}

export function hit(match: Match, plan: Plan): SearchHit {
  const { row, field, score, needle, alias } = match;
  let { bodyAt, bodyLength } = match;
  if (bodyAt < 0 && (field === "title" || field === "tag")) {
    bodyAt = row.body.indexOf(needle);
    bodyLength = needle.length;
  }
  const span = bodyAt >= 0 ? sourceSpan(row.text, bodyAt, bodyLength) : { from: 0, to: 0 };
  const surface = field === "title" ? (alias ?? row.metadata.title) : row.path;
  const snippet =
    bodyAt < 0
      ? excerpt(
          surface,
          sourceSpan(surface, Math.max(0, fold(surface).indexOf(needle)), needle.length),
          plan.needles,
          "name",
        )
      : excerpt(row.text, span, plan.bodyNeedles, "body");
  return {
    id: row.id,
    path: row.path,
    title: row.metadata.title,
    score,
    field,
    ...span,
    line: lineCounter(row.text)(span.from),
    ...snippet,
  };
}
