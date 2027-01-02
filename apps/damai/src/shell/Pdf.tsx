import type { VaultBackend } from "../vault/backend";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { getDocument, type PDFDocumentProxy, type PDFPageProxy } from "@workbench/pdf-runtime";
import { d, t } from "../design/tokens.stylex";
import { android } from "../design/platform";
import { Material, type MaterialName } from "../design/Material";
import { Icon, ui } from "../design/ui";
import { fileBlob } from "../vault/transfer";

import type { Entry } from "../vault/types";
import { paintPage } from "./pdfPaint";
import {
  pdfZoomLevels as levels,
  type PdfZoom as Zoom,
  type PdfPositions,
  type PdfReading,
} from "./pdfPositions";

const s = stylex.create({
  viewer: {
    height: "100%",
    containerType: "inline-size",
    backgroundColor: t.panel,
  },
  viewport: {
    display: "flex",
    containerType: "size",
    padding: 14,
    touchAction: "pan-x pan-y pinch-zoom",
    "@media (pointer:coarse)": { padding: 8 },
  },
  fitted: { touchAction: "pan-y pinch-zoom" },
  sheet: {
    flexShrink: 0,
    margin: "auto",
    backgroundColor: "#fff",
    boxShadow: t.miniShadow,
  },
  controls: {
    backgroundColor: t.canvas,
    paddingBlock: 6,
    gap: 4,
    justifyContent: "safe center",
    overflowX: "auto",
    flexShrink: 0,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: t.border,
    fontVariantNumeric: "tabular-nums",
    color: t.muted,
    fontSize: d.small,
    "@media (pointer:coarse)": { gap: 2, paddingBlock: 2 },
  },
  button: {
    width: 32,
    height: 32,
    borderRadius: d.m,
    "@media (pointer:coarse)": { width: 44, height: 44, borderRadius: 22 },
  },
  page: {
    color: t.ink,
    backgroundColor: t.panel,
    textAlign: "center",
    borderRadius: d.m,
    minWidth: 34,
    height: 28,
    "@media (pointer:coarse)": { minWidth: 44, height: 40, fontSize: 16 },
  },
  total: {
    whiteSpace: "nowrap",
    paddingInlineStart: 2,
    "@container (max-width: 260px)": { display: "none" },
  },
  zoom: {
    position: "relative",
    borderRadius: d.m,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    color: t.ink,
  },
  select: {
    height: 32,
    width: 76,
    borderRadius: d.m,
    paddingInlineStart: 8,
    paddingInlineEnd: 20,
    textAlign: "center",
    "@media (pointer:coarse)": { height: 44, fontSize: 16, width: 86 },
  },
  arrow: { position: "absolute", right: 5, pointerEvents: "none" },
  wide: { display: { default: "inline-flex", "@container (max-width: 445px)": "none" } },
  size: {
    paddingInline: 6,
    whiteSpace: "nowrap",
    "@container (max-width: 540px)": { display: "none" },
  },
});

type Props = {
  entry: Entry;
  vault: VaultBackend;
  positions: PdfPositions;
  pane: string;
  tab: string;
  size: string;
  download: () => void;
  children: ReactNode;
};

export default function Pdf({
  entry,
  vault,
  positions,
  pane,
  tab,
  size,
  download,
  children,
}: Props) {
  // The parent keys this preview by digest. Pinning or renaming a file
  // must not reopen its parser or discard the current page.
  const [source] = useState(entry);
  const [reading] = useState(() => positions.open(pane, tab, entry));
  const [doc, setDoc] = useState<PDFDocumentProxy | null>();
  useEffect(() => {
    let stopped = false;
    let task: ReturnType<typeof getDocument> | undefined;
    async function open() {
      const blob = await fileBlob(vault, source);
      if (stopped) return;
      const bytes = await blob.arrayBuffer();
      if (stopped) return;
      const base = location.origin + "/pdfjs/";
      task = getDocument({
        data: new Uint8Array(bytes),
        enableHWA: true,
        cMapUrl: base + "cmaps/",
        standardFontDataUrl: base + "standard_fonts/",
        wasmUrl: base + "wasm/",
        iccUrl: base + "iccs/",
      });
      const pdf = await task.promise;
      if (!stopped) setDoc(pdf);
    }
    function close() {
      stopped = true;
      void task?.destroy().catch(() => {});
      task = undefined;
    }
    void open().catch(() => {
      if (!stopped) setDoc(null);
      close();
    });
    return close;
  }, [source, vault]);

  if (doc === undefined)
    return (
      <p role="status" {...stylex.props(ui.empty)}>
        Opening PDF…
      </p>
    );
  if (!doc) return children;
  return <Pages doc={doc} reading={reading} size={size} download={download} />;
}

