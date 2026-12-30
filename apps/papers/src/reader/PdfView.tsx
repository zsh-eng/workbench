import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from "react";
import {
  buildPageLayoutFromTextContent,
  createPdfSelection,
  type PdfSelectionController,
  type NormalizedRect,
} from "textglide";
import type { PDFDocumentProxy, PageViewport } from "pdfjs-dist";
import "textglide/styles.css";
import { Delayed } from "../ui";
import { message } from "../library";
import type { Mark } from "../model";
import { bindZoom, scrollFor, type Zoom, type ZoomControls } from "./pageZoom";
import { Page } from "./Page";
import { bufferSpreads, pagePaintQueue } from "./raster";
import { Navigator } from "./Navigator";
import { Contents } from "./Contents";
import { articleSections, markedPages } from "./sections";
import { openPDF } from "./pdf";
import { layout, at, screenBox, pdfBox } from "./geometry";
import { locate, matches, type Interval } from "./anchors";
import type { Surface } from "./types";

type Props = Surface & {
  area: boolean;
  setArea: (on: boolean) => void;
  zoomControls: Ref<ZoomControls>;
  zoomTo: (n: number) => void;
  count: (n: number) => void;
};
type Ready = { doc: PDFDocumentProxy; controller: PdfSelectionController; ratio: number };
type Result = { page: number; index: number; query: string; offsets?: Interval };
const none: Mark[] = [];

