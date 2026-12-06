import { useLayoutEffect, useRef, useState } from "react";

/**
 * The scale at which a part drawn at `width` × `height` CSS px fits its
 * box, at most `most`; a `height` of 0 fits the width alone. The box is
 * measured, and again when it changes size, so a phone or a sheet keeps
 * its own layout at any tile's size.
 */
export function useFitScale<T extends HTMLElement>(
  width: number,
  height: number,
  most = 1,
) {
  const ref = useRef<T>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const across = box.clientWidth / width;
      const down = height ? box.clientHeight / height : across;
      const fit = Math.min(most, across, down > 0 ? down : across);
      setScale(fit > 0 ? fit : 0);
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [width, height, most]);
  return [ref, scale] as const;
}
