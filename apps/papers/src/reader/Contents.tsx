import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Picker } from "../Quick";
import type { Stop } from "./sections";
import { Delayed } from "../ui";

type Bookmark = NonNullable<Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>>[number];
type Section = {
  title: string;
  detail?: string;
  depth: number;
  go: () => void;
  page?: number;
  dest?: Bookmark["dest"];
  heading?: number;
};
export type Source =
  | {
      pdf: true;
      doc?: PDFDocumentProxy;
      jump: (n: number, offset: number) => void;
      fallback: (doc: PDFDocumentProxy, active: () => boolean) => Promise<Stop[]>;
    }
  | { pdf: false; body: RefObject<HTMLDivElement | null>; ready?: HTMLElement };

async function resolveBookmark(doc: PDFDocumentProxy, name: Bookmark["dest"]) {
  const dest = typeof name === "string" ? await doc.getDestination(name) : name;
  if (!Array.isArray(dest) || !dest.length) return;
  const page = (typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0])) + 1;
  if (!Number.isInteger(page) || page < 1 || page > doc.numPages) return;
  const kind = dest[1]?.name;
  const top = kind === "XYZ" ? dest[3] : kind === "FitH" || kind === "FitBH" ? dest[2] : undefined;
  if (typeof top !== "number" || !Number.isFinite(top)) return { page, offset: 0 };
  const view = (await doc.getPage(page)).getViewport({ scale: 1 });
  const [, y] = view.convertToViewportPoint(0, top);
  return { page, offset: Math.max(0, Math.min(0.98, y / view.height - 0.05)) };
}

const headings = "h1,h2,h3,h4,h5,h6";

// Use only known destinations. Asking PDF.js for every named destination
// or rendering every page here makes opening a long outline expensive.
function onPage(doc: PDFDocumentProxy, section: Section, page: number) {
  if (section.page) return section.page === page;
  const dest = section.dest;
  if (!Array.isArray(dest)) return false;
  const ref = dest[0];
  return (typeof ref === "number" ? ref + 1 : doc.cachedPageNumber(ref)) === page;
}

