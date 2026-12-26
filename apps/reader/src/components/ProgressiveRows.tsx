import { startTransition, useEffect, useState, type ReactElement } from "react";

/**
 * Paint a screenful first, then append the remaining rows in interruptible
 * batches. Keep the same elements mounted for native scrolling, keyboard
 * navigation and find. Explicit jumps need their destination on the first frame.
 */
export function ProgressiveRows({
  children,
  initial,
  batch,
  immediate = false,
}: {
  children: ReactElement[];
  initial: number;
  batch: number;
  immediate?: boolean;
}) {
  const [limit, setLimit] = useState(immediate ? Infinity : initial);
  const total = children.length;
  // Once a jump reveals the full list, closing the calendar must not
  // collapse it again and clamp the restored scroll position.
  if (immediate && limit !== Infinity) setLimit(Infinity);
  useEffect(() => {
    if (limit >= total) return;
    const append = () => startTransition(() => setLimit(limit + batch));
    let frame = requestAnimationFrame(() => {
      // Leave an uninterrupted paint for the incoming screen.
      if (limit === initial) frame = requestAnimationFrame(append);
      else append();
    });
    return () => cancelAnimationFrame(frame);
  }, [initial, limit, total, batch]);
  return immediate || limit >= total ? children : children.slice(0, limit);
}