type Preview = { doc: PDFDocumentProxy; reading: PdfReading };

function Pages({ doc, reading, size, download }: Pick<Props, "size" | "download"> & Preview) {
  const viewport = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ clientX: number; clientY: number } | null>(null);
  const count = doc.numPages;
  const [number, setNumber] = useState(() => Math.min(count, reading.position.page));
  const [zoom, setZoom] = useState<Zoom>(() => reading.position.zoom);
  useLayoutEffect(() => reading.show(number, zoom), [number, zoom, reading]);
  const go = (page: number) => setNumber(Math.max(1, Math.min(count, page)));
  const step = (delta: number) => {
    // Percentages are relative to the fitted page. In width mode a tall
    // page may already be larger than the first few stops.
    const area = viewport.current!;
    const height = area.clientHeight - 2 * parseFloat(getComputedStyle(area).paddingTop);
    const from =
      zoom === "width"
        ? Math.round((100 * (area.firstElementChild?.clientHeight ?? height)) / Math.max(1, height))
        : zoom;
    setZoom(
      delta > 0
        ? (levels.find((n) => n > from) ?? zoom)
        : (levels.findLast((n) => n < from) ?? 100),
    );
  };
  const control = (
    label: string,
    icon: LucideIcon,
    glyph: MaterialName,
    onClick: () => void,
    disabled = false,
  ) =>
    android ? (
      <button
        type="button"
        aria-label={label}
        title={label}
        {...stylex.props(ui.icon, s.button)}
        onClick={onClick}
        disabled={disabled}
      >
        <Material name={glyph} size={22} />
      </button>
    ) : (
      <Icon
        label={label}
        xstyle={s.button}
        size={19}
        icon={icon}
        onClick={onClick}
        disabled={disabled}
      />
    );

  return (
    <div {...stylex.props(ui.col, s.viewer)}>
      <div
        ref={viewport}
        role="region"
        aria-label={"PDF page " + number + " of " + count}
        tabIndex={0}
        {...stylex.props(ui.fill, ui.scroll, s.viewport, zoom === 100 && s.fitted)}
        onTouchStart={(event) => {
          swipe.current = zoom === 100 && event.touches.length === 1 ? event.touches[0] : null;
        }}
        onTouchEnd={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start) return;
          const end = event.changedTouches[0];
          const dx = end.clientX - start.clientX;
          if (Math.abs(dx) > 55 && Math.abs(dx) > 2 * Math.abs(end.clientY - start.clientY))
            go(number + (dx < 0 ? 1 : -1));
        }}
        onDoubleClick={() => setZoom(zoom === 100 ? 200 : 100)}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const key = event.key;
          const el = event.currentTarget;
          const pan = el.scrollWidth > el.clientWidth;
          if (key === "PageDown" || (key === "ArrowRight" && !pan)) go(number + 1);
          else if (key === "PageUp" || (key === "ArrowLeft" && !pan)) go(number - 1);
          else if (key === "Home") go(1);
          else if (key === "End") go(count);
          else if (key === "+" || key === "=") step(1);
          else if (key === "-") step(-1);
          else if (key === "0") setZoom(100);
          else return;
          event.preventDefault();
        }}
      >
        <Page key={number} doc={doc} number={number} zoom={zoom} reading={reading} />
      </div>
      <div {...stylex.props(ui.row, s.controls)}>
        {control("Previous page", ChevronLeft, "arrow_back", () => go(number - 1), number === 1)}
        <input
          key={number}
          type="text"
          inputMode="numeric"
          enterKeyHint="go"
          aria-label="Page number"
          defaultValue={number}
          {...stylex.props(s.page)}
          style={{ width: String(count).length + 1 + "ch" }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            const field = e.currentTarget;
            const next = Number(field.value);
            field.value = String(number);
            if (Number.isSafeInteger(next) && next > 0) go(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.value = String(number);
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
        <span {...stylex.props(s.total)}> / {count}</span>
        {control(
          "Next page",
          ChevronRight,
          "arrow_forward",
          () => go(number + 1),
          number === count,
        )}
        <span {...stylex.props(ui.divide, s.wide)} />
        <Icon
          label="Zoom out"
          icon={Minus}
          xstyle={[s.button, s.wide]}
          disabled={zoom === 100}
          onClick={() => step(-1)}
        />
        <label {...stylex.props(ui.row, s.zoom)}>
          <select
            {...stylex.props(s.select)}
            aria-label="PDF zoom"
            value={zoom}
            onChange={(e) => setZoom(e.target.value === "width" ? "width" : Number(e.target.value))}
          >
            <option value={100}>Fit</option>
            <option value="width">Width</option>
            {levels.slice(1).map((level) => (
              <option key={level} value={level}>
                {level}%
              </option>
            ))}
          </select>
          <span {...stylex.props(ui.row, s.arrow)}>
            <ChevronDown size={14} aria-hidden />
          </span>
        </label>
        <Icon
          label="Zoom in"
          icon={Plus}
          xstyle={[s.button, s.wide]}
          disabled={zoom === levels.at(-1)}
          onClick={() => step(1)}
        />
        <span {...stylex.props(ui.divide, s.wide)} />
        <span {...stylex.props(s.size)}>{size}</span>
        {control("Download file", Download, "download", download)}
      </div>
      <span role="status" {...stylex.props(ui.sr)}>
        Page {number} of {count}
      </span>
    </div>
  );
}

