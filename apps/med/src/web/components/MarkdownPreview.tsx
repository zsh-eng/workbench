import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { resolveSyntaxTheme } from "../pierre-theme";
import type { FileRead } from "../../shared/local-file";
import { useTheme } from "../themes";
import type {
  MarkdownModel,
  MarkdownBlock,
  MarkdownHeading,
  MarkdownResult,
} from "../markdown/model";
import { connectPreviewScroll } from "../markdown/scroll";
import { folded, unfold, useKeptFolds } from "../markdown/folds";
import { visibleElement } from "../data/palette-focus";
import { findPattern } from "../data/search-highlights";
import {
  applyDomHighlights,
  clearDomHighlights,
  scrollRangeIntoPane,
  textRangesIn,
  useFindHighlightStyle,
} from "../data/dom-find";
import { FindBar, NO_FIND_OPTIONS, type FindCount, type FindOptions } from "./FindBar";
import RenderWorker from "../markdown/render.worker?worker";
import type { Mounted } from "pele/lazy";
import { mountDiagram, mountDiagramSync, preloadDiagrams } from "../markdown/diagrams";
import { DiagramBlock } from "./DiagramBlock";
import { ChartBlock } from "./chart/ChartBlock";
import "katex/dist/katex.min.css";
import "./MarkdownPreview.css";
import { relativeFileLink } from "../markdown/file-link";
import { markdownImageUrl } from "../markdown/images";
import { copyDiagram, copyDiagramSvg, copyImage, diagramSource } from "../markdown/copy";
import { PointMenu, type PointMenuState } from "./PointMenu";
import { useTableCopy } from "./TableCopy";
import { useCodeCopy } from "./CodeCopy";
import { copyFailure, useCopyNote } from "./DiagramCopy";

const Block = memo(
  function Block({
    block,
    source,
    path,
    vault,
  }: {
    block: MarkdownBlock;
    source: FileRead["source"];
    path: string;
    vault?: boolean;
  }) {
    const element = useRef<HTMLDivElement>(null);
    const mounted = useRef<Mounted[]>([]);
    const theme = useTheme().active.id;
    useLayoutEffect(() => {
      if (block.diagram !== undefined || block.chart !== undefined) return;
      const host = element.current!;
      let cancelled = false;
      for (const image of host.querySelectorAll<HTMLImageElement>("img[data-image-source]")) {
        const raw = image.dataset.imageSource ?? "";
        let url: string | undefined;
        try {
          url = markdownImageUrl(raw, source, path, vault);
        } catch {
          /* Display the alt text. */
        }
        if (url) image.src = url;
        else
          image.title =
            source.kind === "drop"
              ? "Open the file by its disk path to load relative images."
              : "This image URL is not supported.";
        image.onerror = () => {
          image.title = `Image unavailable: ${raw}`;
        };
      }
      // A diagram inside a list or a quote; a top-level one is a DiagramBlock.
      const diagrams: Mounted[] = [];
      const mountedNested: {
        pre: HTMLElement;
        figure: HTMLDivElement;
        code: HTMLElement;
        diagram: Mounted;
      }[] = [];
      const inflight = new Map<HTMLElement, HTMLDivElement>();
      const drawNested = (pre: HTMLElement) => {
        if (
          pre.dataset.rendered ||
          pre.dataset.diagramError ||
          pre.dataset.diagramMounting ||
          pre.dataset.diagramStreaming
        )
          return;
        pre.dataset.diagramMounting = "true";
        const code = pre.querySelector("code");
        if (!code) {
          delete pre.dataset.diagramMounting;
          return;
        }
        const figure = document.createElement("div");
        figure.className = "med-md-diagram";
        pre.prepend(figure);
        const finish = (diagram: Mounted) => {
          diagrams.push(diagram);
          mountedNested.push({ pre, figure, code, diagram });
          figure.setAttribute("role", "img");
          figure.setAttribute("aria-label", "Mermaid diagram");
          code.remove();
          delete pre.dataset.diagramMounting;
          pre.dataset.rendered = "true";
        };
        try {
          const sync = mountDiagramSync(figure, code.textContent ?? "");
          if (sync) {
            finish(sync);
            return;
          }
        } catch {
          figure.remove();
          delete pre.dataset.diagramMounting;
          pre.dataset.diagramError = "true";
          return;
        }
        inflight.set(pre, figure);
        mountDiagram(figure, code.textContent ?? "").then(
          (diagram) => {
            inflight.delete(pre);
            if (cancelled) {
              diagram.destroy();
              figure.remove();
              delete pre.dataset.diagramMounting;
              return;
            }
            finish(diagram);
          },
          () => {
            inflight.delete(pre);
            figure.remove();
            delete pre.dataset.diagramMounting;
            if (cancelled) return;
            pre.dataset.diagramError = "true";
          },
        );
      };
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            drawNested(entry.target as HTMLElement);
          }
        },
        { rootMargin: "300px" },
      );
      const pending = host.querySelectorAll<HTMLElement>(
        "pre[data-mermaid]:not([data-rendered]):not([data-diagram-streaming])",
      );
      if (pending.length) preloadDiagrams();
      const viewHeight = window.innerHeight || 900;
      pending.forEach((pre) => {
        const rect = pre.getBoundingClientRect();
        if (rect.bottom >= -300 && rect.top <= viewHeight + 300) drawNested(pre);
        else observer.observe(pre);
      });
      mounted.current = diagrams;
      return () => {
        cancelled = true;
        observer.disconnect();
        for (const [pre, figure] of inflight) {
          figure.remove();
          delete pre.dataset.diagramMounting;
        }
        inflight.clear();
        for (const entry of mountedNested) {
          entry.diagram.destroy();
          entry.figure.remove();
          delete entry.pre.dataset.rendered;
          if (!entry.code.isConnected) entry.pre.append(entry.code);
        }
        mounted.current = [];
      };
    }, [block.html, block.diagram, block.chart, source, path, vault]);
    // A theme can change the font, which sizes the labels; colors follow by CSS.
    useEffect(() => {
      for (const diagram of mounted.current) diagram.refresh();
    }, [theme]);
    if (block.diagram !== undefined) return <DiagramBlock block={block} />;
    if (block.chart !== undefined)
      return (
        <ChartBlock
          key={block.chart}
          text={block.chart}
          {...(source.kind === "worktree"
            ? { files: { repo: source.repo, folder: path.split("/").slice(0, -1).join("/") } }
            : {})}
        />
      );
    return (
      <div
        ref={element}
        className="med-md-block"
        data-block-line={block.start}
        data-block-end={block.end}
        dangerouslySetInnerHTML={{ __html: block.html }}
      />
    );
  },
  (a, b) =>
    a.block.html === b.block.html &&
    a.block.diagramStreaming === b.block.diagramStreaming &&
    a.block.start === b.block.start &&
    a.block.end === b.block.end &&
    a.source === b.source &&
    a.path === b.path &&
    a.vault === b.vault,
);

