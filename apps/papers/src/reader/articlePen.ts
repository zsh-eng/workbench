import { useLayoutEffect, useRef, type RefObject } from "react";
import { createPen, type PenHighlight } from "@zsh-eng/text-highlighter/pen";
import type { Mark } from "../model";

// Keep the selectable DOM, quote offsets and search ranges independent
// of the paint. The layer measures in the same space as the reflowed text.
export function useArticlePen(
  body: RefObject<HTMLElement | null>,
  content: HTMLElement | undefined,
  marks: Mark[],
  zoom: number,
) {
  const layer = useRef<HTMLDivElement>(null);
  const draw = useRef<(animate: boolean) => void>(undefined);
  const previous = useRef<Mark[]>(undefined);
  useLayoutEffect(() => {
    const root = body.current,
      host = layer.current;
    if (!content || !root || !host) return;
    const highlighter = createPen(host);
    const underline = createPen(host, { strokeClass: "text-pen-stroke band" });
    function paint(animate: boolean) {
      // The shared pen infers transforms from the layer's width divided by
      // offsetWidth. A fractional CSS width would scale every y coordinate
      // and put distant strokes several lines away from their passages.
      host!.style.width = root!.clientWidth + "px";
      const strokes: PenHighlight[] = [],
        bands: PenHighlight[] = [];
      for (const mark of root!.querySelectorAll<HTMLElement>("mark[data-mark]")) {
        if (mark.closest(".table-scroll,pre,.katex-display")) continue;
        const under = mark.classList.contains("underline");
        const colour = mark.style.getPropertyValue("--ink");
        (under ? bands : strokes).push({
          id: mark.dataset.mark!,
          colour,
          rects: mark.getClientRects(),
          deep: mark.hasAttribute("data-current"),
        });
      }
      const paper = getComputedStyle(document.documentElement).backgroundColor;
      highlighter.draw(strokes, { nib: "chisel", mark: "highlight", paper, animate });
      underline.draw(bands, { nib: "chisel", mark: "underline", paper, animate });
    }
    draw.current = paint;
    const reflow = () => paint(false);
    const size = new ResizeObserver(reflow);
    size.observe(root);
    const theme = new MutationObserver(reflow);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mode = matchMedia("(prefers-color-scheme: dark)");
    mode.addEventListener("change", reflow);
    root.addEventListener("toggle", reflow, true);
    root.addEventListener("load", reflow, true);
    document.fonts.addEventListener("loadingdone", reflow);
    return () => {
      draw.current = undefined;
      previous.current = undefined;
      mode.removeEventListener("change", reflow);
      root.removeEventListener("toggle", reflow, true);
      root.removeEventListener("load", reflow, true);
      document.fonts.removeEventListener("loadingdone", reflow);
      size.disconnect();
      theme.disconnect();
      highlighter.destroy();
      underline.destroy();
    };
  }, [body, content]);
  useLayoutEffect(() => {
    draw.current?.(previous.current !== undefined && previous.current !== marks);
    previous.current = marks;
  }, [content, marks, zoom]);
  return layer;
}
