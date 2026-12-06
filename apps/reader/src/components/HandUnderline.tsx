import { cn } from "@/lib/utils";
import { createPen } from "@zsh-eng/text-highlighter/pen";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * Words underlined by the highlighter's pen, as a hand draws an underline
 * in a book (`@zsh-eng/text-highlighter/pen`, mark "underline"): a band at
 * the foot of the words, cut at a slant, a little longer or shorter than
 * them. It marks a page's one action. The same `seed` draws the same
 * stroke. The band is --highlighter-band, deeper under a pointer (App.css,
 * .hand-underline).
 */
export function HandUnderline({
  seed,
  className,
  children,
}: {
  seed: string;
  className?: string;
  children: ReactNode;
}) {
  const layerRef = useRef<HTMLSpanElement>(null);
  const wordsRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const words = wordsRef.current;
    if (!layer || !words) return;
    const pen = createPen(layer, {
      strokeClass: "hand-underline-stroke",
      inkClass: "hand-underline-ink",
    });
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      pen.draw(
        [
          {
            id: seed,
            colour: "var(--hand-underline)",
            rects: words.getClientRects(),
          },
        ],
        { nib: "chisel", mark: "underline", animate: false },
      );
    };
    // Words measured in a fallback font would leave the band short or long.
    if (document.fonts.status === "loaded") draw();
    else void document.fonts.ready.then(draw);
    const sizes = new ResizeObserver(draw);
    sizes.observe(words);
    return () => {
      cancelled = true;
      sizes.disconnect();
      pen.destroy();
    };
  }, [seed]);

  return (
    <span className={cn("hand-underline relative isolate", className)}>
      <span
        ref={layerRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
      />
      <span ref={wordsRef}>{children}</span>
    </span>
  );
}