function useArticleSection(
  body: RefObject<HTMLDivElement | null> | undefined,
  rows: Section[] | undefined,
) {
  const [section, set] = useState<Section>();
  const selectedTop = useRef<number>(undefined);
  const choose = useCallback(
    (row: Section) => {
      row.go();
      const scroller = body?.current?.closest(".article-scroll");
      if (!scroller) return;
      // Last headings often share the same clamped scroll position. Keep
      // the one the reader picked until they scroll away.
      selectedTop.current = scroller.scrollTop;
      set(row);
    },
    [body],
  );
  useLayoutEffect(() => {
    const root = body?.current;
    const scroller = root?.closest<HTMLElement>(".article-scroll");
    if (!root || !scroller || !rows?.length) return;
    const positions: { top: number; row: Section }[] = [];
    let end = 0;
    let last: Section | undefined;
    const update = () => {
      // One scroll offset read and a binary search. Never walk all the
      // headings or measure their layout while a reader is scrolling.
      const y = scroller.scrollTop;
      if (selectedTop.current === y) return;
      const moved = selectedTop.current !== undefined;
      selectedTop.current = undefined;
      // Reaching the bottom by hand should select even a short final
      // section whose heading cannot reach the top of the viewport.
      const top = end > 1 && y >= end - 1 ? Infinity : y + 80;
      let low = 0;
      let high = positions.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (positions[mid].top <= top) low = mid + 1;
        else high = mid;
      }
      const current = positions[Math.max(0, low - 1)]?.row;
      if (!moved && last === current) return;
      last = current;
      set(current);
    };
    const measure = () => {
      // The prose nodes can be replaced when highlights change.
      const elements = root.querySelectorAll<HTMLElement>(headings);
      const origin = scroller.scrollTop - scroller.getBoundingClientRect().top;
      end = scroller.scrollHeight - scroller.clientHeight;
      positions.length = 0;
      for (const row of rows) {
        const target = elements[row.heading ?? 0];
        if (target?.getClientRects().length)
          positions.push({ top: target.getBoundingClientRect().top + origin, row });
      }
      update();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root.closest("article") ?? root);
    observer.observe(scroller);
    scroller.addEventListener("scroll", update, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [body, rows]);
  return [section, choose] as const;
}

const Outline = memo(function Outline({
  entries,
  current,
  choose,
  error,
}: {
  entries?: Section[];
  current?: Section;
  choose: (item: Section) => void;
  error: string;
}) {
  const list = useRef<HTMLElement>(null);
  const [focusedRow, focus] = useState<Section>();
  const tabStop =
    focusedRow && entries?.includes(focusedRow) ? focusedRow : (current ?? entries?.[0]);
  // Build the labels only when the document changes. Recreating thousands
  // of outline buttons on every heading crossing costs entire scroll frames.
  const buttons = useMemo(() => {
    const nodes = new Map<Section, HTMLButtonElement>();
    if (!entries) return { nodes, children: [] };
    const base = entries.reduce((level, row) => Math.min(level, row.depth), 5);
    const widths: number[] = [];
    const parts = entries.map((row) => {
      const match = /^(\d{1,2}(?:\.\d{1,2})*[.)]?)\s+(.+)$/u.exec(row.title);
      const number = match?.[1];
      const depth = Math.min(4, row.depth - base);
      if (number) widths[depth] = Math.max(widths[depth] ?? 0, number.length);
      return { row, number, title: match?.[2] ?? row.title, depth };
    });
    const children = parts.map(({ row, number, title, depth }, index) => (
      <button
        key={index}
        ref={(node) => {
          if (node) nodes.set(row, node);
          else nodes.delete(row);
        }}
        tabIndex={-1}
        onFocus={() => focus(row)}
        style={{ paddingInlineStart: 10 + depth * 16 }}
        onClick={() => choose(row)}
      >
        {widths[depth] && (
          <span className="outline-number" style={{ width: widths[depth] + "ch" }}>
            {number}
          </span>
        )}
        <span>
          {title}
          {row.detail && <small>{row.detail}</small>}
        </span>
      </button>
    ));
    return { nodes, children };
  }, [entries, choose]);
  // Only the previously active and newly active rows change. Focus can
  // move independently while using arrow keys to explore the outline.
  useLayoutEffect(() => {
    const active = current && buttons.nodes.get(current);
    if (!active) return;
    active.setAttribute("aria-current", "location");
    if (!list.current?.contains(document.activeElement))
      active.scrollIntoView({ block: "nearest" });
    return () => active.removeAttribute("aria-current");
  }, [buttons, current]);
  useLayoutEffect(() => {
    const stop = tabStop && buttons.nodes.get(tabStop);
    if (!stop) return;
    stop.setAttribute("tabindex", "0");
    return () => stop.setAttribute("tabindex", "-1");
  }, [buttons, tabStop]);
  return (
    <div className="outline-pane">
      <nav
        className="outline-list"
        aria-label="Sections"
        ref={list}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) focus(undefined);
        }}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          const focused = event.target;
          if (!(focused instanceof HTMLButtonElement)) return;
          const parent = event.currentTarget;
          const target =
            event.key === "ArrowDown"
              ? focused.nextElementSibling
              : event.key === "ArrowUp"
                ? focused.previousElementSibling
                : event.key === "Home"
                  ? parent.querySelector("button")
                  : event.key === "End"
                    ? parent.lastElementChild
                    : undefined;
          if (target === undefined) return;
          event.preventDefault();
          if (target instanceof HTMLButtonElement) target.focus();
        }}
      >
        {error && <p role="alert">{error}</p>}
        {!entries ? (
          <Delayed>
            <p role="status">Looking for sections…</p>
          </Delayed>
        ) : (
          !entries.length && <p>No outline in this document.</p>
        )}
        {buttons.children}
      </nav>
    </div>
  );
});

