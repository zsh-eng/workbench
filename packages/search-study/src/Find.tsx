import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, ArrowLeft, Search, X, ChevronDown, ChevronUp } from "lucide-react";
import { SearchClient } from "@workbench/search/client";
import {
  type SearchDocument,
  type SearchHit,
  type SearchRange,
  type SearchResults,
} from "@workbench/search";

export interface StudyDocument extends SearchDocument {
  title: string;
  author: string;
  publication?: string;
  image: string;
  passages: { id: string; text: string; section?: string }[];
}
type Props = {
  documents: StudyDocument[];
  kind: "book" | "article";
  examples: string[];
  brand?: ReactNode;
  art?: (doc: StudyDocument) => ReactNode;
};
type Query = { text: string; exact: boolean };
const empty: SearchResults = { groups: [], matchedDocuments: 0, total: 0 };

function useResults(
  index: Pick<SearchClient, "search">,
  { text, exact }: Query,
  id?: string,
  wholeWords = false,
) {
  const term = text.trim();
  const key = JSON.stringify([term, exact, id, wholeWords]);
  const [reply, setReply] = useState({ key: "", data: empty, failed: false, partial: false });
  useEffect(() => {
    if (!term) return;
    let current = true;
    let quiet: number | undefined;
    async function run() {
      try {
        const options = {
          caseSensitive: exact,
          documentId: id,
          metadata: !id,
          perDocument: id ? 1000 : 8,
        };
        let data = await index.search(term, {
          ...options,
          mode: id && !wholeWords ? "substring" : "words",
          order: id ? "source" : "rank",
        });
        if (!current) return;
        const partial = !id && !data.total && term.length >= 3 && !/["“”]/.test(term);
        if (partial) data = await index.search(term, { ...options, mode: "substring" });
        if (!current) return;
        const reply = { key, data, failed: false, partial: partial && !!data.total };
        // Show a positive match immediately. A brief gap between keystrokes
        // should not empty the entire list and preview.
        if (data.total) setReply(reply);
        else quiet = window.setTimeout(() => setReply(reply), 120);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (current) setReply({ key, data: empty, failed: true, partial: false });
      }
    }
    void run();
    return () => {
      current = false;
      window.clearTimeout(quiet);
    };
  }, [index, term, exact, id, key, wholeWords]);
  return {
    data: term ? reply.data : empty,
    partial: reply.partial,
    pending: !!term && reply.key !== key,
    failed: !!term && reply.key === key && reply.failed,
  };
}

function marked(text: string, ranges: SearchRange[], offset = 0, active?: SearchHit) {
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const span of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(span.start - offset, pos),
      end = span.end - offset;
    if (start >= end || start < 0 || end > text.length) continue;
    parts.push(
      text.slice(pos, start),
      <mark key={start} data-current={active?.start === span.start || undefined}>
        {text.slice(start, end)}
      </mark>,
    );
    pos = end;
  }
  return [...parts, text.slice(pos)];
}
function caption(doc: StudyDocument, hit: SearchHit) {
  const length = doc.passages.find((p) => p.id === hit.passageId)?.text.length ?? 0;
  return (
    <>
      {hit.snippetStart > 0 ? "… " : ""}
      {marked(hit.snippet, hit.ranges, hit.snippetStart)}
      {hit.snippetStart + hit.snippet.length < length ? " …" : ""}
    </>
  );
}

function Case({ query, change }: { query: Query; change: (q: Query) => void }) {
  return (
    <button
      className="case tool"
      title="Match case"
      type="button"
      aria-label="Match case"
      aria-pressed={query.exact}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => change({ ...query, exact: !query.exact })}
    >
      Aa
    </button>
  );
}
function chapter(name?: string) {
  return name && /^(?:[IVX]+|[0-9]+)$/.test(name) ? "Chapter " + name : name;
}

