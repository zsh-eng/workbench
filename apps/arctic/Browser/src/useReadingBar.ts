import { useEffect, useRef } from "react";

// Measure from the last change of direction. Ignore small trackpad reversals
// and clamp rubber-band scrolling at both ends of the document.
export function useReadingBar<T extends HTMLElement>(
  articleId: string | undefined,
  compact = false,
  autoHide = true,
) {
  const bar = useRef<T>(null);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    let frame = 0;
    let anchor = window.scrollY;
    let hidden = false;
    element.removeAttribute("data-hidden");
    const update = () => {
      frame = 0;
      const max = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const y = Math.max(0, Math.min(window.scrollY, max));
      element.style.setProperty("--progress", String(max ? y / max : 0));
      element.toggleAttribute("data-scrolled", y > 4);

      // Keep popovers attached even when changing type reflows the article.
      if (
        !autoHide ||
        y <= 64 ||
        y >= max - 48 ||
        element.querySelector("[aria-expanded=true]") ||
        document.querySelector(
          ".detent-sheet-overlay, [data-arctic-stream-notebook]",
        )
      ) {
        hidden = false;
        anchor = y;
      } else {
        anchor = hidden ? Math.max(anchor, y) : Math.min(anchor, y);
        if (hidden ? anchor - y >= 10 : y - anchor >= 32) {
          hidden = !hidden;
          anchor = y;
        }
      }
      element.toggleAttribute("data-hidden", hidden);
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    // A tap on plain copy brings the actions back without moving the page.
    // Leave selections, links and annotation tools to the reader.
    const reveal = (event: MouseEvent) => {
      if (
        !hidden ||
        event.defaultPrevented ||
        !getSelection()?.isCollapsed ||
        !(event.target instanceof Element) ||
        !event.target.closest(".prose") ||
        event.target.closest("a,button,input,summary,[contenteditable]") ||
        document.querySelector(".arctic-island, .passage-bar")
      )
        return;
      hidden = false;
      anchor = window.scrollY;
      element.removeAttribute("data-hidden");
    };
    // Restoring a saved line after an image decodes isn't a reversal.
    const rebase = (event: Event) => {
      if (event instanceof CustomEvent) anchor += event.detail;
    };
    update();
    window.addEventListener("arctic:reanchor", rebase);
    window.addEventListener("click", reveal);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("arctic:reanchor", rebase);
      window.removeEventListener("click", reveal);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [articleId, compact, autoHide]);
  return bar;
}