/**
 * The headings that the table of contents lists: a document's one top-level
 * heading is its title, which the page shows at its top, so the list starts
 * below it. Fewer than three is too short a document to need the list.
 */
function contentsOf(headings: MarkdownHeading[]) {
  const titles = headings.filter((heading) => heading.level === 1);
  const listed = titles.length === 1 && headings[0] === titles[0] ? headings.slice(1) : headings;
  if (listed.length < 3) return [];
  const top = Math.min(...listed.map((heading) => heading.level));
  return listed.map((heading) => ({ ...heading, depth: heading.level - top }));
}

// Pages that rendered lately, by theme, options and text, so a page that
// shows again, as when its tab does, has its blocks in its first frame rather
// than after its worker starts and renders.
const rendered = new Map<string, MarkdownResult>();
function keep(key: string, result: MarkdownResult) {
  rendered.delete(key);
  rendered.set(key, result);
  if (rendered.size > 12) rendered.delete(rendered.keys().next().value!);
}

const MD_FIND_HIGHLIGHT = "med-md-find";
const MD_FIND_CURRENT = "med-md-find-current";

export default function MarkdownPreview({
  model,
  file,
  onOpenFile,
  onFindReady,
  tools,
}: {
  model: MarkdownModel;
  file: FileRead;
  onOpenFile?(path: string, line?: number): void;
  onFindReady?(open: (() => void) | null): void;
  /** The page's own tools, such as Copy and Edit, at its top corner. */
  tools?: ReactNode;
}) {
  const canOpenFiles = !!onOpenFile;
  const { active } = useTheme();
  const text = useSyncExternalStore(model.subscribe, model.getText);
  const vault = "vault" in file && !!file.vault;
  const key = `${active.pierreTheme}\0${vault}\0${canOpenFiles}\0${text}`;
  const [latest, setResult] = useState<MarkdownResult>();
  const result = rendered.get(key) ?? latest;
  const [error, setError] = useState("");
  const [heading, setHeading] = useState("");
  const [menu, setMenu] = useState<PointMenuState | null>(null);
  // What a copy put on the clipboard, briefly, at the foot of the page.
  const [copied, say] = useCopyNote();
  const rootRef = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const prose = useRef<HTMLElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findOptions, setFindOptions] = useState<FindOptions>(NO_FIND_OPTIONS);
  const [findCount, setFindCount] = useState<FindCount | null>(null);
  const findState = useRef<{ ranges: Range[]; index: number }>({
    ranges: [],
    index: -1,
  });
  const [findOwner] = useState(() => Symbol("markdown-find"));
  useFindHighlightStyle(findOpen, "markdown-preview", {
    match: MD_FIND_HIGHLIGHT,
    current: MD_FIND_CURRENT,
  });

  const revealMatch = useCallback((range: Range) => {
    const startEl =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    if (startEl) unfold(startEl);
    if (scroller.current) scrollRangeIntoPane(scroller.current, range, 64, 36);
  }, []);

  const syncFind = useCallback(
    (
      open: boolean,
      query: string,
      options: FindOptions,
      jump: "stay" | "first" | "next" | "prev" = "stay",
    ) => {
      const owner = findOwner;
      if (!open || !query.trim()) {
        findState.current = { ranges: [], index: -1 };
        clearDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, owner);
        setFindCount(null);
        return;
      }
      const pattern = findPattern(query, options);
      if (!pattern) {
        findState.current = { ranges: [], index: -1 };
        clearDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, owner);
        setFindCount(null);
        return;
      }
      if (!(pattern instanceof RegExp)) {
        findState.current = { ranges: [], index: -1 };
        clearDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, owner);
        setFindCount({ error: pattern.error });
        return;
      }
      const article = prose.current;
      const blocks = article ? article.querySelectorAll(".med-md-block") : [];
      const ranges = textRangesIn(blocks, pattern);
      let index = findState.current.index;
      if (!ranges.length) {
        index = -1;
      } else if (jump === "first") {
        index = 0;
      } else if (jump === "next") {
        index = index < 0 ? 0 : (index + 1) % ranges.length;
      } else if (jump === "prev") {
        index = index < 0 ? ranges.length - 1 : (index - 1 + ranges.length) % ranges.length;
      } else if (index < 0 || index >= ranges.length) {
        index = 0;
      }
      findState.current = { ranges, index };
      const current = index >= 0 ? ranges[index] : null;
      if (rootRef.current && rootRef.current.getClientRects().length > 0) {
        applyDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, ranges, current, owner);
      }
      setFindCount({ current: index >= 0 ? index + 1 : 0, total: ranges.length });
      if (current && jump !== "stay") revealMatch(current);
    },
    [findOwner, revealMatch],
  );

  useLayoutEffect(() => {
    if (!findOpen) return;
    // oxlint-disable-next-line react/set-state-in-effect -- Locate matches in the newly mounted preview DOM.
    syncFind(true, findQuery, findOptions, "stay");
  }, [findOpen, findQuery, findOptions, result, syncFind]);

  useEffect(() => {
    return () => clearDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, findOwner);
  }, [findOwner]);

  const openFindBar = useCallback(() => {
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  }, []);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    clearDomHighlights(MD_FIND_HIGHLIGHT, MD_FIND_CURRENT, findOwner);
    scroller.current?.focus({ preventScroll: true });
  }, [findOwner]);

  // Register in layout phase so unmounting Preview cleans up BEFORE mounting FileEditor registers.
  useLayoutEffect(() => {
    onFindReady?.(openFindBar);
    return () => onFindReady?.(null);
  }, [onFindReady, openFindBar]);

  // Support ⌘F directly in standalone Markdown views (Vaults / LocalFiles) where
  // App.tsx's workspace shortcut handler is bypassed.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "f") return;
      if (visibleElement('[role="dialog"]')) return;
      const el = rootRef.current;
      if (!el || !el.closest("[data-standalone-files]")) return;
      if (el.getClientRects().length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      openFindBar();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [openFindBar]);

  useTableCopy(scroller, model.getText, say);
  useCodeCopy(scroller, false, say);
  useKeptFolds(scroller);
  const contents = useRef<HTMLElement>(null);
  const scrollController = useRef<ReturnType<typeof connectPreviewScroll> | null>(null);
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const asked = useRef("");
  useEffect(() => {
    const instance = new RenderWorker();
    worker.current = instance;
    instance.onmessage = ({ data }) => {
      if (data.id !== sequence.current) return;
      if (data.error) setError(data.error);
      else {
        keep(asked.current, data);
        setResult(data);
        setError("");
      }
    };
    instance.onerror = () =>
      setError("Markdown preview could not load. Close and reopen Preview to retry.");
    return () => {
      instance.terminate();
      worker.current = null;
    };
  }, []);
  useEffect(() => {
    if (/(?:```|~~~)\s*mermaid\b/i.test(text)) preloadDiagrams(text);
    const id = ++sequence.current;
    const shown = rendered.get(key);
    if (shown) {
      // Kept as the latest, so a text that is not kept next shows this page
      // until its own renders, not an older one.
      // oxlint-disable-next-line react/set-state-in-effect -- Keep the last rendered page while the next worker request runs.
      setResult(shown);
      setError("");
      return;
    }
    const timer = setTimeout(
      () => {
        void resolveSyntaxTheme(active.pierreTheme)
          .then((theme) => {
            if (id !== sequence.current) return;
            asked.current = key;
            worker.current?.postMessage({ id, text, theme, vault, fileLinks: canOpenFiles });
          })
          .catch(() => setError("Preview theme could not load."));
      },
      result ? 100 : 0,
    );
    return () => clearTimeout(timer);
    // A result must not schedule another parse. Only source or theme changes do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, active.pierreTheme, canOpenFiles]);

  useLayoutEffect(() => {
    const pane = scroller.current;
    if (!pane || !result) return;
    const controller = connectPreviewScroll(pane, model);
    scrollController.current = controller;
    return () => {
      controller.dispose();
      scrollController.current = null;
    };
  }, [model, result]);
  useEffect(() => {
    const pane = scroller.current;
    if (!pane) return;
    const followLink = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest("a[href^='#']");
      if (!anchor) return;
      event.preventDefault();
      const relative = anchor.getAttribute("data-file-link");
      if (relative && onOpenFile) {
        try {
          const target = relativeFileLink(file.path, relative);
          onOpenFile(target.path, target.line);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not open this link.");
        }
        return;
      }
      if (anchor.hasAttribute("data-vault-link")) {
        window.dispatchEvent(
          new CustomEvent("med-vault-navigate", {
            detail: {
              href: anchor.getAttribute("data-vault-link"),
              syntax: anchor.getAttribute("data-vault-syntax"),
            },
          }),
        );
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(anchor.getAttribute("href")!.slice(1));
      } catch {
        return;
      }
      const target = pane.querySelector(`#${CSS.escape(id)}`);
      if (target) scrollController.current?.reveal(target);
    };
    pane.addEventListener("click", followLink);
    return () => pane.removeEventListener("click", followLink);
  }, [file.path, onOpenFile]);
  useEffect(() => {
    const pane = scroller.current;
    if (!pane) return;
    const done = (text: string) => say(text);
    // A page without clipboard access, or an image that does not load, says so briefly.
    const failed = (cause: unknown) => say(copyFailure(cause), true);
    // Images and diagrams have Med's menu; text keeps the browser's.
    const openMenu = (event: MouseEvent) => {
      // A diagram block opens its own menu (DiagramBlock).
      if (event.defaultPrevented) return;
      const target = event.target as Element;
      const image = target.closest<HTMLImageElement>(
        ".med-md-prose img[src]:not(.med-web-link-icon)",
      );
      const figure = target.closest<HTMLElement>(".med-md-diagram");
      const svg = figure?.querySelector<SVGSVGElement>(":scope > svg");
      if (image && image.complete && image.naturalWidth) {
        event.preventDefault();
        const raw = image.dataset.imageSource ?? image.src;
        const external = /^https?:\/\//i.test(raw);
        setMenu({
          x: event.clientX,
          y: event.clientY,
          label: "Image actions",
          items: [
            {
              label: "Copy image",
              run: () =>
                copyImage(image).then(
                  (kind) => done(kind === "image" ? "Image copied" : "Image address copied"),
                  failed,
                ),
            },
            {
              label: external ? "Copy image address" : "Copy image path",
              run: () => navigator.clipboard.writeText(raw).then(() => done("Copied"), failed),
            },
            null,
            {
              label: "Open image in new tab",
              run: () => window.open(image.src, "_blank", "noopener"),
            },
          ],
        });
      } else if (svg && figure) {
        event.preventDefault();
        const pre = figure.closest<HTMLElement>("pre");
        const block = figure.closest<HTMLElement>(".med-md-block");
        const start = Number(pre?.dataset.sourceLine ?? block?.dataset.blockLine);
        const end = Number(pre?.dataset.sourceEnd ?? block?.dataset.blockEnd);
        setMenu({
          x: event.clientX,
          y: event.clientY,
          label: "Diagram actions",
          items: [
            {
              label: "Copy as image",
              run: () => copyDiagram(svg).then(() => done("Diagram copied"), failed),
            },
            {
              label: "Copy as SVG",
              run: () => copyDiagramSvg(svg).then(() => done("SVG copied"), failed),
            },
            ...(start && end
              ? [
                  {
                    label: "Copy text",
                    run: () =>
                      navigator.clipboard
                        .writeText(diagramSource(model.getText(), start, end))
                        .then(() => done("Mermaid copied"), failed),
                  },
                ]
              : []),
          ],
        });
      }
    };
    pane.addEventListener("contextmenu", openMenu);
    return () => pane.removeEventListener("contextmenu", openMenu);
  }, [model, say]);
  const toc = result ? contentsOf(result.headings) : [];
  // The heading being read: the last one above a line near the pane's top,
  // or the last one once the pane reaches the document's end.
  const updateHeading = () => {
    const pane = scroller.current;
    if (!pane || !toc.length) return;
    const nodes = toc.flatMap(({ id }) => {
      const node = pane.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
      return node && !folded(node) ? [node] : [];
    });
    const atEnd = pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2;
    const top = pane.getBoundingClientRect().top + 100;
    const current = atEnd
      ? nodes.at(-1)
      : nodes.findLast((node) => node.getBoundingClientRect().top <= top);
    setHeading(current?.id ?? "");
  };
  // A list taller than the pane scrolls to keep the current heading in view.
  useEffect(() => {
    const list = contents.current;
    const entry = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !entry || list.scrollHeight <= list.clientHeight) return;
    const above = entry.offsetTop - list.scrollTop;
    if (above < 24 || above + entry.offsetHeight > list.clientHeight - 24)
      list.scrollTop = entry.offsetTop - list.clientHeight / 2;
  }, [heading]);
  const read = toc.findIndex(({ id }) => id === heading);
  return (
    <section
      ref={rootRef}
      className="med-markdown"
      aria-label="Markdown preview"
      data-find-open={findOpen ? "" : undefined}
    >
      {findOpen && (
        <FindBar
          inputRef={findInput}
          query={findQuery}
          options={findOptions}
          count={findCount}
          placeholder="Find in page"
          onQuery={(next) => {
            setFindQuery(next);
            syncFind(true, next, findOptions, "first");
          }}
          onOptions={(next) => {
            setFindOptions(next);
            syncFind(true, findQuery, next, "first");
          }}
          onNext={() => syncFind(true, findQuery, findOptions, "next")}
          onPrevious={() => syncFind(true, findQuery, findOptions, "prev")}
          onClose={closeFindBar}
        />
      )}
      {tools && (
        <div className="med-md-tools" role="toolbar" aria-label="Page">
          {tools}
        </div>
      )}
      {error && (
        <div role="alert" className="med-md-notice">
          {error}
        </div>
      )}
      <div
        className="med-md-scroll"
        ref={scroller}
        tabIndex={-1}
        onScroll={updateHeading}
        data-render-ms={result?.milliseconds}
      >
        <div className="med-md-page" data-toc={toc.length ? "" : undefined}>
          {toc.length > 0 && (
            <nav className="med-md-toc" aria-label="Table of contents" ref={contents}>
              <ol>
                {toc.map((h, index) => (
                  <li key={h.id}>
                    <button
                      aria-current={heading === h.id ? "location" : undefined}
                      data-read={index < read ? "" : undefined}
                      style={{ "--med-md-toc-depth": h.depth } as CSSProperties}
                      onClick={() => {
                        const target = scroller.current?.querySelector(`#${CSS.escape(h.id)}`);
                        if (target) scrollController.current?.reveal(target);
                        model.navigate(h.line);
                        setHeading(h.id);
                      }}
                    >
                      {h.text}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <article ref={prose} className="med-md-prose">
            {result?.blocks.map((block, index) => (
              <Block
                key={index}
                block={block}
                vault={vault}
                source={file.source}
                path={file.path}
              />
            ))}
            {result && !result.blocks.length && (
              <p className="med-md-empty">Your words will appear here.</p>
            )}
          </article>
        </div>
      </div>
      <PointMenu menu={menu} onClose={() => setMenu(null)} />
      {copied && (
        <div key={copied.id} role="status" className="med-md-copied">
          {copied.text}
        </div>
      )}
    </section>
  );
}