export default function PdfView({
  contents,
  closeContents,
  nav,
  edition,
  library,
  select,
  progress,
  marks,
  initial,
  zoom: initialScale,
  zoomControls,
  zoomTo,
  area,
  setArea,
  count,
  query,
  hits,
  hit,
  jump,
  report,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [ready, loaded] = useState<Ready>();
  const [error, fail] = useState("");
  const [size, resize] = useState({ width: 0, height: 0 });
  // Before the document is ready the toolbar can already change its
  // opening scale. Once mounted, the viewer owns the gesture state.
  const [view, setView] = useState<Zoom>();
  const scale = view?.value ?? initialScale;
  const [range, setRange] = useState({ start: 0, end: 0 });
  const windowRange = useRef(range);
  const [paints] = useState(pagePaintQueue);
  const revealed = useRef<NormalizedRect>(undefined);
  const zoomer = useRef<ReturnType<typeof bindZoom>>(undefined);
  useImperativeHandle<ZoomControls | null, ZoomControls | null>(
    zoomControls,
    () => (ready && size.width ? { adjust: (step) => zoomer.current?.adjust(step) } : null),
    [ready, size.width],
  );
  const restoredView = useRef(view);
  const assumed = useRef(0);
  const centered = useRef<Result>(undefined);
  const [ratios, measure] = useState(new Map<number, number>());
  const endArea = useCallback(() => setArea(false), [setArea]);
  const request = useMemo(() => ({ query }), [query]);
  const [response, results] = useState<{ key: typeof request; values: Result[] }>();
  const found = response?.key === request ? response.values[hit] : undefined;
  const [match, exact] = useState<Result>();
  const viewport = useRef(new Map<number, PageViewport>());
  const position = useRef({ page: initial.page, offset: initial.offset });
  const [zoteroTop] = useState(initial.pdfTop);
  const cache = useRef(new Map<number, string>());
  const areaActive = useRef(false);
  const [file] = useState(() => edition.pdf!);
  const restoredTop = useRef<number>(undefined);
  const register = useCallback((number: number, view: PageViewport) => {
    viewport.current.set(number, view);
    const ratio = view.height / view.width;
    if (Math.abs(ratio - assumed.current) > 1e-6)
      measure((old) => (old.get(number) === ratio ? old : new Map(old).set(number, ratio)));
  }, []);
  useLayoutEffect(() => {
    const el = root.current!;
    const listener = new ResizeObserver(() => {
      const width = el.clientWidth,
        height = el.clientHeight;
      resize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    });
    listener.observe(el);
    return () => listener.disconnect();
  }, []);
  useEffect(() => {
    const scroller = root.current!;
    let task: ReturnType<typeof openPDF> | undefined;
    let controller: PdfSelectionController | undefined;
    let stopped = false;
    async function load() {
      const bytes = new Uint8Array(await (await library.file(file)).arrayBuffer());
      if (stopped) return;
      task = openPDF(bytes);
      const doc = await task.promise;
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (stopped) return;
      viewport.current.set(1, first);
      assumed.current = first.height / first.width;
      if (zoteroTop !== undefined) {
        const index = Math.min(position.current.page, doc.numPages);
        const view = index === 1 ? first : (await doc.getPage(index)).getViewport({ scale: 1 });
        if (stopped) return;
        const [, y] = view.convertToViewportPoint(0, zoteroTop);
        position.current = { page: index, offset: Math.max(0, Math.min(0.999, y / view.height)) };
        register(index, view);
      }
      controller = createPdfSelection({
        scroller,
        pageCount: doc.numPages,
        shouldIgnoreTarget: (target) =>
          areaActive.current ||
          (target instanceof Element && !!target.closest("button,.area-tool")),
        async loadPageLayout(number) {
          const page = await doc.getPage(number);
          const view = page.getViewport({ scale: 1 });
          viewport.current.set(number, view);
          return buildPageLayoutFromTextContent(number, await page.getTextContent(), view);
        },
        onComplete(selection) {
          if (!selection || selection.incompletePages.length || !selection.text.trim()) return;
          const anchors = selection.pages.flatMap((s) => {
            const v = viewport.current.get(s.page);
            return v ? [{ page: s.page, rects: s.rects.map((r) => pdfBox(v, r)) }] : [];
          });
          if (!anchors.length) return;
          const start = selection.pages[0];
          const page = scroller
            .querySelector('[data-page="' + start.page + '"]')
            ?.getBoundingClientRect();
          const r = start.rects[0];
          const x = page && r ? page.x + (r.x + r.width / 2) * page.width : innerWidth / 2;
          const y = page && r ? page.y + r.y * page.height : innerHeight / 2;
          select({ anchors, quote: selection.text, x, y, clear: () => controller?.clear() });
        },
      });
      count(doc.numPages);
      loaded({ doc, controller, ratio: first.height / first.width });
    }
    void load().catch((e) => {
      if (!stopped) fail(message(e));
    });
    return () => {
      stopped = true;
      controller?.destroy();
      void task?.destroy();
    };
  }, [library, file, count, select, register, zoteroTop]);
  const gap = size.width < 600 ? 8 : 22;
  const fit = Math.max(1, Math.min(size.width - gap * 2, 860));
  const width = Math.round(fit * scale);
  const book = useMemo(
    () => layout(ready?.doc.numPages ?? 0, width, ready?.ratio ?? 1, ratios, gap),
    [ready, width, ratios, gap],
  );
  const frames = book.frames;
  const updateWindow = useCallback(
    (scroll: number, target?: number) => {
      if (!frames.length) return;
      paints.focus(
        at(frames, scroll + gap + 1).page,
        at(frames, scroll + size.height).page,
        target,
      );
      // Keep nearby pages ready when pinching out, too. Only notify React
      // when the mounted page range actually changes.
      // A pinch can shrink to 50% around either edge of the viewport.
      // Keep enough pages even at the very first and last page.
      const margin = size.height * Math.max(0.85, 2 * scale - 1);
      const start = at(frames, scroll - margin).page - 1;
      const end = at(frames, scroll + size.height + margin).page;
      const prior = windowRange.current;
      const next = bufferSpreads(frames, start, end, prior, fit, devicePixelRatio, paints.pixels);
      if (prior.start !== next.start || prior.end !== next.end) {
        windowRange.current = next;
        setRange(next);
      }
    },
    [frames, size.height, scale, paints, gap, fit],
  );
  const remember = useCallback(
    (top: number) => {
      revealed.current = undefined;
      const frame = at(frames, top + gap + 1);
      position.current = {
        page: frame.page,
        offset: Math.max(0, Math.min(0.99999, (top + gap - frame.top) / frame.height)),
      };
      updateWindow(top);
      progress(position.current);
    },
    [frames, gap, updateWindow, progress],
  );
  const go = useCallback(
    (n: number, target: number | NormalizedRect = 0, restoring = false) => {
      const el = root.current;
      if (!el || !frames.length) return;
      if (!restoring) zoomer.current?.interrupt();
      const page = Math.min(Math.max(1, n), frames.length);
      const frame = frames[page - 1];
      // At high zoom a margin measured only in page units can put
      // the requested mark below the viewport or beyond a panned edge.
      const box = typeof target === "number" ? undefined : target;
      revealed.current = box;
      const offset =
        typeof target === "number"
          ? target
          : Math.max(
              0,
              Math.min(0.999, target.y - Math.min(0.19, (el.clientHeight * 0.25) / frame.height)),
            );
      if (box && frame.width > el.clientWidth) {
        const x = frame.width * box.x,
          w = frame.width * box.width;
        if (x < el.scrollLeft || x + w > el.scrollLeft + el.clientWidth)
          el.scrollLeft =
            x - Math.max(0, Math.min(el.clientWidth * 0.12, (el.clientWidth - w) / 2));
      }
      el.scrollTop = Math.round(frame.top - gap + offset * frame.height);
      updateWindow(el.scrollTop, page);
      position.current = { page, offset };
      restoredTop.current = el.scrollTop;
      if (!restoring) progress({ page, offset });
    },
    [frames, gap, progress, updateWindow],
  );
  const goRef = useRef(go);
  const priorWidth = useRef(width);
  useLayoutEffect(() => {
    goRef.current = go;
    const el = root.current!;
    if (!frames.length || !size.width) return;
    if (view?.anchor && view !== restoredView.current) {
      const { left, top } = scrollFor(book, size, view.anchor);
      el.scrollTo(left, top);
      restoredTop.current = el.scrollTop;
      remember(el.scrollTop);
    } else {
      go(position.current.page, revealed.current ?? position.current.offset, true);
      if (!revealed.current && width !== priorWidth.current)
        el.scrollLeft = Math.max(0, (width - size.width) / 2);
    }
    priorWidth.current = width;
    restoredView.current = view;
    const motion = bindZoom(el, book, size, fit, scale, (next) => {
      setView(next);
      zoomTo(next.value);
    });
    zoomer.current = motion;
    return () => {
      motion.dispose();
      zoomer.current = undefined;
    };
  }, [book, frames, go, fit, view, scale, size, width, remember, zoomTo]);
  const byPage = useMemo(() => {
    const list = new Map<number, Mark[]>();
    for (const m of marks)
      for (const a of m.anchors) {
        const items = list.get(a.page) ?? [];
        items.push(m);
        list.set(a.page, items);
      }
    return list;
  }, [marks]);
  const fallback = useCallback(
    async (doc: PDFDocumentProxy, active: () => boolean) => {
      const headings = await articleSections(doc, edition, library, active).catch(() => []);
      return headings.length ? headings : markedPages(byPage, doc.numPages);
    },
    [edition, library, byPage],
  );
  const text = useCallback(async (doc: PDFDocumentProxy, page: number) => {
    const prior = cache.current.get(page);
    if (prior !== undefined) return prior;
    const content = await (await doc.getPage(page)).getTextContent();
    const value = content.items.map((i) => ("str" in i ? i.str : "")).join("");
    cache.current.set(page, value);
    return value;
  }, []);
  useEffect(() => {
    if (!ready || !jump) return;
    let cancelled = false;
    const { doc } = ready;
    async function jumpTo(target: NonNullable<typeof jump>) {
      exact(undefined);
      if (target.page) {
        goRef.current(target.page, target.region);
        return;
      }
      const mark = target.mark;
      if (!mark) return;
      const a = mark.anchors[0];
      if (a && a.page <= doc.numPages) {
        const view = (await doc.getPage(a.page)).getViewport({ scale: 1 });
        const box = a.rects[0] ? screenBox(view, a.rects[0]) : 0;
        if (!cancelled) goRef.current(a.page, box);
        return;
      }
      let unique: Result | undefined;
      if (mark.quote)
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const offsets = locate(await text(doc, n))({ quote: mark.quote });
          if (offsets) {
            if (unique) {
              unique = undefined;
              break;
            }
            unique = { page: n, offsets, index: 0, query: "" };
          }
        }
      if (cancelled) return;
      if (unique) {
        goRef.current(unique.page);
        exact(unique);
      } else report("No unique PDF match. The original annotation is in Notes.");
    }
    void jumpTo(jump).catch((e) => {
      if (!cancelled) report(message(e));
    });
    return () => {
      cancelled = true;
    };
  }, [ready, jump, report, text]);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const { doc } = ready;
    async function find() {
      const values: Result[] = [];
      for (let n = 1; n <= doc.numPages && !cancelled && values.length < 5000; n++) {
        const page = await text(doc, n);
        matches(page, query, 5000 - values.length).forEach((_, index) =>
          values.push({ page: n, index, query }),
        );
      }
      if (!cancelled) {
        hits(values.length);
        results({ key: request, values });
      }
    }
    if (!query.trim()) return;
    const time = window.setTimeout(() => {
      void find().catch((e) => {
        if (!cancelled) report(message(e));
      });
    }, 185);
    return () => {
      cancelled = true;
      clearTimeout(time);
    };
  }, [query, ready, hits, report, text, request]);
  useEffect(() => {
    if (!found || found === centered.current) return;
    const { start, end } = windowRange.current;
    if (found.page <= start || found.page > end) goRef.current(found.page);
    else paints.prioritize(found.page);
  }, [found, paints]);
  const reveal = useCallback(
    (item: Result, target: Range) => {
      const el = root.current;
      if (!el || centered.current === item) return;
      zoomer.current?.interrupt();
      centered.current = item;
      const frame = target.getBoundingClientRect(),
        bounds = el.getBoundingClientRect();
      el.scrollTop = Math.max(
        frames[item.page - 1].top - gap,
        el.scrollTop + frame.top - bounds.top - el.clientHeight * 0.32,
      );
      remember(el.scrollTop);
      if (frame.left < bounds.left || frame.right > bounds.right)
        el.scrollLeft += frame.left - bounds.left - el.clientWidth * 0.3;
    },
    [frames, gap, remember],
  );
  useEffect(() => {
    areaActive.current = area;
    if (area) ready?.controller.clear();
  }, [area, ready]);
  const search = query ? found : match;
  const { start, end } = range;
  return (
    <>
      <div
        className="pdf-scroll"
        ref={root}
        onScroll={(e) => {
          if (!frames.length) return;
          const next = e.currentTarget.scrollTop;
          zoomer.current?.scrolled();
          if (next === restoredTop.current) return;
          restoredTop.current = undefined;
          // A deliberate scroll supersedes a pending jump on a slow page.
          if (search) centered.current = search;
          remember(next);
        }}
      >
        {error ? (
          <div className="blank" role="alert">
            <p>{error}</p>
          </div>
        ) : !ready ? (
          <Delayed>
            <div className="opening" role="status">
              Opening PDF…
            </div>
          </Delayed>
        ) : (
          <div className="pdf-extent" style={{ minWidth: width }}>
            <div className="pages-track" style={{ width, height: book.height }}>
              {frames.slice(start, end).map((frame) => (
                <Page
                  frame={frame}
                  key={frame.page}
                  {...ready}
                  register={register}
                  fit={fit}
                  paints={paints}
                  reveal={reveal}
                  marks={byPage.get(frame.page) ?? none}
                  active={jump?.mark?.id}
                  search={search?.page === frame.page ? search : undefined}
                  select={select}
                  go={go}
                  area={area}
                  endArea={endArea}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {nav.host && (
        <Navigator nav={nav} source={{ pdf: true, doc: ready?.doc, jump: go, fallback }} />
      )}
      {contents && (
        <Contents
          source={{ pdf: true, doc: ready?.doc, jump: go, fallback }}
          close={closeContents}
        />
      )}
    </>
  );
}
