import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { capture, limitReading, type Place } from "./place";
import {
  EyeOff,
  CircleX,
  List,
  Check,
  ArrowUpRight,
  ArrowLeft,
  Search,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { SearchClient } from "@workbench/search/client";
import {
  type SearchDocument,
  type SearchOptions,
  type SearchHit,
  type SearchRange,
  type SearchResults,
} from "@workbench/search";

export interface StudyDocument extends SearchDocument {
  title: string;
  author: string;
  publication?: string;
  resume?: string;
  image: string;
  passages: { id: string; text: string; section?: string; sectionId?: string }[];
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
  bounds?: SearchOptions["window"],
) {
  const term = text.trim();
  const scope = JSON.stringify([id, bounds]);
  const key = JSON.stringify([term, exact, wholeWords, scope]);
  const [reply, setReply] = useState({
    key: "",
    scope: "",
    data: empty,
    failed: false,
    partial: false,
  });
  useEffect(() => {
    if (!term) return;
    let current = true;

    async function run() {
      try {
        const options = {
          caseSensitive: exact,
          documentId: id,
          window: bounds,
          metadata: !id,
          perDocument: id ? 1000 : 8,
        };
        let data = await index.search(term, {
          ...options,
          mode: id && !wholeWords ? "substring" : "words",
          order: id ? "source" : "rank",
        });
        if (!current) return;
        const partial = !id && !data.total && !/["“”]/.test(term);
        if (partial) data = await index.search(term, { ...options, mode: "substring" });
        if (!current) return;
        const reply = { key, scope, data, failed: false, partial: partial && !!data.total };
        setReply(reply);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (current) setReply({ key, scope, data: empty, failed: true, partial: false });
      }
    }
    void run();
    return () => {
      current = false;
    };
  }, [index, term, exact, id, key, scope, wholeWords, bounds]);
  return {
    data: term && reply.scope === scope ? reply.data : empty,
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

function Reading({
  doc,
  hits,
  at,
  start,
  scroll,
}: {
  doc: StudyDocument;
  hits: SearchHit[];
  at: number;
  start?: string;
  scroll?: number;
}) {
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
    const resume =
      start &&
      [...box.querySelectorAll<HTMLElement>("[data-passage]")].find(
        (row) => row.dataset.passage === start,
      );
    // A list preview can be hidden while an open passage is restored.
    // Measure it again once it has space, including after a font swap.
    const position = () => {
      if (!box.clientHeight) return;
      const top = current
        ? box.scrollTop + current.getBoundingClientRect().top - box.getBoundingClientRect().top
        : 0;
      box.scrollTop =
        !current && scroll !== undefined
          ? scroll
          : !current && resume
            ? box.scrollTop +
              resume.getBoundingClientRect().top -
              box.getBoundingClientRect().top -
              24
            : top > box.clientHeight - 86
              ? top - box.clientHeight * 0.35
              : 0;
      box.toggleAttribute("data-scrolled", box.scrollTop > 1);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(box.querySelector("article")!);
    return () => observer.disconnect();
  }, [doc, selected, start, scroll]);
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
            <div key={p.id} data-passage={p.id}>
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
  fromResults,
}: {
  partial: boolean;
  origin?: SearchHit;
  index: Pick<SearchClient, "search">;
  doc: StudyDocument;
  initial: Query;
  back: () => void;
  kind: Props["kind"];
  fromResults: boolean;
}) {
  const book = kind === "book";
  const [q, setQ] = useState(origin ? initial : { ...initial, text: "" });
  const [stepAt, move] = useState<number>();
  const [finding, setFinding] = useState(fromResults);
  const [list, setList] = useState(false);
  const [onlyChapter, restrict] = useState(false);
  const [safe, protect] = useState(false);
  const [place, pin] = useState<Place | undefined>(() => {
    if (!fromResults || !book) return;
    const i = Math.max(
      0,
      doc.passages.findIndex((p) => p.id === doc.resume),
    );
    const hit = doc.passages.findIndex((p) => p.id === origin?.passageId);
    return {
      chapter: hit >= 0 ? hit : i,
      last: i,
      end: doc.resume ? doc.passages[i]!.text.length : 0,
      top: 0,
    };
  });
  const pane = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const view = useMemo(
    () => (place ? limitReading(doc, place, onlyChapter, safe) : { doc, window: undefined }),
    [doc, place, onlyChapter, safe],
  );
  const { data, pending, failed } = useResults(
    index,
    finding ? q : { ...q, text: "" },
    doc.id,
    !!origin && q.text === initial.text && !partial,
    view.window,
  );
  const hits = data.groups[0]?.hits ?? [];
  const total = hits.length;
  const at =
    stepAt !== undefined && stepAt < total
      ? stepAt
      : Math.max(
          0,
          hits.findIndex((h) => h.passageId === origin?.passageId && h.start === origin.start),
        );
  const section = (hit?: SearchHit) =>
    chapter(view.doc.passages.find((p) => p.id === hit?.passageId)?.section);
  const activeChapter =
    place && (!safe || place.chapter <= place.last)
      ? chapter(doc.passages[place.chapter]?.section)
      : undefined;
  const openedHere = !fromResults;
  const submit = useRef(false);
  const edit = (next: Query) => {
    submit.current = false;
    setQ(next);
    move(0);
    if (openedHere) setList(true);
  };
  function start() {
    if (!finding) {
      const root = pane.current!.querySelector<HTMLElement>(".reading")!;
      pin(capture(root));
      setFinding(true);

      setList(true);
    } else {
      setList(true);
      field.current?.focus();
      field.current?.select();
    }
  }
  function close() {
    submit.current = false;
    if (!openedHere) {
      back();
      return;
    }
    setFinding(false);
    setList(false);
  }
  function jump(i: number) {
    move(i);
    setList(false);
    if (matchMedia("(max-width:809px)").matches) field.current?.blur();
  }
  function step(by: number) {
    if (!pending && total) move((at + total + by) % total);
  }
  useLayoutEffect(() => {
    if (finding && openedHere) {
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    } else if (!finding && place) trigger.current?.focus({ preventScroll: true });
  }, [finding, openedHere, place]);
  useLayoutEffect(() => {
    if (submit.current && !pending) {
      submit.current = false;
      if (list && total) current.current?.click();
    }
    if (list) current.current?.scrollIntoView({ block: "nearest" });
  }, [list, at, data, pending, total]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      if (
        (e.key === "/" && !(e.target instanceof HTMLInputElement)) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f")
      ) {
        e.preventDefault();
        start();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (finding) close();
        else back();
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  const heading = book ? "Library" : "Inbox";
  const findLabel = "Find in this " + kind;
  const controls = (
    <>
      <span role="status" className="number" data-empty={(list && !pending && !total) || undefined}>
        {failed
          ? "Error"
          : pending
            ? "…"
            : total
              ? at + 1 + " / " + total + (data.total > total ? "+" : "")
              : q.text.trim()
                ? "No matches"
                : ""}
      </span>
      <button
        className="tool"
        aria-label="Previous match"
        onClick={() => step(-1)}
        disabled={!total || pending}
      >
        <ChevronUp size={19} />
      </button>
      <button
        className="tool"
        aria-label="Next match"
        onClick={() => step(1)}
        disabled={!total || pending}
      >
        <ChevronDown size={19} />
      </button>
    </>
  );
  const excerpt = (
    <Reading
      doc={finding ? view.doc : doc}
      hits={finding ? hits : []}
      at={at}
      start={!finding ? doc.resume : place ? doc.passages[place.chapter]?.id : undefined}
      scroll={!finding ? place?.top : undefined}
    />
  );
  return (
    <section
      className="within"
      ref={pane}
      data-list={(finding && list) || undefined}
      data-finding={finding || undefined}
    >
      {!finding ? (
        <div className="book-nav">
          <button className="tool back" onClick={back} aria-label={"Back to " + heading}>
            <ArrowLeft size={20} />
          </button>
          <span>{doc.title}</span>
          <button
            className="tool"
            ref={trigger}
            onClick={start}
            title={findLabel + " (⌘F)"}
            aria-label={findLabel}
          >
            <Search size={20} strokeWidth={1.7} />
          </button>
        </div>
      ) : (
        <div className="find-tools">
          <div className="inner-bar">
            {!openedHere && (
              <button aria-label="Back to results" className="back tool" onClick={back}>
                <ArrowLeft size={20} />
              </button>
            )}
            <div className="query-holder">
              <Search size={17} strokeWidth={1.7} />
              <input
                ref={field}
                type="search"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-label={findLabel}
                placeholder={"Find in " + kind}
                value={q.text}
                onChange={(e) => edit({ ...q, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) {
                    e.preventDefault();
                    if (e.key === "Enter" && list && !e.shiftKey) {
                      if (pending) submit.current = true;
                      else if (total) jump(at);
                    } else step(e.key === "ArrowUp" || e.shiftKey ? -1 : 1);
                  }
                }}
              />
              {q.text && (
                <button
                  className="tool clear"
                  aria-label="Clear"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    edit({ ...q, text: "" });
                    field.current?.focus();
                  }}
                >
                  <CircleX size={16} strokeWidth={1.7} />
                </button>
              )}
              <Case query={q} change={edit} />
            </div>
            {openedHere && (
              <button className="tool" aria-label="Close search" onClick={close}>
                <X size={20} />
              </button>
            )}
          </div>
          {book && place && (
            <div className="scopes">
              <div className="switch" role="group" aria-label="Search scope">
                {[false, true].map((value) => (
                  <button
                    key={String(value)}
                    aria-pressed={onlyChapter === value}
                    title={value ? activeChapter : "Whole book"}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      restrict(value);
                      move(0);
                      setList(true);
                    }}
                  >
                    {value ? "This chapter" : "Book"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="safe"
                aria-pressed={safe}
                title={fromResults ? "Search up to your saved position" : "Search up to this page"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  protect(!safe);
                  move(0);
                  setList(true);
                }}
              >
                {safe ? <Check size={16} /> : <EyeOff size={16} />}Avoid spoilers
              </button>
            </div>
          )}
          <div className="steps" hidden={!q.text.trim()}>
            <button
              className="toggle-list"
              aria-pressed={list}
              disabled={list && !total}
              onClick={() => setList(!list)}
            >
              <List size={17} />
              {list ? "Show passage" : "Results"}
            </button>
            {controls}
          </div>
        </div>
      )}
      {finding && list && (
        <div className="occurrences" aria-label="Matches" aria-busy={pending}>
          {!q.text.trim() ? (
            <div className="guide">{onlyChapter && activeChapter ? activeChapter : doc.title}</div>
          ) : (
            !pending &&
            !total && (
              <div className="guide">
                {failed
                  ? "Search unavailable"
                  : safe
                    ? fromResults
                      ? "No matches up to your saved position."
                      : "No matches up to this page."
                    : onlyChapter
                      ? "No matches in this chapter."
                      : q.exact
                        ? "No matches with this capitalization."
                        : "No matches."}
              </div>
            )
          )}
          {hits.map((hit, i) => {
            const name = section(hit);
            return (
              <div key={hit.passageId + "-" + hit.start}>
                {name && name !== section(hits[i - 1]) && <h3>{name}</h3>}
                <button
                  ref={i === at ? current : undefined}
                  disabled={pending}
                  aria-current={i === at || undefined}
                  onClick={() => jump(i)}
                >
                  {hit.snippetStart > 0 ? "… " : ""}
                  {marked(hit.snippet, [hit], hit.snippetStart)}
                  {hit.snippetStart + hit.snippet.length <
                  (view.doc.passages.find((p) => p.id === hit.passageId)?.text.length ?? 0)
                    ? " …"
                    : ""}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {excerpt}
    </section>
  );
}

// Only effects start the worker. Replaying a mount gets a fresh client.
function session(documents: StudyDocument[]) {
  let client: SearchClient | undefined;
  const start = () =>
    (client ??= new SearchClient(
      documents,
      new Worker(new URL("./search.worker.js", import.meta.url), { type: "module" }),
    ));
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
  const params = new URLSearchParams(location.search);
  const [home, showHome] = useState(params.has("home"));
  const launched = useRef(home);
  const direct = params.get("read");

  const byId = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const [query, setQuery] = useState<Query>(
    () =>
      history.state?.query ?? {
        text: new URLSearchParams(location.search).get("q") ?? "",
        exact: false,
      },
  );
  // Keep the rendered search intact until there's a useful new query.
  // A single ideograph can be a word. Return explicitly submits a single letter.
  const [draft, setDraft] = useState<Query>();
  const inputQuery = draft ?? query;
  const [chosen, choose] = useState<number>(() => history.state?.chosen ?? 0);
  const [open, setOpen] = useState<StudyDocument | undefined>(() =>
    byId.get(history.state?.reading ?? direct),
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
  function type(q: Query) {
    if (
      /^[\p{L}\p{N}"]$/u.test(q.text.trim()) &&
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(q.text)
    ) {
      submitted.current = false;
      stopHover();
      setDraft(q);
    } else change(q);
  }
  function change(q: Query) {
    setDraft(undefined);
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
    const entry = {
      backHome: history.state?.backHome,
      query,
      chosen: position,
      top: list.current?.scrollTop,
    };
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
    if (open || home) return;
    function onLeave() {
      if (!history.state?.reading)
        history.replaceState(
          { backHome: history.state?.backHome, query, chosen, top: list.current?.scrollTop },
          "",
          location.pathname,
        );
    }
    window.addEventListener("pagehide", onLeave);
    return () => window.removeEventListener("pagehide", onLeave);
  }, [query, chosen, open, home]);
  useEffect(() => {
    function pop(e: PopStateEvent) {
      const params = new URLSearchParams(location.search);
      setDraft(undefined);
      const next = byId.get(e.state?.reading ?? params.get("read") ?? "");
      showHome(params.has("home"));
      launched.current = params.has("home");
      setQuery(e.state?.query ?? { text: "", exact: false });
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
      if (document.querySelector(".within")) return;
      if (new URLSearchParams(location.search).has("home")) {
        launch();
        return;
      }
      const input = field.current;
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
  function launch() {
    showHome(false);
    history.pushState({ backHome: true }, "", location.pathname);
  }
  useLayoutEffect(() => {
    if (!home && launched.current) {
      launched.current = false;
      field.current?.focus();
    }
  }, [home]);
  function toHome() {
    if (history.state?.backHome) {
      history.back();
      return;
    }
    change({ text: "", exact: false });
    history.replaceState({}, "", location.pathname + "?home");
    launched.current = true;
    showHome(true);
    setOpen(undefined);
  }
  return (
    <main
      data-palette={books ? undefined : "Arctic"}
      data-search={searching || undefined}
      className={"study " + (books ? "library" : "shelf-study")}
    >
      {home && !open && (
        <section className="home">
          <header>
            {books ? <h1>Library</h1> : brand}
            <button
              type="button"
              onClick={launch}
              className={"launch " + (books ? "tool" : "")}
              aria-label={books ? "Search books and passages" : "Search articles"}
              title="Search (/)"
            >
              <Search size={books ? 21 : 17} strokeWidth={1.7} />
              {!books && (
                <>
                  Search articles<kbd>/</kbd>
                </>
              )}
            </button>
          </header>
          <div className="titles">
            {documents.map((doc) => (
              <button
                key={doc.id}
                className="cover"
                onClick={() => {
                  history.pushState(
                    { backHome: true },
                    "",
                    location.pathname + "?read=" + encodeURIComponent(doc.id),
                  );
                  showHome(false);
                  launched.current = false;
                  setOpen(doc);
                }}
              >
                {books ? (
                  <img src={doc.image} alt={doc.title} />
                ) : (
                  <span className="identity">
                    {art?.(doc)}
                    <span className="names">
                      <small>
                        {doc.publication} · {doc.author}
                      </small>
                      <strong>{doc.title}</strong>
                    </span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="browser" hidden={!!open || home}>
        <header>
          <button
            type="button"
            className="tool global-back"
            onClick={toHome}
            aria-label={books ? "Back to Library" : "Back to Inbox"}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="query-holder">
            <Search size={books ? 19 : 17} strokeWidth={1.75} />
            <input
              type="search"
              role="combobox"
              aria-label={books ? "Search books" : "Search articles"}
              placeholder={books ? "Search books and passages" : "Search articles"}
              value={inputQuery.text}
              ref={field}
              onBlur={() => {
                submitted.current = false;
              }}
              aria-expanded={!!rows.length}
              aria-controls="results"
              aria-autocomplete="list"
              aria-description={draft ? "Press Enter to search for a single character" : undefined}
              aria-activedescendant={selected && !pending ? "row-" + selected.doc.id : undefined}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              onChange={(e) => type({ ...inputQuery, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  if (inputQuery.text) change({ ...inputQuery, text: "" });
                  else toHome();
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (draft) change(draft);
                  else if (pending) submitted.current = true;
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
            <Case query={inputQuery} change={type} />
            {inputQuery.text ? (
              <button
                type="button"
                className="tool"
                aria-label="Clear search"
                onClick={() => {
                  change({ ...inputQuery, text: "" });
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
          key={open.id}
          index={index}
          doc={open}
          partial={partial}
          origin={rows.find((row) => row.doc.id === open.id)?.hits.find((h) => h.field === "body")}
          initial={query}
          fromResults={!direct && !!query.text.trim()}
          back={direct ? toHome : () => history.back()}
          kind={kind}
        />
      )}
    </main>
  );
}