function Reading({ doc, hits, at }: { doc: StudyDocument; hits: SearchHit[]; at: number }) {
  const body = useRef<HTMLDivElement>(null);
  const selected = hits[at];
  useEffect(() => {
    const root = body.current!;
    const observer = new IntersectionObserver(
      ([entry]) => {
        root.toggleAttribute("data-heading-hidden", !entry.isIntersecting);
      },
      { root },
    );
    observer.observe(root.querySelector("h2")!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const box = body.current!;
    const current = box.querySelector<HTMLElement>("[data-current]");
    // A list preview can be hidden while an open passage is restored.
    // Measure it again once it has space, including after a font swap.
    const position = () => {
      if (!box.clientHeight) return;
      const top = current
        ? box.scrollTop + current.getBoundingClientRect().top - box.getBoundingClientRect().top
        : 0;
      box.scrollTop = top > box.clientHeight - 86 ? top - box.clientHeight * 0.35 : 0;
      box.toggleAttribute("data-scrolled", box.scrollTop > 1);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(box.querySelector("article")!);
    return () => observer.disconnect();
  }, [doc, selected]);
  return (
    <div
      ref={body}
      className="reading"
      onScroll={(event) =>
        event.currentTarget.toggleAttribute("data-scrolled", event.currentTarget.scrollTop > 1)
      }
      tabIndex={0}
      aria-label="Reading context"
    >
      <article>
        <div className="byline">
          {doc.publication && <>{doc.publication} · </>}
          {doc.author}
        </div>
        <h2>{doc.title}</h2>
        {doc.passages.map((p, i) => {
          const ranges = hits.filter((h) => h.passageId === p.id).flatMap((h) => h.ranges);
          return (
            <div key={p.id}>
              {p.section && p.section !== doc.passages[i - 1]?.section && (
                <h3>{chapter(p.section)}</h3>
              )}
              <p>
                {marked(p.text, ranges, 0, selected?.passageId === p.id ? selected : undefined)}
              </p>
            </div>
          );
        })}
      </article>
    </div>
  );
}

function Within({
  index,
  doc,
  initial,
  back,
  kind,
  origin,
  partial,
}: {
  partial: boolean;
  origin?: SearchHit;
  index: Pick<SearchClient, "search">;
  doc: StudyDocument;
  initial: Query;
  back: () => void;
  kind: Props["kind"];
}) {
  const [q, setQ] = useState(origin ? initial : { ...initial, text: "" });
  const [stepAt, move] = useState<number>();
  // Carry the selected global occurrence into source order. A new query
  // typed in this document uses Find's substring semantics.
  const { data, pending, failed } = useResults(
    index,
    q,
    doc.id,
    q.text === initial.text && !partial,
  );
  const hits = data.groups[0]?.hits ?? [];
  const total = hits.length;
  const at =
    stepAt ??
    Math.max(
      0,
      hits.findIndex((hit) => hit.passageId === origin?.passageId && hit.start === origin.start),
    );
  const field = useRef<HTMLInputElement>(null);
  function edit(next: Query) {
    setQ(next);
    move(0);
  }
  function step(by: number) {
    if (!pending && total) move((at + total + by) % total);
  }
  return (
    <section
      className="within"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          back();
        } else if (
          e.target === field.current &&
          ["Enter", "ArrowUp", "ArrowDown"].includes(e.key)
        ) {
          e.preventDefault();
          step(e.key === "ArrowUp" || e.shiftKey ? -1 : 1);
        }
      }}
    >
      <div className="inner-bar">
        <button aria-label="Back to results" className="back tool" onClick={back}>
          <ArrowLeft size={20} />
          <span>Results</span>
        </button>
        <div className="query-holder">
          <Search size={16} />
          <input
            type="search"
            ref={field}
            autoComplete="off"
            spellCheck={false}
            aria-label={"Find in this " + kind}
            placeholder={"Find in " + kind}
            value={q.text}
            onChange={(e) => edit({ ...q, text: e.target.value })}
          />
          <Case query={q} change={edit} />
        </div>
        <span role="status" className="number">
          {failed
            ? "Error"
            : pending
              ? "…"
              : total
                ? at + 1 + " / " + total
                : q.text.trim()
                  ? "None"
                  : ""}
        </span>
        <button
          className="tool"
          aria-label="Previous match"
          onClick={() => step(-1)}
          disabled={!total || pending}
        >
          <ChevronUp size={18} />
        </button>
        <button
          className="tool"
          aria-label="Next match"
          onClick={() => step(1)}
          disabled={!total || pending}
        >
          <ChevronDown size={18} />
        </button>
      </div>
      <div className="context-title">{doc.title}</div>
      <Reading doc={doc} hits={hits} at={at} />
    </section>
  );
}

// Only effects start the worker. Replaying a mount gets a fresh client.
function session(documents: StudyDocument[]) {
  let client: SearchClient | undefined;
  const start = () => (client ??= new SearchClient(documents));
  return {
    start,
    search: ((term, options) => start().search(term, options)) satisfies SearchClient["search"],
    dispose() {
      client?.dispose();
      client = undefined;
    },
  };
}

