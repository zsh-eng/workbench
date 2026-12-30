import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Delayed } from "../ui";
import {
  TextLayer,
  type PDFDocumentProxy,
  type PageViewport,
  type PDFPageProxy,
} from "@workbench/pdf-runtime";
import { type PdfSelectionController, type NormalizedRect } from "textglide";
import { findRangeByTextOffset } from "@zsh-eng/text-highlighter";
import { pin, screenBox, pdfBox, styleBox, type Frame } from "./geometry";
import { useInkMotion } from "./inkMotion";
import { ink, type Mark } from "../model";
import { external } from "../ui";
import { message } from "../library";
import { basePixels, raster, density, refine, type pagePaintQueue } from "./raster";
import { results, showMatches, clearMatches, type Interval } from "./anchors";
import type { Surface } from "./types";
type Link = { box: NormalizedRect; url?: string; page?: number };
async function links(doc: PDFDocumentProxy, page: PDFPageProxy, view: PageViewport) {
  const result: Link[] = [];
  for (const a of await page.getAnnotations({ intent: "display" })) {
    if (a.subtype !== "Link" || !a.rect) continue;
    const box = screenBox(view, a.rect);
    const url = external(a.url);
    if (url) {
      result.push({ box, url });
      continue;
    }
    if (!a.dest) continue;
    try {
      const dest = typeof a.dest === "string" ? await doc.getDestination(a.dest) : a.dest;
      if (!dest) continue;
      const index = typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0]);
      if (index >= 0 && index < doc.numPages) result.push({ box, page: index + 1 });
    } catch {
      /* Some authoring tools leave broken named destinations. */
    }
  }
  return result;
}
type Search = { page: number; index: number; query: string; offsets?: Interval };
interface Props {
  fit: number;
  paints: ReturnType<typeof pagePaintQueue>;
  reveal: (item: Search, target: Range) => void;
  frame: Frame;
  doc: PDFDocumentProxy;
  controller: PdfSelectionController;
  marks: Mark[];
  register: (page: number, v: PageViewport) => void;
  select: Surface["select"];
  go: (page: number) => void;
  active?: string;
  search?: Search;
  area: boolean;
  endArea: () => void;
}
interface Ready {
  view: PageViewport;
  text: HTMLElement;
  links: Link[];
}
function Sheet({
  frame,
  fit,
  paints,
  reveal,
  doc,
  controller,
  register,
  marks,
  select,
  go,
  active,
  search,
  area,
  endArea,
}: Props) {
  const { page: number, width, height, top } = frame;
  // Only the geometry changes during zoom. Keep the exact same DOM ranges,
  // glyph measurements and selection controller through every scale.
  const [{ logical, dpr, estimate }] = useState(() => {
    const logical = Math.min(fit, width);
    const dpr = devicePixelRatio;
    return { logical, dpr, estimate: basePixels(logical, logical * (height / width), dpr) };
  });
  const host = useRef<HTMLDivElement>(null);
  const [ready, set] = useState<Ready>();
  const zoom = useRef(width / logical);
  // Changing an inherited custom property on a text layer invalidates
  // styles on thousands of glyph spans. Only the layer itself moves.
  useLayoutEffect(() => {
    zoom.current = width / logical;
    const layer = host.current?.querySelector<HTMLElement>(".textLayer");
    if (layer) layer.style.transform = "scale(" + zoom.current + ")";
  }, [width, logical]);
  const [error, fail] = useState("");
  const [box, draw] = useState<NormalizedRect>();
  const origin = useRef<{ x: number; y: number; id: number }>(undefined);
  useEffect(() => {
    const root = host.current!;
    let cancelled = false;
    let stop: (() => void) | undefined;
    let release: (() => void) | undefined;
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    let text: TextLayer | undefined;
    async function paint() {
      const page = await doc.getPage(number);
      if (cancelled) return;
      const v = page.getViewport({ scale: 1 });
      register(number, v);
      const scale = logical / v.width;
      const viewport = page.getViewport({ scale });
      const ratio = density(logical, viewport.height, dpr);
      const base = raster(page, v, logical * ratio, viewport.height * ratio);
      const { canvas } = base;
      paints.pixels.set(number, canvas.width * canvas.height);
      task = base.job;
      const [content] = await Promise.all([page.getTextContent(), task.promise]);
      if (cancelled) return;
      const layer = document.createElement("div");
      layer.setAttribute("data-pdf-text-layer", "");
      layer.className = "textLayer";
      layer.style.setProperty("--total-scale-factor", String(scale * page.userUnit));
      layer.style.setProperty("--scale-factor", String(scale));
      text = new TextLayer({ textContentSource: content, container: layer, viewport });
      await text.render();
      if (cancelled) return;
      layer.style.width = viewport.width + "px";
      layer.style.height = viewport.height + "px";
      layer.style.transform = "scale(" + zoom.current + ")";
      root.replaceChildren(canvas, layer);
      release = refine(root, page, v, canvas);
      stop = controller.registerPage({
        page: number,
        pageElement: root,
        canvas,
        textLayer: layer,
        items: content.items.filter((item) => "str" in item),
        styles: content.styles,
        textDivs: text.textDivs,
      });
      const result = { view: v, text: layer, links: [] };
      set(result);
      void links(doc, page, v).then(
        (anchors) => {
          if (!cancelled && anchors.length) set({ ...result, links: anchors });
        },
        () => {}, // Malformed links do not invalidate the painted page.
      );
    }
    paints.pixels.set(number, estimate);
    const dequeue = paints.add(number, () =>
      paint().catch((e) => {
        if (!cancelled) fail(message(e));
      }),
    );
    return () => {
      paints.pixels.delete(number);
      dequeue();
      cancelled = true;
      task?.cancel();
      text?.cancel();
      release?.();
      stop?.();
    };
  }, [doc, number, logical, controller, register, paints, dpr, estimate]);
  const query = search?.query;
  const offsets = search?.offsets;
  const text = ready?.text;
  const ranges = useMemo(() => {
    if (!text || query === undefined) return [];
    const matched = offsets ? findRangeByTextOffset(text, offsets.start, offsets.end) : undefined;
    return matched ? [matched] : results(text, query);
  }, [query, offsets, text]);
  useEffect(() => {
    if (!search) return;
    const target = ranges[search.index];
    if (!target) return;
    showMatches(ranges, search.index);
    reveal(search, target);
    return clearMatches;
  }, [search, ranges, reveal]);
  const shapes = useMemo(
    () =>
      !ready
        ? []
        : marks.flatMap((mark) => {
            const anchor = mark.anchors.find((a) => a.page === number);
            if (!anchor) return [];
            const rects = anchor.rects
              .map((box) => screenBox(ready.view, box))
              .map((r) => (mark.kind === "note" ? pin(r, width, height) : r))
              .filter(
                (r) =>
                  r.width > 0 &&
                  r.height > 0 &&
                  r.x < 1 &&
                  r.y < 1 &&
                  r.x + r.width > 0 &&
                  r.y + r.height > 0,
              );
            return [{ mark, rects }];
          }),
    [marks, ready, number, width, height],
  );
  const pen = useInkMotion(shapes, !!ready, width, height, active);
  function point(e: PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min((e.clientX - b.left) / b.width, 1)),
      y: Math.max(0, Math.min((e.clientY - b.top) / b.height, 1)),
    };
  }
  return (
    <div
      className="sheet"
      data-page={number}
      style={{ top, width, height }}
      aria-label={"Page " + number}
    >
      {!ready &&
        (error ? (
          <div className="page-wait" role="alert">
            {error}
          </div>
        ) : (
          <Delayed>
            <div className="page-wait">Page {number}</div>
          </Delayed>
        ))}
      <div
        className="page-layer"
        ref={host}
        onClick={(e) => {
          if (!ready || controller.getSelection()) return;
          const b = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - b.left) / b.width,
            y = (e.clientY - b.top) / b.height;
          const inside = (r: NormalizedRect) =>
            x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
          const match = shapes.find((s) => s.rects.some(inside));
          if (match) {
            select({
              ...match.mark,
              mark: match.mark,
              x: e.clientX,
              y: e.clientY,
              clear: controller.clear,
            });
            return;
          }
          const link = ready.links.find((l) => inside(l.box));
          if (link?.url) window.open(link.url, "_blank", "noopener,noreferrer");
          else if (link?.page) go(link.page);
        }}
      />
      {ready && (
        <svg className="saved-ink" viewBox={"0 0 " + width + " " + height} aria-hidden="true">
          {shapes.map(({ mark, rects }) => {
            const color = ink(mark.color),
              on = mark.id === active;
            if (mark.kind === "note")
              return (
                <g key={mark.id} data-mark={mark.id}>
                  {rects.map((r, i) => (
                    <g
                      key={i}
                      transform={
                        "translate(" +
                        r.x * width +
                        " " +
                        r.y * height +
                        ") scale(" +
                        (r.width * width) / 22 +
                        ")"
                      }
                    >
                      <path
                        d="M3 1h16q2 0 2 2v11l-7 7H3q-2 0-2-2V3q0-2 2-2Z"
                        fill={color}
                        stroke={on ? "#2c292a" : "#302b2226"}
                        strokeWidth={on ? 1.5 : 1}
                      />
                      <path
                        d="M14 21v-7h7M5.5 7h11M5.5 11h8"
                        fill="none"
                        stroke="#241f1e"
                        strokeOpacity=".65"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                      />
                    </g>
                  ))}
                </g>
              );
            if (mark.kind === "area")
              return (
                <g key={mark.id} data-mark={mark.id}>
                  {rects.map((r, i) => (
                    <rect
                      key={i}
                      x={r.x * width}
                      y={r.y * height}
                      width={r.width * width}
                      height={r.height * height}
                      rx={2}
                      stroke={color}
                      strokeWidth={on ? 3 : 1.6}
                      fill={color}
                      fillOpacity={on ? 0.22 : 0.06}
                    />
                  ))}
                </g>
              );
            return null;
          })}
        </svg>
      )}
      <div ref={pen} className="pen-motion" aria-hidden="true" />
      {area && ready && (
        <div
          className="area-tool"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || origin.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            origin.current = { ...point(e), id: e.pointerId };
            draw(undefined);
          }}
          onPointerMove={(e) => {
            const start = origin.current;
            if (!start || start.id !== e.pointerId) return;
            const end = point(e);
            draw({
              x: Math.min(start.x, end.x),
              y: Math.min(start.y, end.y),
              width: Math.abs(start.x - end.x),
              height: Math.abs(start.y - end.y),
            });
          }}
          onPointerCancel={(e) => {
            if (origin.current?.id !== e.pointerId) return;
            origin.current = undefined;
            draw(undefined);
          }}
          onPointerUp={(e) => {
            if (origin.current?.id !== e.pointerId) return;
            origin.current = undefined;
            if (!box || box.width * width < 5 || box.height * height < 5) {
              draw(undefined);
              return;
            }
            select({
              quote: "",
              kind: "area",
              anchors: [{ page: number, rects: [pdfBox(ready.view, box)] }],
              x: e.clientX,
              y: e.clientY,
              clear: () => draw(undefined),
            });
            endArea();
          }}
        />
      )}
      {box && <div className="area-preview" style={styleBox(box)} />}
    </div>
  );
}
export const Page = memo(Sheet);
