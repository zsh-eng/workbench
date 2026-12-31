import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { X } from "lucide-react";
import { Magnifier } from "@workbench/workspace-icons";
import { IconButton } from "../ui";
import { sidebarKeys } from "../sidebars";
import { Contents, type Source } from "./Contents";
import type { Navigation } from "./types";
import "./outline.css";

function Thumbnail({ doc, page }: { doc: PDFDocumentProxy; page: number }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = host.current!;
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    let cancelled = false;
    async function render() {
      const pdf = await doc.getPage(page);
      if (cancelled) return;
      const view = pdf.getViewport({ scale: 1 });
      const scale = Math.min(2, devicePixelRatio) * Math.min(118 / view.width, 148 / view.height);
      const viewport = pdf.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = pdf.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) root.replaceChildren(canvas);
    }
    // Skip intermediate thumbnails on a fast fling. A failed thumbnail never
    // prevents jumping to that page.
    const timer = window.setTimeout(() => void render().catch(() => {}), 65);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [doc, page]);
  return <span className="thumbnail" ref={host} aria-hidden="true" />;
}

const stride = 192;
function Pages({
  doc,
  jump,
  page,
  close,
}: {
  doc: PDFDocumentProxy;
  jump: (n: number, offset: number) => void;
  page: number;
  close: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ start: 0, end: 0 });
  useLayoutEffect(() => {
    const el = root.current!;
    function resize() {
      const start = Math.max(0, Math.floor(el.scrollTop / stride) - 1);
      const end = Math.min(doc.numPages, Math.ceil((el.scrollTop + el.clientHeight) / stride) + 1);
      setWindow((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    el.addEventListener("scroll", resize, { passive: true });
    return () => {
      el.removeEventListener("scroll", resize);
      observer.disconnect();
    };
  }, [doc]);
  useLayoutEffect(() => {
    const el = root.current!;
    const top = (page - 1) * stride;
    if (top < el.scrollTop || top + stride > el.scrollTop + el.clientHeight)
      el.scrollTop = top - (el.clientHeight - stride) / 2;
  }, [page, doc]);
  const go = (n: number) => {
    jump(n, 0);
    close();
  };
  return (
    <div
      ref={root}
      className="thumbnails"
      aria-label="Page thumbnails"
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const dest = Math.min(doc.numPages, Math.max(1, page + (e.key === "ArrowDown" ? 1 : -1)));
        go(dest);
        requestAnimationFrame(() =>
          root.current
            ?.querySelector<HTMLButtonElement>('[aria-current="page"]')
            ?.focus({ preventScroll: true }),
        );
      }}
    >
      <div style={{ height: doc.numPages * stride }}>
        {Array.from({ length: Math.max(0, window.end - window.start) }, (_, i) => {
          const number = i + window.start + 1;
          return (
            <button
              key={number}
              aria-current={page === number ? "page" : undefined}
              aria-label={"Go to page " + number}
              style={{ top: (number - 1) * stride, height: stride }}
              onClick={() => go(number)}
            >
              <Thumbnail doc={doc} page={number} />
              <span>{number}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Navigator({ nav, source }: { nav: Navigation; source: Source }) {
  const [outline, show] = useState(!source.pdf);
  if (!nav.host) return null;
  const pages = source.pdf && !outline;
  return createPortal(
    <>
      <div className="rail-top">
        {source.pdf ? (
          <>
            <button aria-pressed={!pages} onClick={() => show(true)}>
              Outline
            </button>
            <button aria-pressed={pages} onClick={() => show(false)}>
              Pages
            </button>
          </>
        ) : (
          <strong className="outline-heading">Outline</strong>
        )}
        <IconButton
          className="outline-find"
          label={source.pdf ? "Find a section or page" : "Find a section"}
          title={source.pdf ? "Find a section or page (O)" : "Find a section (O)"}
          onClick={nav.find}
        >
          <Magnifier />
        </IconButton>
        <IconButton
          className="end"
          label="Close navigator"
          shortcut={sidebarKeys.primary}
          onClick={nav.close}
        >
          <X />
        </IconButton>
      </div>
      {pages ? (
        source.doc && (
          <Pages doc={source.doc} page={nav.page} jump={source.jump} close={nav.picked} />
        )
      ) : (
        <Contents source={source} close={nav.picked} page={nav.page} />
      )}
    </>,
    nav.host,
  );
}
