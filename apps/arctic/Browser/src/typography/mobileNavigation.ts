import { useEffectEvent, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

// Ignore bounce and small reversals. The full dock is always available
// at the top, during search, and when navigating with the keyboard.
export function useHideTabs(enabled: boolean) {
  const [hidden, setHidden] = useState(false);
  if (!enabled && hidden) setHidden(false);
  useLayoutEffect(() => {
    if (!enabled) return;
    const mobile = matchMedia("(width < 810px)");
    let anchor = window.scrollY;
    function update() {
      const max = document.documentElement.scrollHeight - innerHeight;
      const y = Math.max(0, Math.min(scrollY, max));
      if (!mobile.matches || y < 32 || y < anchor - 20) {
        setHidden(false);
        anchor = y;
      } else if (
        y > anchor + 44 &&
        !document.querySelector(".shelf-tabs :focus-visible")
      ) {
        setHidden(true);
        anchor = y;
      }
    }
    function reveal(event: KeyboardEvent) {
      if (event.key === "Tab") setHidden(false);
    }
    window.addEventListener("keydown", reveal);
    window.addEventListener("scroll", update, { passive: true });
    mobile.addEventListener("change", update);
    return () => {
      window.removeEventListener("keydown", reveal);
      window.removeEventListener("scroll", update);
      mobile.removeEventListener("change", update);
    };
  }, [enabled]);
  return enabled && hidden;
}

export function useSwipeHome(id: string | undefined, leave: () => void) {
  const go = useEffectEvent(leave);
  const [preview, show] = useState(false);
  useLayoutEffect(() => {
    if (!id) return;
    const reader = document.querySelector<HTMLElement>(".type-study");
    if (!reader) return;
    const page = reader;
    const root = document.documentElement;
    let drag:
      | {
          x: number;
          y: number;
          last: number;
          time: number;
          speed: number;
          dx: number;
          offset: number;
        }
      | undefined;
    let settling: Animation | undefined;
    let leaving = false;
    function position(progress: number) {
      root.style.setProperty("--back-progress", String(progress));
    }
    function dismissPreview() {
      settling = undefined;
      delete root.dataset.swipeHome;
      root.style.removeProperty("--back-progress");
      show(false);
    }
    function clear() {
      drag = undefined;
      dismissPreview();
    }
    function start(e: TouchEvent) {
      if (leaving) return;
      if (e.touches.length !== 1) return clear();
      const touch = e.touches[0]!;
      const target = e.target;
      if (
        !(target instanceof Element) ||
        !target.closest(".study-sheet") ||
        innerWidth >= 810 ||
        touch.clientX < 24 ||
        visualViewport?.scale !== 1 ||
        !getSelection()?.isCollapsed ||
        document.querySelector(
          "dialog[open],.study-menu,.menu,.article-find,.passage-bar,.arctic-island,[data-arctic-stream-notebook],.detent-sheet-overlay",
        ) ||
        target.closest(
          "a,button,input,textarea,select,video,audio,[contenteditable]",
        )
      )
        return;
      // A table or code block owns its own horizontal gesture.
      for (
        let n: Element | null = target;
        n && n !== page;
        n = n.parentElement
      ) {
        if (
          n.scrollWidth > n.clientWidth &&
          /auto|scroll/.test(getComputedStyle(n).overflowX)
        )
          return;
      }
      drag = {
        x: touch.clientX,
        y: touch.clientY,
        last: touch.clientX,
        time: e.timeStamp,
        dx: 0,
        offset: 0,
        speed: 0,
      };
    }
    function move(e: TouchEvent) {
      if (!drag) return;
      if (
        !e.cancelable ||
        e.touches.length !== 1 ||
        !getSelection()?.isCollapsed
      )
        return clear();
      const t = e.touches[0]!;
      const dx = t.clientX - drag.x;
      const dy = Math.abs(t.clientY - drag.y);
      const begin = root.dataset.swipeHome !== "drag";
      if (begin) {
        if (Math.max(Math.abs(dx), dy) < 9) return;
        if (dx < dy * 1.4 || dx <= 0) {
          drag = undefined;
          return;
        }
        // Pick up a returning page where it is, without letting the old
        // transition dismiss the new preview.
        if (settling) {
          drag.offset = page.getBoundingClientRect().left;
          settling = undefined;
        }
        root.dataset.swipeHome = "drag";
      }
      e.preventDefault();
      drag.speed =
        (t.clientX - drag.last) / Math.max(1, e.timeStamp - drag.time);
      drag.last = t.clientX;
      drag.time = e.timeStamp;
      // Carry over the visual offset, never the previous gesture’s travel.
      drag.dx = dx;
      position(Math.min(1, Math.max(0, dx + drag.offset) / innerWidth));
      // Mount the shelf on the first frame that reveals it.
      if (begin) flushSync(() => show(true));
    }
    function end(e: TouchEvent) {
      if (!drag) return;
      if (root.dataset.swipeHome !== "drag") {
        drag = undefined;
        return;
      }
      const speed = e.timeStamp - drag.time < 85 ? drag.speed : 0;
      leaving =
        e.type === "touchend" &&
        speed > -0.4 &&
        (drag.dx > innerWidth * 0.36 || (drag.dx > 60 && speed > 0.55));
      drag = undefined;
      root.dataset.swipeHome = "settle";
      position(leaving ? 1 : 0);
      // Wait for the actual slide, including a shortened reversal. With
      // reduced motion or no distance left there is no transition to await.
      const slide = page
        .getAnimations()
        .find(
          (a) =>
            a instanceof CSSTransition && a.transitionProperty === "transform",
        );
      settling = slide;
      function finish() {
        if (settling !== slide) return;
        settling = undefined;
        if (leaving) go();
        // A new touch may already be waiting for horizontal intent.
        else dismissPreview();
      }
      if (slide) void slide.finished.then(finish, finish);
      else finish();
    }
    page.addEventListener("touchstart", start, { passive: true });
    page.addEventListener("touchmove", move, { passive: false });
    page.addEventListener("touchend", end);
    page.addEventListener("touchcancel", end);
    return () => {
      page.removeEventListener("touchstart", start);
      page.removeEventListener("touchmove", move);
      page.removeEventListener("touchend", end);
      page.removeEventListener("touchcancel", end);
      clear();
    };
  }, [id]);
  return preview;
}
