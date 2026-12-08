import { PenMark } from "@/components/PenMark";
import { createPen } from "@zsh-eng/text-highlighter/pen";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Tile } from "../bento";

/**
 * Elements, set large, over a stroke of the pen. The stroke is drawn a
 * quarter of its size and shown four times larger, so its waves and cut
 * ends are a broad marker's, not a book's.
 */
export function DrawnWord({ children }: { children: ReactNode }) {
  const wordRef = useRef<HTMLSpanElement>(null);
  const layerRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const word = wordRef.current;
    const layer = layerRef.current;
    if (!word || !layer) return;
    const pen = createPen(layer, {
      strokeClass: "text-pen-stroke reader-marker-stroke",
      inkClass: "text-pen-ink reader-marker-ink",
    });
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      const box = word.getBoundingClientRect();
      // The band lies under the lower half of the letters, as a marker
      // drawn along the line of a heading does.
      const rect = new DOMRect(
        box.left,
        box.top + box.height * 0.44,
        box.width,
        box.height * 0.43,
      );
      pen.draw(
        [{ id: "elements", colour: "var(--highlighter-band)", rects: [rect] }],
        {
          nib: "chisel",
          mark: "highlight",
          paper: getComputedStyle(word).getPropertyValue("--secondary").trim(),
          animate: false,
        },
      );
    };
    if (document.fonts.status === "loaded") draw();
    else void document.fonts.ready.then(draw);
    const sizes = new ResizeObserver(draw);
    sizes.observe(word);
    const themes = new MutationObserver(draw);
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      cancelled = true;
      sizes.disconnect();
      themes.disconnect();
      pen.destroy();
    };
  }, []);
  return (
    <span className="relative isolate inline-block">
      <span
        ref={layerRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 -z-10 size-1/4 origin-top-left scale-400"
      />
      {/* A block of its own, so the observer sees it change size. */}
      <span ref={wordRef} className="inline-block">
        {children}
      </span>
    </span>
  );
}

/** The head of the page: what it is, in the type and ink it shows. */
export function HeroTile() {
  return (
    <Tile
      place={[1, 8, 1, 3]}
      label="Elements"
      wide
      className="@container flex min-h-[300px] flex-col justify-between gap-6 px-6 pt-6 pb-6 md:px-8 md:pt-7 md:pb-[30px]"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-[9px]">
          <PenMark mark="icon" strokeWidth={6} className="w-[46px]" />
          <span className="font-serif text-[25px] leading-none tracking-[-0.01em]">
            Reader
          </span>
        </div>
        <p className="text-right text-[10.5px] leading-3.5 tracking-[0.14em] text-muted-foreground uppercase max-sm:hidden">
          The parts, on sample data
        </p>
      </div>
      <h1 className="px-1.5 pb-3.5 font-serif text-[clamp(84px,20.6cqw,228px)] leading-[0.86] font-normal tracking-[-0.035em]">
        <DrawnWord>Elements</DrawnWord>
      </h1>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <p className="max-w-[520px] text-[16px] leading-[1.45] text-muted-foreground">
          The book is printed. The reader marks it. What Reader provides is
          ruled; what a person marks is drawn by hand.
        </p>
        <PenMark
          mark="word"
          strokeWidth={3}
          className="w-[132px] shrink-0 self-end"
        />
      </div>
    </Tile>
  );
}
