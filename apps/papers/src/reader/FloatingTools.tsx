import { useEffect, useRef, type ReactNode } from "react";

export function FloatingTools({ children, engaged }: { children: ReactNode; engaged: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = bar.current!,
      pane = node.parentElement!;
    let timer = 0;
    let last = -200;
    function hide() {
      node.dataset.rest = "";
    }
    function wake() {
      if (!node.hasAttribute("data-rest") && performance.now() - last < 180) return;
      last = performance.now();
      node.removeAttribute("data-rest");
      clearTimeout(timer);
      timer = window.setTimeout(hide, 2300);
    }
    function scroll(e: Event) {
      if (
        e.target instanceof Element &&
        e.target.matches(".pdf-scroll,.article-scroll") &&
        performance.now() - last > 360
      )
        hide();
    }
    const stop = new AbortController();
    const options = { signal: stop.signal, passive: true };
    // Assistive technology can activate a control without a pointer or
    // key event. Keep it visible through the scroll caused by zooming.
    node.addEventListener("click", wake, options);
    pane.addEventListener("pointermove", wake, options);
    pane.addEventListener("pointerdown", wake, options);
    pane.addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey) wake();
      },
      options,
    );
    pane.addEventListener("scroll", scroll, { ...options, capture: true });
    window.addEventListener("keydown", wake, options);
    wake();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, []);
  return (
    <div
      className="reader-tools"
      ref={bar}
      data-engaged={engaged || undefined}
      role="group"
      aria-label="Reading controls"
    >
      {children}
    </div>
  );
}
