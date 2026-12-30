import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { findRangeByTextOffset, wrapRangeWithHighlight } from "@zsh-eng/text-highlighter";
import { loadFigures } from "./figures";
import { figureBox } from "../projection";
import { Delayed, Modal } from "../ui";
import { articleSource, ink } from "../model";
import { message } from "../library";
import { useArticlePen } from "./articlePen";
import { articleContent } from "./content";
import { Navigator } from "./Navigator";
import { Contents } from "./Contents";
import { snapshotAnchor, clearMatches, locate, results, selected, showMatches } from "./anchors";
import type { Surface, Jump } from "./types";
export default function Article({
  openSource,
  contents,
  closeContents,
  nav,
  edition,
  library,
  paper,
  initial,
  select,
  marks,
  zoom,
  jump,
  query,
  hit,
  hits,
  progress,
  report,
}: Surface & { openSource: (dest: Jump) => void }) {
  const [sources] = useState(() => new WeakMap<HTMLImageElement, Blob>());
  const [figure, enlarge] = useState<{ src: string; alt: string; dest: Jump }>();
  // The dialog can outlive the rendered page after a resize or a synced edit.
  useEffect(() => {
    if (figure) return () => URL.revokeObjectURL(figure.src);
  }, [figure]);
  const [full, toggleFull] = useState(false);
  // The parent keys each version by the exact files it uses. A different
  // attachment syncing must not replace this DOM or rewind the scroll.
  const [documentEdition] = useState(edition);
  const source = articleSource(documentEdition);
  const scroll = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [content, set] = useState<HTMLElement>();
  const [status, tell] = useState("Preparing article…");
  const [error, fail] = useState("");
  const start = useRef(initial.articleOffset);
  const restoredTop = useRef<number>(undefined);
  const lastJump = useRef<typeof jump>(undefined);
  const ranges = useRef<Range[]>([]);
  const sections = useRef<HTMLElement[]>([]);
  useEffect(() => {
    const abort = new AbortController();
    const urls: string[] = [];
    void articleContent(library, documentEdition, abort.signal, urls, tell)
      .then((value) => {
        if (!abort.signal.aborted) set(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(message(e));
      });
    return () => {
      abort.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [library, documentEdition]);
  useLayoutEffect(() => {
    if (!content || !body.current) return;
    const root = body.current;
    // Highlights are rebuilt from the source projection. A change to ink
    // must not rewind a horizontally scrolled result or a disclosure.
    const offsets = [...root.querySelectorAll(".table-scroll, pre")].map((el) => el.scrollLeft);
    const open = [...root.querySelectorAll("details")].map((el) => el.open);
    root.replaceChildren(...Array.from(content.cloneNode(true).childNodes));
    root.querySelectorAll("details").forEach((el, i) => {
      if (open[i] !== undefined) el.open = open[i];
    });
    sections.current = Array.from(
      root.querySelectorAll<HTMLElement>(":scope > section[data-page]"),
    );
    const locateQuote = locate(root.textContent ?? "");
    const snapshot = source === "Zotero snapshot";
    const anchors = marks.map((mark) => ({
      mark,
      anchor: snapshot ? snapshotAnchor(root, mark) : undefined,
    }));
    for (const { mark, anchor } of anchors) {
      if (anchor?.block) {
        const pin = document.createElement("button");
        pin.className = "paragraph-pin";
        pin.dataset.mark = mark.id;
        pin.style.setProperty("--ink", ink(mark.color));
        pin.setAttribute("aria-label", "Paragraph note");
        pin.title = mark.comment;
        anchor.block.prepend(pin);
        continue;
      }
      const offsets = anchor?.offsets ?? locateQuote(mark);
      if (!offsets) continue;
      const range = findRangeByTextOffset(root, offsets.start, offsets.end);
      if (!range) continue;
      const wrapped = wrapRangeWithHighlight(range, document, {
        attributes: { "data-mark": mark.id },
      });
      for (const el of wrapped) {
        el.style.setProperty("--ink", ink(mark.color));
        if (mark.kind === "underline") el.classList.add("underline");
      }
    }
    if (offsets.some(Boolean))
      root.querySelectorAll(".table-scroll, pre").forEach((el, i) => {
        if (offsets[i]) el.scrollLeft = offsets[i];
      });
    if (documentEdition.pdf) return loadFigures(root, library, documentEdition.pdf, sources);
  }, [marks, content, source, documentEdition, library, sources]);
  const pen = useArticlePen(body, content, marks, zoom);
  useLayoutEffect(() => {
    if (!content || !scroll.current) return;
    const el = scroll.current;
    el.scrollTop = start.current * (el.scrollHeight - el.clientHeight);
    restoredTop.current = el.scrollTop;
  }, [content]);
  useLayoutEffect(() => {
    if (!content || !body.current || !jump || jump === lastJump.current) return;
    lastJump.current = jump;
    if (jump.page) {
      const section = sections.current[jump.page - 1];
      const el = scroll.current;
      if (!section || !el) return;
      if (jump.page === 1) el.scrollTop = 0;
      else section.scrollIntoView({ block: "start" });
      // Several short pages can fit at the end of a reflowed document.
      // Keep the requested page (and its exact PDF position) until the
      // reader actually scrolls, even if the browser clamped scrollTop.
      restoredTop.current = el.scrollTop;
      progress({ articlePage: jump.page, articleOffset: articleOffset(el) });
      return;
    }
    if (!jump.mark) return;
    const mark = jump.mark;
    const element = body.current.querySelector<HTMLElement>('[data-mark="' + mark.id + '"]');
    const fallback = body.current.querySelector<HTMLElement>(
      '[data-page="' + mark.anchors[0]?.page + '"]',
    );
    if (element) {
      const front = element.closest("details");
      if (front) front.open = true;
      element.scrollIntoView({ block: "center" });
      revealColumn(element, element);
      element.dataset.current = "";
      const clear = () => {
        delete element.dataset.current;
      };
      const id = window.setTimeout(clear, 1100);
      return () => {
        clearTimeout(id);
        clear();
      };
    } else {
      fallback?.scrollIntoView({ block: "start" });
      report(
        mark.anchors.length
          ? "Couldn’t match this passage with confidence. Check the PDF."
          : "The original passage is in Notes. No unique match here.",
      );
    }
  }, [jump, content, report, progress]);
  useEffect(() => {
    if (!body.current || !content) return;
    ranges.current = results(body.current, query);
    hits(ranges.current.length);
    return clearMatches;
  }, [query, content, marks, hits]);
  useEffect(() => {
    if (!content) return;
    const range = ranges.current[hit];
    showMatches(ranges.current, hit);
    if (range && scroll.current) {
      const details = range.startContainer.parentElement?.closest("details");
      if (details) details.open = true;
      revealColumn(range.startContainer.parentElement, range);
      const el = scroll.current;
      el.scrollTop +=
        range.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight * 0.34;
    }
  }, [query, hit, content, marks]);
  useEffect(() => {
    if (!content) return;
    // A drag follows the pointer. Once released, read a single settled range
    // on the next frame. Keyboard and touch-handle changes use the same path.
    let frame = 0;
    let holding = false;
    function capture() {
      if (holding) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!body.current || holding) return;
        const selection = selected(body.current);
        if (selection) select(selection);
      });
    }
    function down(e: PointerEvent) {
      if (e.isPrimary && body.current?.contains(e.target as Node)) holding = true;
    }
    function up(e: PointerEvent) {
      if (!e.isPrimary || !holding) return;
      holding = false;
      capture();
    }
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("selectionchange", capture);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("selectionchange", capture);
    };
  }, [select, content]);
  const from = source === "Papers" ? "" : source;
  const qualifier = edition.missing ? " · Original file unavailable" : "";
  // Keep the source heading inside the selectable text and avoid printing
  // the same title twice. Its text offsets must survive every annotation.
  const first = content?.firstElementChild;
  const heading = first?.matches("section[data-page]") ? first.firstElementChild : first;
  const sourceTitle =
    heading?.matches("h1") &&
    heading.textContent.trim().replace(/\s+/g, " ") === paper.title.trim().replace(/\s+/g, " ");
  return (
    <div
      className="article-scroll"
      ref={scroll}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop === restoredTop.current) return;
        restoredTop.current = undefined;
        if (content)
          progress({
            articlePage: readingPage(sections.current, el.getBoundingClientRect().top + 70),
            articleOffset: articleOffset(el),
          });
      }}
    >
      <article
        className="article"
        data-source-title={sourceTitle || undefined}
        style={{ fontSize: "calc(var(--read-size) * " + zoom + ")" }}
      >
        {(content || error) && (
          <header>
            <div>
              {[
                paper.venue,
                paper.year && !paper.venue?.includes(paper.year) ? paper.year : undefined,
                from + qualifier,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {!sourceTitle && <h1>{paper.title}</h1>}
            {!!paper.authors.length && <p>{paper.authors.join(", ")}</p>}
          </header>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : !content ? (
          <Delayed>
            <p className="loading" role="status">
              {status}
            </p>
          </Delayed>
        ) : null}
        <div className="article-copy">
          <div className="article-ink" aria-hidden="true" ref={pen} />
          <div
            className="prose"
            ref={body}
            onClick={(e) => {
              const el = e.target as HTMLElement;
              const img = el
                .closest(".enlarge")
                ?.querySelector<HTMLImageElement>("img[data-figure]");
              if (img) {
                const region = figureBox(img.dataset.figure!);
                const page = Number(img.closest<HTMLElement>("[data-page]")?.dataset.page);
                if (!page || !region) return;
                const dest = { page, region };
                const blob = sources.get(img);
                if (!blob) {
                  if (img.parentElement?.getAttribute("aria-disabled") === "false")
                    openSource(dest);
                  return;
                }
                toggleFull(false);
                enlarge({ src: URL.createObjectURL(blob), alt: img.alt, dest });
                return;
              }
              const target = el.closest<HTMLElement>("[data-dest]");
              if (target?.dataset.dest) {
                e.preventDefault();
                body.current
                  ?.querySelector("#" + CSS.escape(target.dataset.dest))
                  ?.scrollIntoView({ block: "start" });
                return;
              }
              if (!window.getSelection()?.isCollapsed) return;
              const id = el.closest<HTMLElement>("[data-mark]")?.dataset.mark;
              const mark = marks.find((m) => m.id === id);
              if (mark) {
                e.preventDefault();
                select({
                  ...mark,
                  mark,
                  x: e.clientX,
                  y: e.clientY,
                  clear: () => window.getSelection()?.removeAllRanges(),
                });
              }
            }}
          />
        </div>
      </article>
      {figure && (
        <Modal title={figure.alt} close={() => enlarge(undefined)} className="figure-dialog">
          <div className="figure-stage">
            <button
              aria-label={full ? "Fit figure" : "Actual size"}
              data-full={full || undefined}
              onClick={() => toggleFull(!full)}
            >
              <img src={figure.src} alt={figure.alt} />
            </button>
          </div>
          <button className="secondary" onClick={() => openSource(figure.dest)}>
            View page {figure.dest.page} in PDF
          </button>
        </Modal>
      )}
      {nav.host && <Navigator nav={nav} source={{ pdf: false, body, ready: content }} />}
      {contents && <Contents source={{ pdf: false, body, ready: content }} close={closeContents} />}
    </div>
  );
}

function articleOffset(el: HTMLElement) {
  return Math.max(0, Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)));
}

// The PDF, Helium and form-feed text projections have a page index.
// Ordinary Markdown and web articles keep their independent scroll offset.
function readingPage(sections: HTMLElement[], top: number) {
  if (!sections.length) return;
  let lo = 0;
  let hi = sections.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (sections[mid]!.getBoundingClientRect().top <= top) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(1, lo);
}

// Reveal a horizontal result inside its own scroller. Keep the reader and
// pinned row labels in place, even for the first hit behind a sticky cell.
function revealColumn(origin: Element | null, match: Element | Range) {
  const scroller = origin?.closest<HTMLElement>(".table-scroll, pre");
  if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const cell = origin?.closest("td,th");
  const first = cell?.parentElement?.firstElementChild;
  const pinned = first && getComputedStyle(first).position === "sticky";
  if (pinned && cell === first) return;
  const box = scroller.getBoundingClientRect();
  const start = box.left + (pinned ? first.getBoundingClientRect().width : 0) + 12;
  const end = box.right - 16;
  const hit = match.getClientRects()[0];
  if (hit && (hit.left < start || hit.right > end))
    scroller.scrollLeft += hit.left - start - Math.max(0, (end - start - hit.width) / 2);
}
