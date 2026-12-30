import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { subscribeChanges } from "@zsh-eng/local-sync/indexed";
import type { PreviewRequest } from "@workbench/search";
import { LibrarySearch } from "@workbench/search/library";
import { getAllBooks } from "@/data/books";
import { db } from "@/data/database";
import { useAuth } from "@/hooks/use-auth";
import { whenIdle } from "@/lib/prefetch";

// One queue per open profile. Going to a book and back keeps the index
// warm. No book download, navigation or account change waits on this queue.
interface LibraryFindState {
  text: string;
  exact: boolean;
  inside: boolean;
  selected?: string;
  expanded?: ReadonlyMap<string, number>;
  scroll?: number;
  previewScroll?: number;
}
function createCatalog(profile: string | undefined) {
  let client: LibrarySearch | undefined;
  let snapshot = { revision: 0, indexing: true, count: 0, error: false };
  const listeners = new Set<() => void>();
  const ready = new Map<string, string>();
  const publish = (indexing: boolean, error = false) => {
    snapshot = { revision: snapshot.revision + 1, indexing, count: ready.size, error };
    listeners.forEach((f) => f());
  };
  function connect() {
    const controller = new AbortController();
    const { signal } = controller;
    let dirty = false,
      busy = false;
    async function refresh() {
      dirty = true;
      if (busy || signal.aborted) return;
      busy = true;
      let failed = false;
      try {
        while (dirty && !signal.aborted) {
          dirty = false;
          const [all, local] = await Promise.all([
            getAllBooks(),
            db.bookMaterializations.toArray(),
          ]);
          signal.throwIfAborted();
          const files = new Map(local.map((m) => [m.bookId, m.sourceFileId]));
          const books = all.filter((b) => files.get(b.id) === b.sourceFileId);
          const wanted = new Map(books.map((b) => [b.id, b.sourceFileId]));
          for (const [id, file] of ready) {
            if (wanted.get(id) !== file) {
              client?.remove(id);
              ready.delete(id);
            }
          }
          const queue = books.filter((b) => !ready.has(b.id));
          if (!queue.length) continue;
          publish(true);
          const { localSearchDocument } = await import("./book-search-text");
          signal.throwIfAborted();
          client ??= new LibrarySearch();
          let update = performance.now();
          for (const book of queue) {
            if (dirty || signal.aborted) break;
            try {
              const doc = await localSearchDocument(book, signal);
              if (!doc) {
                failed = true;
                continue;
              }
              signal.throwIfAborted();
              await client.upsert(doc);
              signal.throwIfAborted();
              ready.set(book.id, book.sourceFileId);
              if (ready.size === 1 || performance.now() - update > 400) {
                publish(true);
                update = performance.now();
              }
            } catch {
              signal.throwIfAborted();
              failed = true;
            }
          }
        }
      } catch {
        failed = true;
      } finally {
        busy = false;
        if (!signal.aborted) publish(false, failed);
      }
    }
    const stop = subscribeChanges(db.name, (stores) => {
      if (
        stores.includes("bookMaterializations") ||
        stores.includes("books") ||
        stores.includes("bookStructures")
      )
        void refresh();
    });
    const cancel = whenIdle(() => void refresh());
    return () => {
      cancel();
      stop();
      controller.abort();
      client?.dispose();
      client = undefined;
      ready.clear();
    };
  }
  return {
    profile,
    lastSearch: new Map<string, LibraryFindState>(),
    connect,
    current: () => snapshot,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    preview: (request: PreviewRequest) => client?.preview(request),
    lookup: (term: string, caseSensitive: boolean, expanded: ReadonlyMap<string, number>) =>
      client?.search(term, {
        caseSensitive,
        metadata: false,
        order: "passage",
        perDocument: 2,
        expanded,
        distinctPassages: true,
        limit: ready.size,
      }),
  };
}
const Catalog = createContext<ReturnType<typeof createCatalog> | null>(null);
export function BookSearchProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const profile = user?.id;
  const catalog = useMemo(() => createCatalog(profile), [profile]);
  useEffect(() => catalog.connect(), [catalog]);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Library handles this shortcut in place. Other screens hand off through
  // the account's in-memory catalog, without putting search text in a URL.
  useEffect(() => {
    if (pathname === "/") return;
    function open(event: KeyboardEvent) {
      if (!isLibraryShortcut(event)) return;
      event.preventDefault();
      const field = document.querySelector<HTMLInputElement>(
        '[data-find-in-book], [role="search"] input[type="search"]',
      );
      // Leaving a bounded search must not silently show future chapters.
      const bounded = field?.hasAttribute("data-avoid-spoilers");
      catalog.lastSearch.set("incoming", {
        inside: true,
        text: bounded ? "" : (field?.value ?? ""),
        exact: field?.hasAttribute("data-sensitive") ?? false,
      });
      void navigate("/", { state: { insideBooks: true } });
    }
    window.addEventListener("keydown", open, true);
    return () => window.removeEventListener("keydown", open, true);
  }, [pathname, catalog, navigate]);
  return <Catalog.Provider value={catalog}>{children}</Catalog.Provider>;
}

export function useCatalog() {
  const catalog = useContext(Catalog)!;
  return { catalog, ...useSyncExternalStore(catalog.subscribe, catalog.current) };
}

export function isLibraryShortcut(e: KeyboardEvent) {
  return (
    !e.defaultPrevented &&
    !document.querySelector(".passage-peek") &&
    !e.repeat &&
    !e.isComposing &&
    !e.altKey &&
    (e.metaKey || e.ctrlKey) &&
    e.shiftKey &&
    e.key.toLowerCase() === "f"
  );
}

export function useSearchAllBooks() {
  const catalog = useContext(Catalog)!;
  const navigate = useNavigate();
  return (text: string, exact: boolean) => {
    catalog.lastSearch.set("incoming", { text, exact, inside: true });
    void navigate("/", { state: { insideBooks: true } });
  };
}
