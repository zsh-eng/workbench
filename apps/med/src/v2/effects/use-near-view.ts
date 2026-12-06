import { useEffect, useState } from "react";

/**
 * True from the time that the element is in its scroller's view or within
 * one view of it, and then for good: a heavy part mounts a little before the
 * reader comes to it, and stays. `scroller` is a selector for the ancestor
 * that scrolls. Give the first value as the element's `ref`.
 */
export function useNearView<Target extends Element>(scroller: string) {
  const [target, setTarget] = useState<Target | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!target || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: target.closest(scroller), rootMargin: "100% 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [target, near, scroller]);
  return [setTarget, near] as const;
}
