import { useEffect, useRef, useState } from "react";
import { LibrarySearch } from "@workbench/search/library";
import {
  shouldWaitForMore,
  type PreviewRequest,
  type SearchGroup,
} from "@workbench/search";
import type { Article } from "../articles";
import { cleanArticle } from "../content";
import type { Session } from "../sync/session";
import { passages } from "./articleText";

export const PREVIEWS = 2;

export function useQuery(initial = "") {
  const [draft, setDraft] = useState(initial);
  const [query, commit] = useState(initial);
  function edit(text: string) {
    setDraft(text);
    if (!shouldWaitForMore(text)) commit(text.trim());
  }
  function submit(text = draft) {
    setDraft(text);
    commit(text.trim());
  }
  return { draft, query, edit, submit };
}

type Result = {
  query: string;
  sensitive: boolean;
  groups: Map<string, SearchGroup>;
  partial?: boolean;
  indexing?: boolean;
  failed?: boolean;
};

// One sequential feed per account. A file can arrive before or after its
// article record. Replace old copies immediately and skip obsolete reads.
function corpus(session: Session) {
  const worker = new LibrarySearch();
  const indexed = new Map<string, string>();
  const pending = new Map<string, Article>();
  const wanted = new Map<string, Article[]>();
  const local = new Set<string>();
  let disposed = false,
    running = false;
  let refresh: (() => void) | undefined;
  let last = 0;
  let failed = false;
  async function feed() {
    if (running || disposed || !pending.size) return;
    running = true;
    try {
      for (const [id, a] of pending) {
        pending.delete(id);
        const file = a.copy!.file;
        const html = await session.localFile(file).catch(() => undefined);
        if (disposed) return;
        if (!html || !wanted.get(file)?.includes(a)) continue;
        const inert = document.createElement("template");
        inert.innerHTML = cleanArticle(html, a.url, {
          title: a.title,
          subtitle: a.subtitle,
          author: a.copy?.byline,
        });
        indexed.set(id, file);
        await worker.upsert({
          id,
          revision: file,
          passages: passages(inert.content).map(({ id, text }) => ({
            id,
            text,
          })),
        });
        if (disposed) return;
        if (refresh && performance.now() - last > 250) {
          last = performance.now();
          refresh();
        }
      }
    } catch {
      failed = true;
    } finally {
      running = false;
      refresh?.();
    }
  }
  function add(file: string) {
    local.add(file);
    for (const a of wanted.get(file) ?? [])
      if (indexed.get(a.id) !== file) pending.set(a.id, a);
  }
  const stop = session.onLocalFile((file) => {
    add(file);
    void feed();
  });
  let scanning = true;
  void session.keptFiles().then(
    (files) => {
      if (disposed) return;
      for (const file of files) add(file);
      scanning = false;
      void feed();
      refresh?.();
    },
    () => {
      scanning = false;
      failed = true;
      refresh?.();
    },
  );
  return {
    preview: (request: PreviewRequest) => worker.preview(request),
    update(articles: Article[]) {
      wanted.clear();
      pending.clear();
      const keep = new Set<string>();
      for (const article of articles) {
        const file = article.copy?.file;
        if (!article.saved || !file) continue;
        const copies = wanted.get(file) ?? [];
        copies.push(article);
        wanted.set(file, copies);
        if (indexed.get(article.id) === file) keep.add(article.id);
        else if (local.has(file)) pending.set(article.id, article);
      }
      for (const id of indexed.keys())
        if (!keep.has(id)) {
          worker.remove(id);
          indexed.delete(id);
        }
      void feed();
      refresh?.();
    },
    listen(
      query: string,
      sensitive: boolean,
      expanded: ReadonlyMap<string, number>,
      answer: (result: Result) => void,
    ) {
      let active = true;
      refresh = () => {
        const result: Result = {
          query,
          sensitive,
          groups: new Map(),
          indexing: running || scanning,
          failed,
        };
        void worker
          .search(query, {
            caseSensitive: sensitive,
            limit: indexed.size,
            order: "passage",
            perDocument: PREVIEWS,
            distinctPassages: true,
            expanded,
          })
          .then(
            (response) => {
              if (!active) return;
              for (const group of response.groups)
                if (indexed.get(group.id) === group.revision)
                  result.groups.set(group.id, group);
              answer({ ...result, partial: response.partial });
            },
            (error) => {
              if (active && error.name !== "AbortError")
                answer({ ...result, failed: true, indexing: false });
            },
          );
      };
      refresh();
      return () => {
        active = false;
        refresh = undefined;
      };
    },
    dispose() {
      disposed = true;
      refresh = undefined;
      stop();
      worker.dispose();
    },
  };
}

export function useShelfSearch(
  session: Session | undefined,
  articles: Article[] | undefined,
  query: string,
  sensitive: boolean,
  expanded: ReadonlyMap<string, number>,
) {
  const index = useRef<ReturnType<typeof corpus> | undefined>(undefined);
  const [result, setResult] = useState<Result>();
  const [failed, unavailable] = useState(false);
  useEffect(() => {
    if (!session) return;
    try {
      const client = corpus(session);
      index.current = client;
      return () => {
        index.current = undefined;
        client.dispose();
      };
    } catch {
      queueMicrotask(() => unavailable(true));
    }
  }, [session]);
  useEffect(() => {
    if (articles) index.current?.update(articles);
  }, [articles, session]);
  useEffect(() => {
    if (query)
      return index.current?.listen(query, sensitive, expanded, setResult);
  }, [query, sensitive, expanded, session]);
  const enabled = !!query && !!session;
  return {
    preview: (request: PreviewRequest) => index.current?.preview(request),
    result: enabled ? result : undefined,
    pending:
      enabled &&
      !failed &&
      (result?.query !== query || result.sensitive !== sensitive),
    failed: enabled && (failed || result?.failed),
  };
}
