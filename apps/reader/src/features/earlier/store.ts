import { ratingIndex } from "./editions";
import { useEffect, useSyncExternalStore } from "react";
import { subscribeChanges } from "@zsh-eng/local-sync/indexed";
import { db } from "@/data/database";
import { getAllBooks, type Book } from "@/data/books";
import { importedHistory, type ImportedHistory } from "@/data/journal";
import { type Passage, type Result } from "./match";

import { volumes } from "./volumes";
export interface Edition extends Result {
  key: string;
  preferenceKey: string;
  confirmed: Result["review"];
  hidden: boolean;
  separate: boolean;
}
type Decision = { hidden?: boolean; separate?: boolean; choices?: Record<string, string> };
type Snapshot = {
  matchRatings?: ReturnType<typeof ratingIndex>;
  ratings: ReadonlyMap<string, number>;
  editions: ReadonlyMap<string, Edition>;
  pending: boolean;
};
let snapshot: Snapshot = { ratings: new Map(), editions: new Map(), pending: true };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function publish(next: Snapshot) {
  snapshot = next;
  for (const fn of listeners) fn();
}
export function useGoodreadsRating(id: string) {
  return useSyncExternalStore(
    subscribe,
    () => snapshot.ratings.get(id),
    () => undefined,
  );
}
export function useEarlierIndex() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
export function useMatching(wait: boolean) {
  return useSyncExternalStore(subscribe, () => wait && snapshot.pending);
}
export function useEdition(id?: string) {
  return useSyncExternalStore(subscribe, () => (id ? snapshot.editions.get(id) : undefined));
}
// Only display preferences and confirmed positions are persisted locally.
// Neither source excerpts nor derived highlights enter the annotation outbox.
const memory = new Map<string, Decision>();
function preference(key: string): Decision {
  if (memory.has(key)) return memory.get(key)!;
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
function project(raw: Result, key: string, preferenceKey: string): Edition {
  const decision = preference(preferenceKey);
  const confirmed: Result["review"] = [];

  const passages: Passage[] = raw.passages.map((p) => ({ ...p, marks: [...p.marks] }));
  const review = raw.review.filter((item) => {
    const { mark, choices } = item;
    const saved =
      decision.choices?.[item.choiceKey!] ??
      (item.legacyIndex === undefined ? undefined : decision.choices?.[item.legacyIndex]);
    const chosen = choices.find((c) => c.highlight.id === saved);
    if (!chosen) return true;
    confirmed.push(item);
    const same = passages.find((p) => p.highlight.id === chosen.highlight.id);
    if (same) same.marks.push(mark);
    else passages.push({ highlight: chosen.highlight, marks: [mark] });
    return false;
  });
  return {
    ...raw,
    key,
    preferenceKey,
    confirmed,
    passages,
    review,
    hidden: !!decision.hidden,
    separate: !!decision.separate,
  };
}
const rawResults = new Map<string, Result>();
export function updateEdition(edition: Edition, patch: Decision) {
  const raw = rawResults.get(edition.key);
  if (!raw || snapshot.editions.get(edition.bookId)?.key !== edition.key) return;
  const decision = { ...preference(edition.preferenceKey), ...patch };
  memory.set(edition.preferenceKey, decision);
  try {
    localStorage.setItem(edition.preferenceKey, JSON.stringify(decision));
  } catch {
    /* Session only when storage is unavailable. */
  }
  const editions = new Map(snapshot.editions).set(
    edition.bookId,
    project(raw, edition.key, edition.preferenceKey),
  );
  publish({
    ...snapshot,
    editions,
    ratings: snapshot.matchRatings?.(editions) ?? snapshot.ratings,
  });
}
export function choosePosition(edition: Edition, markId: string, id: string) {
  const index = rawResults.get(edition.key)?.review.find((r) => r.mark.id === markId)?.choiceKey;
  if (!index) return;
  updateEdition(edition, {
    choices: { ...preference(edition.preferenceKey).choices, [index]: id },
  });
}
async function fingerprint(data: unknown) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(data)),
  );
  return Array.from(new Uint8Array(bytes).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function scan(books: Book[], history: ImportedHistory, signal: AbortSignal) {
  // Drop removed and replaced files before waiting for any full-text scans.
  const prepared = await Promise.all(
    books.map(async (book) => {
      const parts = volumes(book, history.books).filter((v) => v.marks.length);
      const first = parts[0];
      if (!first) return null;
      const identity = first.collected ? parts.map((v) => v.work.id) : first.work.id;
      const revision = first.collected
        ? parts.map((v) => [v.work.id, v.start, v.end, v.marks])
        : first.marks;
      const [hash, preferenceId] = await Promise.all([
        fingerprint([book.sourceFileId, identity, revision, first.required]),
        fingerprint([book.sourceFileId, identity]),
      ]);
      return {
        book,
        parts,
        hash,
        preferenceKey: "earlier:options:v1:" + db.name + ":" + preferenceId,
        key: "earlier:v1:" + db.name + ":" + book.id + ":" + hash,
      };
    }),
  );
  signal.throwIfAborted();
  const retained = new Map<string, Edition>();
  for (const plan of prepared) {
    if (!plan) continue;
    const previous = snapshot.editions.get(plan.book.id);
    if (previous?.key === plan.key) retained.set(plan.book.id, previous);
  }
  if (retained.size !== snapshot.editions.size)
    publish({ ...snapshot, editions: retained, pending: true });
  const current = new Set<string>();
  for (const plan of prepared.sort((a, b) => (b?.book.dateAdded ?? 0) - (a?.book.dateAdded ?? 0))) {
    if (!plan) continue;
    const { book, parts, hash, preferenceKey, key } = plan;
    current.add(key);
    signal.throwIfAborted();
    let raw = rawResults.get(key);
    if (!raw) {
      try {
        const { indexBook } = await import("./index-book");
        const decision = preference(preferenceKey);
        const old = Object.entries(decision.choices ?? {}).filter(
          ([k, id]) => /^\d+$/.test(k) && id.endsWith("-" + hash),
        );
        const legacy = old.length
          ? Object.fromEntries(old.map(([k, id]) => [k, id.slice(0, -hash.length - 1)]))
          : undefined;
        const result = await indexBook(book, parts, signal, legacy);
        signal.throwIfAborted();
        if (!result || (!result.passages.length && !result.review.length)) continue;
        // Opaque, edition-scoped visit IDs. Never put a source ID or text in the URL.
        for (const p of result.passages) p.highlight.id += "-" + hash;
        const order = new Map(parts.flatMap((v) => v.marks).map((m, i) => [m.id, "m" + i]));
        for (const r of result.review) {
          r.choiceKey = order.get(r.mark.id)!;
          for (const c of r.choices) c.highlight.id += "-" + hash;
        }
        raw = result;
        rawResults.set(key, raw);
      } catch (error) {
        if (signal.aborted) throw error;
        // Missing or malformed local files must not block the rest of the library.
        continue;
      }
    }
    if (snapshot.editions.get(book.id)?.key !== key) {
      const editions = new Map(snapshot.editions);
      editions.set(book.id, project(raw, key, preferenceKey));
      publish({ ...snapshot, editions, pending: true });
    }
  }
  signal.throwIfAborted();
  for (const key of rawResults.keys()) if (!current.has(key)) rawResults.delete(key);
  const matchRatings = ratingIndex(books, history.books);
  publish({
    ...snapshot,
    matchRatings,
    ratings: matchRatings(snapshot.editions),
    pending: false,
  });
}
export function EarlierIndex() {
  useEffect(() => {
    let controller: AbortController | undefined;
    let timer: number;
    function schedule(reset = false) {
      controller?.abort();
      clearTimeout(timer);
      if (reset) {
        rawResults.clear();
        publish({ ratings: new Map(), editions: new Map(), pending: true });
      }
      const signal = (controller = new AbortController()).signal;
      timer = window.setTimeout(() => {
        void (async () => {
          const history = await importedHistory();
          signal.throwIfAborted();
          if (!history) {
            publish({ ratings: new Map(), editions: new Map(), pending: false });
            return;
          }
          const books = await getAllBooks();
          signal.throwIfAborted();
          await scan(books, history, signal);
        })().catch(() => {
          if (!signal.aborted) publish({ ...snapshot, pending: false });
        });
      }, 60);
    }
    const stop = subscribeChanges(db.name, (changed) => {
      const reset = changed.includes("journalImports");
      if (
        reset ||
        changed.includes("books") ||
        changed.includes("bookStructures") ||
        changed.includes("bookMaterializations")
      )
        schedule(reset);
    });
    schedule();
    return () => {
      stop();
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);
  return null;
}