export function Find(props: Props) {
  const index = useMemo(() => session(props.documents), [props.documents]);
  useEffect(() => {
    index.start();
    return () => index.dispose();
  }, [index]);
  return <Workspace key={props.kind} {...props} index={index} />;
}
function Workspace({
  documents,
  kind,
  brand,
  art,
  examples,
  index,
}: Props & { index: Pick<SearchClient, "search"> }) {
  const books = kind === "book";

  const byId = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const [query, setQuery] = useState<Query>(
    () =>
      history.state?.query ?? {
        text: new URLSearchParams(location.search).get("q") ?? "",
        exact: false,
      },
  );
  const [chosen, choose] = useState<number>(() => history.state?.chosen ?? 0);
  const [open, setOpen] = useState<StudyDocument | undefined>(() =>
    byId.get(history.state?.reading),
  );
  const restoredTop = useRef<number | undefined>(history.state?.top);
  const field = useRef<HTMLInputElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  function stopHover() {
    window.clearTimeout(hoverTimer.current);
  }
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const list = useRef<HTMLDivElement>(null);
  const { data, pending, failed, partial } = useResults(index, query);
  const searching = !!query.text.trim();
  const rows =
    searching && (!pending || data.total > 0)
      ? data.groups.map((group) => ({
          doc: byId.get(group.id)!,
          hits: group.hits,
          total: group.total,
        }))
      : documents.map((doc) => ({ doc, hits: [] as SearchHit[], total: 0 }));
  const selected = rows[chosen] ?? rows[0];
  // A quick Return applies to the response for this edit, never the old list.
  const submitted = useRef(false);
  useEffect(() => {
    if (pending || !submitted.current) return;
    submitted.current = false;
    list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.click();
  }, [pending]);
  function change(q: Query) {
    submitted.current = false;
    stopHover();
    setQuery(q);
    choose(0);
    restoredTop.current = 0;
    list.current?.scrollTo(0, 0);
  }
  function read(doc: StudyDocument) {
    if (pending) return;
    stopHover();
    const position = rows.findIndex((row) => row.doc.id === doc.id);
    choose(position);
    const entry = { query, chosen: position, top: list.current?.scrollTop };
    // Save the list once, leaving typed text out of URLs and server logs.
    history.replaceState(entry, "", location.pathname);
    history.pushState({ ...entry, reading: doc.id }, "");
    setOpen(doc);
  }
  useLayoutEffect(() => {
    if (pending) return;
    if (!open && restoredTop.current !== undefined && list.current) {
      list.current.scrollTop = restoredTop.current;
      restoredTop.current = undefined;
    }
    if (open && matchMedia("(pointer:fine)").matches)
      document.querySelector<HTMLElement>(".within input")?.focus({ preventScroll: true });
  }, [open, pending, query, data]);
  useEffect(() => {
    if (open) return;
    function onLeave() {
      if (!history.state?.reading)
        history.replaceState(
          { query, chosen, top: list.current?.scrollTop },
          "",
          location.pathname,
        );
    }
    window.addEventListener("pagehide", onLeave);
    return () => window.removeEventListener("pagehide", onLeave);
  }, [query, chosen, open]);
  useEffect(() => {
    function pop(e: PopStateEvent) {
      const next = byId.get(e.state?.reading);
      if (e.state?.query) setQuery(e.state.query);
      choose(e.state?.chosen ?? 0);
      restoredTop.current = e.state?.top;
      setOpen(next);
      if (!next && matchMedia("(pointer:fine)").matches)
        requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    }
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape" && history.state?.reading) {
        e.preventDefault();
        history.back();
        return;
      }
      if (e.key === "/" && e.target instanceof HTMLInputElement) return;
      if (e.key !== "/" && !((e.metaKey || e.ctrlKey) && e.key === "f")) return;
      e.preventDefault();
      const input = document.querySelector<HTMLInputElement>(".within input") ?? field.current;
      input?.focus();
      input?.select();
    }
    window.addEventListener("popstate", pop);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("keydown", keys);
    };
  }, [byId]);
  return (
    <main
      data-palette={books ? undefined : "Arctic"}
      data-search={searching || undefined}
      className={"study " + (books ? "library" : "shelf-study")}
    >
      <section className="browser" hidden={!!open}>
        <header>
          {brand}
          <div className="query-holder">
            <Search size={books ? 19 : 17} strokeWidth={1.75} />
            <input
              type="search"
              role="combobox"
              aria-label={books ? "Search books" : "Search articles"}
              placeholder={books ? "Search books and passages" : "Search articles"}
              value={query.text}
              ref={field}
              onBlur={() => {
                submitted.current = false;
              }}
              aria-expanded={!!rows.length}
              aria-controls="results"
              aria-autocomplete="list"
              aria-activedescendant={selected && !pending ? "row-" + selected.doc.id : undefined}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              onChange={(e) => change({ ...query, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  if (query.text) change({ ...query, text: "" });
                  else field.current?.blur();
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (pending) submitted.current = true;
                  else if (selected) read(selected.doc);
                }
                if (!pending && rows.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  stopHover();
                  const i = (chosen + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length;
                  choose(i);
                  document
                    .getElementById("row-" + rows[i]!.doc.id)
                    ?.scrollIntoView({ block: "nearest" });
                }
              }}
            />
            <Case query={query} change={change} />
            {query.text ? (
              <button
                type="button"
                className="tool"
                aria-label="Clear search"
                onClick={() => {
                  change({ ...query, text: "" });
                  field.current?.focus();
                }}
              >
                <X size={18} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
        </header>
        <div className="split">
          <div className="left">
            <div className="summary" role="status">
              {searching ? (
                data.total ? (
                  <span>
                    {partial && "Partial · "}
                    {data.total} {data.total === 1 ? "match" : "matches"} in {data.matchedDocuments}{" "}
                    {kind}
                    {data.matchedDocuments === 1 ? "" : "s"}
                  </span>
                ) : null
              ) : (
                <div className="examples">
                  {examples.map((text) => (
                    <button
                      key={text}
                      onClick={() => {
                        change({ ...query, text });
                        field.current?.focus();
                        field.current?.select();
                      }}
                    >
                      <Search size={13} />
                      {text}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div
              className="matches"
              ref={list}
              id="results"
              role="listbox"
              aria-label="Results"
              aria-busy={pending}
            >
              {rows.map(({ doc, total, hits }, i) => {
                const body = hits.find((hit) => hit.field === "body");
                const title = hits.find((h) => h.field === "title");
                const author = hits.find((h) => h.field === "author");
                const section = doc.passages.find((p) => p.id === body?.passageId)?.section;
                return (
                  <button
                    role="option"
                    aria-selected={chosen === i}
                    className="result"
                    key={doc.id}
                    id={"row-" + doc.id}
                    disabled={pending}
                    onClick={() => read(doc)}
                    onFocus={() => choose(i)}
                    onPointerMove={(e) => {
                      if (!e.movementX && !e.movementY) return;
                      stopHover();
                      if (e.pointerType === "mouse" && !pending)
                        hoverTimer.current = window.setTimeout(() => choose(i), 185);
                    }}
                    onPointerLeave={stopHover}
                  >
                    <span className="identity">
                      {art ? art(doc) : <img src={doc.image} alt="" />}
                      <span className="names">
                        <strong>{marked(doc.title, title?.ranges ?? [])}</strong>
                        <small>
                          {doc.publication && <>{doc.publication} · </>}
                          {marked(doc.author, author?.ranges ?? [])}
                        </small>
                      </span>
                      {total > 1 && <span className="tally">{total}</span>}
                    </span>
                    {body && <span className="extract">{caption(doc, body)}</span>}
                    {section && <span className="chapter">{chapter(section)}</span>}
                  </button>
                );
              })}
            </div>
            {!pending && !rows.length && (
              <div className="no-hit">
                {failed
                  ? "Search unavailable"
                  : query.exact
                    ? "No matches with this capitalization."
                    : "No matches. Try fewer words."}
              </div>
            )}
          </div>
          {selected && !open && (
            <div className="preview">
              <div className="running">
                <span>{selected.doc.title}</span>
                <button disabled={pending} onClick={() => read(selected.doc)} className="enter">
                  Open {kind}
                  <ArrowUpRight size={15} />
                </button>
              </div>
              <Reading
                doc={selected.doc}
                hits={selected.hits.filter((h) => h.field === "body")}
                at={0}
              />
            </div>
          )}
        </div>
      </section>
      {open && !pending && (
        <Within
          index={index}
          doc={open}
          partial={partial}
          origin={rows.find((row) => row.doc.id === open.id)?.hits.find((h) => h.field === "body")}
          initial={query}
          back={() => history.back()}
          kind={kind}
        />
      )}
    </main>
  );
}