export function Contents({
  source,
  close,
  page,
}: {
  source: Source;
  close: () => void;
  page?: number;
}) {
  const [query, type] = useState("");
  const [error, fail] = useState("");
  const [bookmarks, set] = useState<Section[]>();
  const [chosen, pick] = useState<{ row: Section; page: number }>();
  const doc = source.pdf ? source.doc : undefined;
  const jump = source.pdf ? source.jump : undefined;
  const alternate = source.pdf ? source.fallback : undefined;
  const body = source.pdf ? undefined : source.body;
  const article = source.pdf ? undefined : source.ready;
  const move = useRef(jump);
  useLayoutEffect(() => {
    move.current = jump;
  }, [jump]);
  useEffect(() => {
    let active = true;
    let request = 0;
    const missing = () => {
      if (active) fail("This bookmark has no readable destination.");
    };
    if (doc) {
      async function go(row: Section, dest: Bookmark["dest"]) {
        const id = ++request;
        try {
          const spot = await resolveBookmark(doc!, dest);
          if (!active || id !== request) return;
          if (!spot) return missing();
          fail("");
          pick({ row, page: spot.page });
          move.current?.(spot.page, spot.offset);
          close();
        } catch {
          if (id === request) missing();
        }
      }
      void doc
        .getOutline()
        .catch(() => null)
        .then(async (list) => {
          if (!active) return;
          const sections: Section[] = [];
          // Resolve named destinations on demand. A large outline should never
          // require loading every page to open this picker.
          const pending = (list ?? []).map((item) => ({ item, depth: 0 })).reverse();
          while (pending.length) {
            const { item, depth } = pending.pop()!;
            const title = item.title.trim();
            if (title && item.dest) {
              const row: Section = {
                title,
                depth,
                dest: item.dest,
                go: () => void go(row, item.dest),
              };
              sections.push(row);
            }
            for (let i = item.items.length - 1; i >= 0; i--)
              pending.push({ item: item.items[i] as Bookmark, depth: depth + 1 });
          }
          if (!sections.length && alternate) {
            const stops = await alternate(doc, () => active);
            if (!active) return;
            for (const target of stops) {
              const row: Section = {
                ...target,
                go: () => {
                  pick({ row, page: target.page });
                  move.current?.(target.page, target.offset);
                  close();
                },
              };
              sections.push(row);
            }
          }
          set(sections);
        })
        .catch(() => {
          if (active) set([]);
        });
    }
    return () => {
      active = false;
    };
  }, [doc, alternate, close]);
  const entries = useMemo(() => {
    if (!article || !body) return bookmarks;

    const titles = Array.from(article.querySelectorAll<HTMLElement>(headings));
    const rows: Section[] = [];
    for (const [index, el] of titles.entries()) {
      const title = el.textContent.trim().replace(/\s+/g, " ");
      if (!title) continue;
      rows.push({
        title,
        depth: Number(el.tagName[1]) - 1,
        heading: index,
        go: () => {
          const target = body.current?.querySelectorAll<HTMLElement>(headings)[index];
          if (target) {
            const fold = target.closest("details");
            if (fold) fold.open = true;
            target.scrollIntoView({ block: "start" });
          }
          close();
        },
      });
    }
    if (!rows.length)
      rows.push({
        title: "Beginning of article",
        depth: 0,
        go: () => {
          body.current?.closest(".article-scroll")?.scrollTo({ top: 0 });
          close();
        },
      });
    return rows;
  }, [article, body, bookmarks, close]);
  const [currentArticle, choose] = useArticleSection(
    page !== undefined ? body : undefined,
    entries,
  );
  const currentPdf = useMemo(() => {
    if (!doc || page === undefined || !entries) return;
    if (chosen?.page === page && entries.includes(chosen.row)) return chosen.row;
    return entries.find((section) => onPage(doc, section, page));
  }, [entries, doc, page, chosen]);
  const options = useMemo(() => {
    if (page !== undefined) return [];
    const q = query.trim().toLocaleLowerCase();
    const words = q.split(/\s+/);
    const list = (entries ?? []).filter((e) =>
      words.every((w) => (e.title + " " + (e.detail ?? "")).toLocaleLowerCase().includes(w)),
    );
    const n = Number(q);
    if (doc && jump && /^\d+$/.test(q) && n >= 1 && n <= doc.numPages)
      list.unshift({
        title: "Page " + n,
        depth: 0,
        go: () => {
          jump(n, 0);
          close();
        },
      });
    return list.map((e, i) => ({
      key: String(i),
      title: e.title,
      detail: e.detail,
      depth: q ? 0 : e.depth,
      choose: e.go,
    }));
  }, [entries, query, doc, jump, close, page]);
  const fallback = !entries ? (
    <Delayed>Looking for sections…</Delayed>
  ) : doc && !entries.length ? (
    "This PDF has no bookmarks. Enter a page from 1 to " + doc.numPages + "."
  ) : (
    "No matching sections."
  );
  if (page !== undefined)
    return (
      <Outline
        entries={entries}
        current={doc ? currentPdf : (currentArticle ?? entries?.[0])}
        choose={choose}
        error={error}
      />
    );
  return (
    <Picker
      title="Go to section"
      kind="sections"
      label="Find a section"
      close={close}
      type={(q) => {
        type(q);
        fail("");
      }}
      query={query}
      placeholder={source.pdf ? "Section title or page number" : "Section title"}
      list={options}
      empty={fallback}
      message={error}
    />
  );
}
