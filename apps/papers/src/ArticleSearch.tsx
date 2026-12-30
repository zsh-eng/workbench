import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, FileSearch, Search } from "lucide-react";
import { type Edition, type Paper, articleRef, articleSource } from "./model";
import { usePapers, routeTo } from "./context";
import { Cover } from "./Cover";
import { matches } from "./reader/anchors";
import { articleContent } from "./reader/content";

type Entry = { paper: Paper; edition: Edition };
type Hit = Entry & { before: string; match: string; after: string };
type State = { hits: Hit[]; done: number; skipped: number; total: number };

// Keep a bounded, in-memory cache for this search session only. It cannot
// escape a library or outlive a user switching to another account.
class TextCache {
  private values = new Map<string, string>();
  private size = 0;
  async get(id: string, load: () => Promise<string>) {
    const value = this.values.get(id);
    if (value !== undefined) return value;
    const text = await load();
    if (this.values.has(id) || text.length > 4_000_000) return text;
    while (this.size + text.length > 32_000_000) {
      const first = this.values.keys().next().value;
      if (!first) break;
      this.size -= this.values.get(first)!.length;
      this.values.delete(first);
    }
    this.values.set(id, text);
    this.size += text.length;
    return text;
  }
}
export default function ArticleSearch({ papers, query }: { papers: Paper[]; query: string }) {
  const { library, data } = usePapers();
  const [expanded, expand] = useState(false);
  const [state, set] = useState<State>({ hits: [], done: 0, total: 0, skipped: 0 });
  const [limit, show] = useState(50);
  const cache = useRef<TextCache>(null);
  const { articles, extra } = useMemo(() => {
    const ids = new Map(papers.map((p, i) => [p.id, i]));
    const articles: Entry[] = [],
      extra: Entry[] = [];
    for (const edition of data.editions) {
      const i = ids.get(edition.paperId);
      if (i === undefined) continue;
      const item = { paper: papers[i], edition };
      if (articleRef(edition)) articles.push(item);
      else if (edition.pdf) extra.push(item);
    }
    const order = (a: Entry, b: Entry) => ids.get(a.paper.id)! - ids.get(b.paper.id)!;
    return { articles: articles.sort(order), extra: extra.sort(order) };
  }, [papers, data.editions]);
  const text = query.trim();
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    const sources = expanded ? [...articles, ...extra] : articles;
    const memo = (cache.current ??= new TextCache());
    const total = sources.length;
    const hits: Hit[] = [];
    let done = 0,
      skipped = 0;
    const update = () => set({ hits: [...hits], done, total, skipped });
    if (!text) return;
    async function scan() {
      show(50);
      update();
      let last = performance.now();
      for (const { paper, edition } of sources) {
        if (signal.aborted) return;
        try {
          const ref = articleRef(edition) ?? edition.pdf!;
          const content = await memo.get(ref.id + ":" + articleSource(edition), async () => {
            if (ref === edition.text) {
              const raw = await (await library.file(ref)).text();
              return raw.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/gu, " ");
            }
            // Read exactly the cleaned article shown by the reader. Figures
            // are immaterial to text search, so no image URLs are allocated.
            const dom = await articleContent(
              library,
              { ...edition, images: undefined },
              signal,
              [],
              () => {},
            );
            return (dom.textContent ?? "").replace(/\s+/gu, " ");
          });
          const interval = matches(content, text, 1)[0];
          if (interval) {
            const { start, end } = interval;
            hits.push({
              paper,
              edition,
              before: (start > 94 ? "…" : "") + content.slice(Math.max(0, start - 94), start),
              match: content.slice(start, end),
              after: content.slice(end, end + 135) + (end + 135 < content.length ? "…" : ""),
            });
          }
        } catch {
          if (signal.aborted) return;
          skipped++;
        }
        done++;
        if (performance.now() - last > 85) {
          if (signal.aborted) return;
          update();
          await new Promise((resolve) => setTimeout(resolve, 0));
          last = performance.now();
        }
      }
      if (!signal.aborted) update();
    }
    const timer = window.setTimeout(() => void scan(), 220);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [library, text, articles, extra, expanded]);
  const { hits, done, total, skipped } = state;
  const busy = done < total;
  return (
    <div className="history passages">
      {!text ? (
        <div className="blank">
          <FileSearch />
          <h2>Find a passage</h2>
          <p>Search for an exact phrase across the articles on this device.</p>
        </div>
      ) : (
        <>
          <div className="history-bar">
            <span role="status">
              {hits.length.toLocaleString()} {hits.length === 1 ? "result" : "results"} ·{" "}
              {busy
                ? "Searching " + done + " of " + total
                : (done - skipped).toLocaleString() + " searched"}
              {skipped ? " · " + skipped + " unavailable" : ""}
            </span>
            {!!extra.length && (
              <button className="quiet" aria-pressed={expanded} onClick={() => expand(!expanded)}>
                {expanded
                  ? "Articles only"
                  : "Include " + extra.length + " more " + (extra.length === 1 ? "PDF" : "PDFs")}
              </button>
            )}
          </div>
          {!hits.length && !busy && (
            <div className="blank">
              <Search />
              <h2>No matching passages</h2>
              <p>
                Try a shorter phrase
                {!expanded && extra.length ? ", or include PDFs without saved text" : ""}.
              </p>
            </div>
          )}
          {hits.slice(0, limit).map(({ paper, edition, before, match, after }) => (
            <a
              className="history-entry"
              key={edition.id}
              href={
                routeTo(paper.id) + "?" + new URLSearchParams({ edition: edition.id, find: text })
              }
            >
              <Cover small paper={paper} />
              <div className="entry-text">
                <div className="entry-source">{paper.title}</div>
                <div className="passage">
                  {before}
                  <mark>{match}</mark>
                  {after}
                </div>
                <div className="entry-meta">{articleSource(edition)}</div>
              </div>
              <ArrowUpRight />
            </a>
          ))}
          {hits.length > limit && (
            <button className="secondary show-more" onClick={() => show(limit + 50)}>
              Show more
            </button>
          )}
        </>
      )}
    </div>
  );
}
