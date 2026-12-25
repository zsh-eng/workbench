import { isAiGenerated } from "./spaced-apply";
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type Filters = { source?: string; deck?: string; search?: string; limit?: string };
type Row = Record<string, string | number | string[] | boolean | null>;
type Query = {
  description: string;
  namespaces: string[];
  filters?: ("source" | "deck")[];
  rows: (db: Database, options: Filters) => Row[];
};

// Dates on old Reader highlights are ISO strings. New Reader records and
// Arctic positions use Unix milliseconds. Arctic annotations use Swift Date.
function iso(value: number | string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function reading(db: Database, source: string | undefined, highlights: boolean) {
  const rows: Row[] = [];
  if (source !== "arctic") {
    const books = new Map(
      db
        .query<{ id: string; title: string; author: string; chapters: number }, []>(
          `SELECT record_id id, title, value->>'author' author, json_array_length(value,'$.spine') chapters
       FROM reader_books WHERE json_valid(value) AND NOT coalesce(value->>'isDeleted',0)`,
        )
        .all()
        .map((book) => [book.id, book]),
    );
    if (highlights) {
      const notes = new Map<string, string[]>();
      for (const note of db
        .query<{ id: string; content: string }, []>(`
        SELECT value->>'highlightId' id,value->>'content' content FROM live_records
        WHERE namespace='reader' AND table_name='notes' AND json_valid(value) AND NOT coalesce(value->>'isDeleted',0)
        ORDER BY server_seq`)
        .all()) {
        if (note.id && note.content)
          notes.set(note.id, [...(notes.get(note.id) ?? []), note.content]);
      }
      for (const mark of db
        .query<{ id: string; bookId: string; quote: string; created: number | string }, []>(`
        SELECT record_id id,value->>'bookId' bookId,value->>'selectedText' quote,value->>'createdAt' created
        FROM live_records WHERE namespace='reader' AND table_name='highlights' AND json_valid(value)
          AND NOT coalesce(value->>'isDeleted',0)`)
        .all()) {
        const book = books.get(mark.bookId);
        if (book && mark.quote)
          rows.push({
            source: "reader",
            id: mark.id,
            bookId: book.id,
            title: book.title,
            author: book.author,
            at: iso(mark.created),
            quote: mark.quote,
            notes: notes.get(mark.id) ?? [],
          });
      }
    } else {
      for (const p of db
        .query<
          {
            id: string;
            at: number;
            progress: number | null;
            spine: number;
            scroll: number;
            status: string | null;
          },
          []
        >(`
        WITH positions AS (SELECT value->>'bookId' id, value->>'lastRead' at, value->>'bookProgress' progress,
          value->>'currentSpineIndex' spine,value->>'scrollProgress' scroll,
          row_number() OVER (PARTITION BY value->>'bookId' ORDER BY value->>'lastRead' DESC,server_seq DESC) n
          FROM live_records WHERE namespace='reader' AND table_name='readingCheckpoints'
            AND json_valid(value) AND value->>'lastRead' BETWEEN 1 AND 8640000000000000
            AND NOT coalesce(value->>'isDeleted',0))
        SELECT *, (SELECT s.value->>'status' FROM live_records s WHERE s.namespace='reader' AND s.table_name='readingState' AND json_valid(s.value)
          AND s.value->>'bookId'=p.id AND NOT coalesce(s.value->>'isDeleted',0)
          ORDER BY s.value->>'timestamp' DESC,server_seq DESC LIMIT 1) status FROM positions p WHERE n=1`)
        .all()) {
        const book = books.get(p.id);
        if (!book) continue;
        const progress =
          p.status === "finished"
            ? 1
            : (p.progress ?? (book.chapters ? (p.spine + p.scroll / 100) / book.chapters : null));
        rows.push({
          source: "reader",
          bookId: p.id,
          title: book.title,
          author: book.author,
          at: iso(p.at),
          status: p.status,
          percent: progress == null ? null : percent(progress),
          estimated: p.progress == null && p.status !== "finished",
        });
      }
    }
  }
  if (source !== "reader") {
    if (highlights) {
      for (const mark of db
        .query<
          { id: string; url: string; title: string; quote: string; note: string; created: number },
          []
        >(`
        SELECT m.record_id id,m.value->>'articleURL' url,a.title,m.value->>'$.quote.exact' quote,
          m.value->>'note' note,m.value->>'createdAt' created FROM live_records m
        LEFT JOIN arctic_articles a ON a.url=m.value->>'articleURL'
        WHERE m.namespace='arctic-annotations' AND m.table_name='annotation' AND json_valid(m.value)
          AND m.value->>'isHighlighted'=1 AND m.value->>'deletedAt' IS NULL`)
        .all()) {
        if (mark.quote)
          rows.push({
            source: "arctic",
            id: mark.id,
            url: mark.url,
            title: mark.title ?? mark.url,
            at: iso(Math.round((mark.created + 978307200) * 1000)),
            quote: mark.quote,
            notes: mark.note ? [mark.note] : [],
          });
      }
    } else {
      for (const p of db
        .query<{ id: string; url: string; title: string; at: number; progress: number }, []>(`
        WITH positions AS (SELECT substr(key,18,64) id,value->>'savedAt' at,value->>'progress' progress,
          row_number() OVER (PARTITION BY substr(key,18,64) ORDER BY value->>'savedAt' DESC,server_seq DESC) n
          FROM live_records WHERE namespace='arctic-reading' AND key GLOB 'session/position/*/*'
            AND json_valid(value) AND json_type(value,'$.savedAt')='integer'
            AND value->>'savedAt' BETWEEN 1 AND 8640000000000000
            AND json_type(value,'$.progress') IN ('integer','real')
            AND value->>'progress' BETWEEN 0 AND 1)
        SELECT p.*,a.url,a.title FROM positions p JOIN arctic_articles a ON a.record_id=p.id WHERE n=1`)
        .all()) {
        rows.push({
          source: "arctic",
          url: p.url,
          title: p.title ?? p.url,
          at: iso(p.at),
          percent: p.progress == null ? null : percent(p.progress),
        });
      }
    }
  }
  return rows;
}
const percent = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 1000) / 10;