function Page({ doc, number, zoom, reading }: Preview & { number: number; zoom: Zoom }) {
  const sheet = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState<number>();
  const [text, setText] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let stopped = false;
    let page: PDFPageProxy | undefined;
    let cancel: (() => void) | undefined;
    const fail = () => {
      if (stopped) return;
      cancel?.();
      cancel = undefined;
      setError(true);
    };
    void doc
      .getPage(number)
      .then((next) => {
        if (stopped) return;
        page = next;
        const view = page.getViewport({ scale: 1 });
        setAspect(view.width / view.height);
        cancel = paintPage(sheet.current!, page, fail);
        void page
          .getTextContent()
          .then(({ items }) => {
            if (!stopped) setText(items.map((item) => ("str" in item ? item.str : "")).join(" "));
          })
          .catch(() => {});
      })
      .catch(fail);
    return () => {
      stopped = true;
      cancel?.();
      page?.cleanup();
    };
  }, [doc, number]);
  useLayoutEffect(() => {
    const page = sheet.current;
    const area = page?.parentElement;
    if (!aspect || !page || !area) return;
    // The sheet has its final aspect ratio now. Store fractions of the
    // available pan so narrower splits and reopened tabs follow the page.
    let width = 0,
      height = 0;
    const restore = () => {
      const w = area.scrollWidth - area.clientWidth;
      const h = area.scrollHeight - area.clientHeight;
      if (width === w && height === h) return;
      width = w;
      height = h;
      const { x, y } = reading.position;
      area.scrollTo(x * width, y * height);
    };
    const remember = () => {
      // A resize can clamp the old scroll offsets before ResizeObserver.
      if (
        width !== area.scrollWidth - area.clientWidth ||
        height !== area.scrollHeight - area.clientHeight
      )
        return;
      const { x, y } = reading.position;
      // Don't accumulate rounding error as a divider moves by single pixels.
      if (Math.abs(area.scrollLeft - x * width) < 1 && Math.abs(area.scrollTop - y * height) < 1)
        return;
      reading.pan(
        width ? Math.max(0, Math.min(1, area.scrollLeft / width)) : x,
        height ? Math.max(0, Math.min(1, area.scrollTop / height)) : y,
      );
    };
    // Apply an explicit zoom in this layout pass. If we waited for the
    // observer, a first pan at the new zoom could be reset to the old place.
    restore();
    const resize = new ResizeObserver(restore);
    resize.observe(area);
    resize.observe(page);
    area.addEventListener("scroll", remember, { passive: true });
    const release = reading.mount(remember);
    return () => {
      release();
      resize.disconnect();
      area.removeEventListener("scroll", remember);
    };
  }, [aspect, error, reading, zoom]);
  if (error)
    return (
      <p role="status" {...stylex.props(ui.empty)}>
        Couldn’t preview this page. Try downloading the file.
      </p>
    );
  const width = !aspect
    ? 0
    : zoom === "width"
      ? "100cqw"
      : `calc(min(100cqw, 100cqh * ${aspect}) * ${zoom / 100})`;
  return (
    <>
      <div
        ref={sheet}
        aria-hidden="true"
        {...stylex.props(s.sheet)}
        style={{ width, aspectRatio: aspect }}
      />
      {text && <span {...stylex.props(ui.sr)}>{text}</span>}
    </>
  );
}
