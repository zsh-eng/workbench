import { useLayoutEffect, useMemo, useRef, useState, Fragment } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, BookOpen, PanelLeft, PenLine, PinOff, Text } from "lucide-react";
import { Icon } from "../design/ui";
import { destination, external } from "../search/links";
import { resolveFile } from "../search/graph";
import { openWebsite } from "../shell/navigation";
import { readView, saveView } from "../shell/viewStorage";
import { Sidebar } from "../shell/Sidebar";
import type { State } from "../shell/workspace";
import type { Controller } from "../shell/controller";
import { catalog, type Page } from "./catalog";
import { renderPage } from "./render";
import "./guides.css";

type Guide = NonNullable<State["guide"]>;
type Props = { c: Controller; state: State; guide: Guide; rail: HTMLDivElement | null };

function remembered(key: string) {
  return readView("sessionStorage", key) ?? readView("localStorage", key);
}
const slug = (label: string) =>
  label
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");

export default function Guides({ c, state, guide, rail }: Props) {
  const { w } = c;
  const { root, article } = guide;
  const pages = useMemo(
    () => catalog(root, w.catalog(state.revision), (e) => w.documents.readingText(e)),
    [root, state.revision, w],
  );
  const key = "damai.guide." + JSON.stringify([w.vault.key, root]);
  const desired = guide.file ?? remembered(key);
  const index = Math.max(
    0,
    pages.findIndex((p) => p.entry.id === desired),
  );
  const current = pages[index];
  const [heads, setHeads] = useState<HTMLElement[]>([]);
  const [active, select] = useState(0);
  const [media, refreshMedia] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const landing = useRef<number | HTMLElement | null>(null);
  const file = current?.entry;
  const { source, offset } = current ?? {};
  const go = (page: Page, fragment?: string) =>
    w.update({ guide: { root, file: page.entry.id, article, fragment } });
  const toggle = () => w.update({ guide: { root, file: file?.id, article: !article } });
  const jump = (target: HTMLElement) => {
    const el = scroll.current;
    if (!el || !el.contains(target)) return;
    landing.current = target;
    // Two headings near the end can share the same clamped destination.
    // Keep the one the reader selected until they scroll independently.
    el.scrollTo({
      top: target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 24,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };
  useLayoutEffect(() => {
    if (!file || !body.current || !scroll.current) {
      setHeads([]);
      return;
    }
    const target = body.current,
      container = scroll.current;
    const abort = new AbortController();
    const position = key + "." + file.id;
    const saved = remembered(position);
    saveView(key, JSON.stringify(file.id));
    try {
      target.replaceChildren(
        renderPage({ entry: file, source, offset }, w.vault, abort.signal, () =>
          refreshMedia((n) => n + 1),
        ),
      );
    } catch {
      target.textContent = "Couldn’t render this page. Open the note to view its source.";
    }
    const sections = Array.from(target.querySelectorAll<HTMLElement>("h2,h3"));
    setHeads(sections);
    let top = typeof saved === "number" ? saved : 0;
    landing.current = top;
    container.scrollTop = top;
    const release = () => {
      landing.current = null;
      top = container.scrollTop;
    };
    for (const type of ["wheel", "pointerdown", "keydown", "touchstart"])
      container.addEventListener(type, release, { passive: true, signal: abort.signal });
    const track = () => {
      if (landing.current instanceof HTMLElement) {
        const selected = sections.indexOf(landing.current);
        if (selected >= 0) {
          select(selected);
          return;
        }
      }
      const line = container.getBoundingClientRect().top + container.clientHeight * 0.23;
      const atEnd =
        container.scrollTop > 0 &&
        container.scrollTop + container.clientHeight >= container.scrollHeight - 1;
      const i = atEnd
        ? sections.length - 1
        : sections.findLastIndex((h) => h.getBoundingClientRect().top <= line);
      select(Math.max(i, 0));
    };
    let timer: number | undefined;
    const persist = () => {
      clearTimeout(timer);
      saveView(position, JSON.stringify(top));
    };
    const moved = () => {
      if (typeof landing.current !== "number") top = container.scrollTop;
      track();
      clearTimeout(timer);
      timer = window.setTimeout(persist, 200);
    };
    const observer = new ResizeObserver(() => {
      // Folder assets may not have dimensions on the first layout. Honor a
      // clamped offset until they arrive, but never fight a reader's input.
      const anchor = landing.current;
      if (typeof anchor === "number") container.scrollTop = anchor;
      else if (anchor && target.contains(anchor))
        container.scrollTop +=
          anchor.getBoundingClientRect().top - container.getBoundingClientRect().top - 24;
      if (!target.querySelector("img[data-loading]") && typeof anchor === "number") release();
      track();
    });
    observer.observe(target);
    observer.observe(container);
    container.addEventListener("scroll", moved);
    window.addEventListener("pagehide", persist);
    track();
    return () => {
      persist();
      abort.abort();
      observer.disconnect();
      container.removeEventListener("scroll", moved);
      window.removeEventListener("pagehide", persist);
    };
  }, [file, source, offset, key, w, media]);

  useLayoutEffect(() => {
    if (!guide.fragment || !body.current) return;
    const heading = [...body.current.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")].find(
      (h) => slug(h.innerText) === slug(guide.fragment!),
    );
    if (heading) jump(heading);
    else scroll.current?.scrollTo(0, 0);
  }, [guide]);

  function follow(raw: string, wiki: boolean) {
    if (!file) return;
    if (external.test(raw)) return void openWebsite(raw, (s) => w.notify(s));
    const link = destination(raw);
    const result = resolveFile(
      file,
      link.destination,
      wiki ? "wiki" : "markdown",
      (path, named) => {
        if (named) {
          const matches = pages.filter(
            (p) => p.entry.path.split("/").at(-1)?.toLowerCase() === path.toLowerCase(),
          );
          if (matches.length === 1) return { targetId: matches[0].entry.id, reason: null };
          return;
        }
        const hit = w.vault.byPath(path);
        if (hit)
          return w.vault.byPath(path, hit.id)
            ? { targetId: null, reason: "ambiguous" }
            : { targetId: hit.id, reason: null };
      },
    );
    const page = pages.find((p) => p.entry.id === result.targetId);
    if (page) go(page, link.fragment);
    else if (result.targetId) c.open(result.targetId);
    else w.notify("Couldn’t find the linked file.");
  }

  const outline = (
    <div className="guide-outline">
      {heads.map((head, i) => (
        <button
          key={i}
          aria-current={active === i ? "location" : undefined}
          data-sub={head.localName === "h3"}
          onClick={() => {
            select(i);
            jump(head);
          }}
        >
          {head.textContent}
        </button>
      ))}
    </div>
  );
  const chapterList = (
    <nav className="guide-pages" aria-label="Guide pages">
      {pages.map((page, i) => (
        <Fragment key={page.entry.id}>
          {page.group && page.group !== pages[i - 1]?.group && (
            <div className="guide-category">{page.group}</div>
          )}
          <button
            aria-current={page === current ? "page" : undefined}
            onClick={() => {
              if (page !== current) go(page);
              else {
                landing.current = null;
                scroll.current?.scrollTo(0, 0);
              }
            }}
          >
            {page.index && page.title === root.split("/").at(-1) ? "Overview" : page.title}
          </button>
          {page === current && heads.length > 0 && outline}
        </Fragment>
      ))}
    </nav>
  );
  const prev = pages[index - 1],
    next = pages[index + 1];
  return (
    <>
      {rail &&
        createPortal(
          article ? (
            <nav className="guide-contents" aria-label="On this page">
              {outline}
            </nav>
          ) : (
            <Sidebar c={c} state={state}>
              {chapterList}
            </Sidebar>
          ),
          rail,
        )}
      <section className="guide" aria-label={article ? "Article" : "Guide"}>
        <header>
          <Icon
            icon={ArrowLeft}
            label={article ? "Back to guide" : "Back to notes"}
            onClick={() => c.leaveGuide()}
          />
          {(article || !rail) && (
            <Icon
              icon={PanelLeft}
              label={rail ? "Hide sidebar" : "Show sidebar"}
              shortcut={c.key("view.sidebar")}
              onClick={() => c.run("view.sidebar")}
            />
          )}
          <div className="guide-crumb">
            {root.split("/").at(-1)}
            {current?.group && (
              <>
                <span>/</span>
                {current.group}
              </>
            )}
          </div>
          {!article && (
            <Icon label="Unpin guide" icon={PinOff} onClick={() => w.pinGuide(root, false)} />
          )}
          {current && (
            <>
              <Icon
                icon={PenLine}
                label="Edit note"
                onClick={() => {
                  if (state.settings.reading) w.settings({ reading: false });
                  c.open(file.id, { keyboard: true });
                }}
              />
              <button className="guide-toggle" onClick={toggle}>
                {article ? <BookOpen size={15} /> : <Text size={16} />}
                {article ? "Guide" : "Article"}
              </button>
            </>
          )}
        </header>
        {current ? (
          <div
            className="guide-scroll"
            ref={scroll}
            tabIndex={0}
            role="region"
            aria-label={current.title}
          >
            <article>
              <h1>{current.title}</h1>
              <div className="guide-dates">
                {current.created && <span>{current.created}</span>}
                {current.updated && <span>Updated {current.updated}</span>}
              </div>
              <div
                ref={body}
                className="guide-prose"
                onClick={(e) => {
                  const link = (e.target as Element).closest("a");
                  if (link) {
                    e.preventDefault();
                    const raw = link.dataset.wiki ?? link.getAttribute("href");
                    if (raw) follow(raw, !!link.dataset.wiki);
                  }
                }}
                onAuxClick={(e) => e.preventDefault()}
              />
              <footer>
                {prev && (
                  <button onClick={() => go(prev)}>
                    <ArrowLeft size={15} />
                    {prev.title}
                  </button>
                )}
                {next && (
                  <button onClick={() => go(next)}>
                    {next.title}
                    <ArrowRight size={15} />
                  </button>
                )}
              </footer>
            </article>
          </div>
        ) : (
          <div className="guide-empty">
            No Markdown pages in this folder or its immediate subfolders.
          </div>
        )}
      </section>
    </>
  );
}