export function decks(db: Database) {
  return db
    .query<{ id: string; name: string; at: number; description: string; paused: number }, []>(`
    SELECT value->>'$.payload.id' id,value->>'$.payload.name' name,value->>'timestamp' at, value->>'$.payload.description' description,coalesce(value->>'$.payload.paused',0) paused
    FROM live_records WHERE namespace='spaced' AND table_name='operations'
      AND value->>'type'='deck' AND NOT coalesce(value->>'$.payload.deleted',0)`)
    .all()
    .map((d) => ({ ...d, aiGenerated: isAiGenerated(d.id) }));
}
export function existingDeck(db: Database, name: string) {
  const matches = decks(db).filter((d) => d.name === name);
  if (matches.length !== 1)
    throw Error(`Expected one existing deck named "${name}". Check wb query spaced.decks.`);
  return matches[0];
}

export function cards(db: Database, deck?: string) {
  const deckId = deck ? existingDeck(db, deck).id : null;
  return db
    .query<{ id: string; front: string; back: string; at: number }, [string | null]>(`
    WITH ops AS MATERIALIZED (SELECT value->>'type' type,value->>'$.payload' p,value->>'timestamp' at
      FROM live_records WHERE namespace='spaced' AND table_name='operations')
    SELECT p->>'cardId' id,p->>'front' front,p->>'back' back,at FROM ops
      WHERE type='cardContent' AND p->>'cardId' IN (SELECT p->>'id' FROM ops WHERE type='card')
      AND p->>'cardId' NOT IN (SELECT p->>'cardId' FROM ops WHERE type='cardDeleted' AND p->>'deleted'=1)
      AND (?1 IS NULL OR p->>'cardId' IN (SELECT p->>'cardId' FROM ops WHERE type='updateDeckCard'
        AND p->>'present'=1 AND p->>'deckId'=?1))`)
    .all(deckId);
}

export const queries: Record<string, Query> = {
  "reading.progress": {
    description: "Latest reading position per book or article",
    namespaces: ["reader", "arctic", "arctic-reading"],
    filters: ["source"],
    rows: (db, o) => reading(db, o.source, false),
  },
  "reading.highlights": {
    description: "Recent passages with notes, titles and source IDs",
    namespaces: ["reader", "arctic", "arctic-annotations"],
    filters: ["source"],
    rows: (db, o) => reading(db, o.source, true),
  },
  "spaced.decks": {
    description: "Existing decks by latest deck change",
    namespaces: ["spaced"],
    rows: (db) => decks(db).map((d) => ({ ...d, paused: !!d.paused, at: iso(d.at) })),
  },
  "spaced.cards": {
    description: "Non-deleted cards by latest content change",
    namespaces: ["spaced"],
    filters: ["deck"],
    rows: (db, o) =>
      cards(db, o.deck).map((c) => ({ ...c, aiGenerated: isAiGenerated(c.id), at: iso(c.at) })),
  },
};

export function readMirror<T>(directory: string, origin: string, read: (db: Database) => T) {
  const path = join(directory, "mirror.sqlite");
  if (!existsSync(path)) throw Error("No local mirror. Run wb sync first.");
  const db = new Database(path, { readonly: true });
  try {
    db.exec("BEGIN");
    const identity = db
      .query<{ origin: string }, []>(
        "SELECT value->>'origin' origin FROM metadata WHERE key='identity'",
      )
      .get();
    if (!identity || identity.origin !== origin)
      throw Error("Mirror origin does not match. Check --origin and --data-dir.");
    return read(db);
  } finally {
    db.close();
  }
}

export function query(db: Database, definition: Query, options: Filters) {
  const { source, search, limit = "10" } = options;
  if (source !== undefined && !["reader", "arctic"].includes(source))
    throw Error("--source must be reader or arctic");
  if (!/^[1-9]\d*$/.test(limit) || Number(limit) > 500) throw Error("--limit must be 1 to 500");
  const scopes = definition.namespaces.filter(
    (n) => !source || n === source || n.startsWith(source + "-"),
  );
  const coverage = db.query<{ at: string }, [string]>(
    "SELECT last_success at FROM cursors WHERE namespace=? AND selection='*' AND json_extract(state,'$.bootstrapped')=1",
  );
  const asOf = Object.fromEntries(scopes.map((ns) => [ns, coverage.get(ns)?.at ?? null]));
  const rows = definition
    .rows(db, options)
    .filter(
      (row) =>
        !search ||
        Object.values(row).some((v) =>
          String(v ?? "")
            .toLowerCase()
            .includes(search.toLowerCase()),
        ),
    )
    .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")))
    .slice(0, Number(limit));
  return { asOf, rows };
}
