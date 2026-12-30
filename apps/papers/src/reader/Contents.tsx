import { useEffect, useMemo, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Picker } from "../Quick";
import type { Stop } from "./sections";
import { Delayed, FilterField } from "../ui";

type Bookmark = NonNullable<Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>>[number];
type Section = { title: string; detail?: string; depth: number; go: () => void };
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

export function Contents({
  source,
  close,
  inline,
}: {
  source: Source;
  close: () => void;
  inline?: boolean;
}) {
  const [query, type] = useState("");
  const [error, fail] = useState("");
  const [bookmarks, set] = useState<Section[]>();
  const doc = source.pdf ? source.doc : undefined;
  const jump = source.pdf ? source.jump : undefined;
  const alternate = source.pdf ? source.fallback : undefined;
  const body = source.pdf ? undefined : source.body;
  const article = source.pdf ? undefined : source.ready;
  useEffect(() => {
    let active = true;
    const missing = () => {
      if (active) fail("This bookmark has no readable destination.");
    };
    if (doc && jump) {
      async function go(dest: Bookmark["dest"]) {
        try {
          const spot = await resolveBookmark(doc!, dest);
          if (!spot) return missing();
          if (!active) return;
          jump!(spot.page, spot.offset);
          close();
        } catch {
          missing();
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
            if (title && item.dest) sections.push({ title, depth, go: () => void go(item.dest) });
            for (let i = item.items.length - 1; i >= 0; i--)
              pending.push({ item: item.items[i] as Bookmark, depth: depth + 1 });
          }
          if (!sections.length && alternate) {
            const stops = await alternate(doc, () => active);
            if (!active) return;
            for (const target of stops)
              sections.push({
                ...target,
                go: () => {
                  jump(target.page, target.offset);
                  close();
                },
              });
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
  }, [doc, jump, alternate, close]);
  const entries = useMemo(() => {
    if (!article || !body) return bookmarks;
    const selector = "h1,h2,h3,h4,h5,h6";
    const titles = Array.from(article.querySelectorAll<HTMLElement>(selector));
    const rows: Section[] = [];
    for (const [index, el] of titles.entries()) {
      const title = el.textContent.trim().replace(/\s+/g, " ");
      if (!title) continue;
      rows.push({
        title,
        depth: Number(el.tagName[1]) - 1,
        go: () => {
          const target = body.current?.querySelectorAll<HTMLElement>(selector)[index];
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
  const options = useMemo(() => {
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
  }, [entries, query, doc, jump, close]);
  const fallback = !entries ? (
    <Delayed>Looking for sections…</Delayed>
  ) : doc && !entries.length ? (
    "This PDF has no bookmarks. Enter a page from 1 to " + doc.numPages + "."
  ) : (
    "No matching sections."
  );
  if (inline)
    return (
      <div className="outline-pane">
        <FilterField
          label="Filter outline"
          value={query}
          placeholder={doc ? "Section or page" : "Find a section"}
          change={(value) => {
            type(value);
            fail("");
          }}
          enter={() => options[0]?.choose()}
        />
        <div className="outline-list">
          {error && <p role="alert">{error}</p>}
          {!options.length && <p>{fallback}</p>}
          {options.map((item) => (
            <button
              key={item.key}
              style={{ paddingInlineStart: 10 + Math.min(5, item.depth) * 12 }}
              onClick={item.choose}
            >
              {item.title}
              {item.detail && <small>{item.detail}</small>}
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <Picker
      title="Go to section"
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
