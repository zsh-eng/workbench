import { FooterPageIndicator } from "@/features/reader/footer/FooterPageIndicator";
import { FooterScrubberCanvas } from "@/features/reader/footer/FooterScrubberCanvas";
import { MarkerStrokes } from "@/features/reader/marker/MarkerStrokes";
import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "@/lib/highlight-constants";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import { createHighlightFromRange } from "@zsh-eng/text-highlighter";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/** Walden, "Reading": the page the visitor reads and marks. */
const PASSAGE =
  "The symbol of an ancient man’s thought becomes a modern man’s speech. Two thousand summers have imparted to the monuments of Grecian literature, as to her marbles, only a maturer golden and autumnal tint, for they have carried their own serene and celestial atmosphere into all lands to protect them against the corrosion of time. Books are the treasured wealth of the world and the fit inheritance of generations and nations. Books, the oldest and the best, stand naturally and rightfully on the shelves of every cottage. They have no cause of their own to plead, but while they enlighten and sustain the reader his common sense will not refuse them.";

const PAGE = 74;
const PAGES = 268;

interface LiveMark {
  id: string;
  start: number;
  end: number;
  colour: HighlightColor;
}

function markOf(id: string, words: string): LiveMark {
  const start = PASSAGE.indexOf(words);
  return { id, start, end: start + words.length, colour: "yellow" };
}

/** The marks the page loads with, and after every reload. */
const FIRST_MARKS: readonly LiveMark[] = [
  markOf(
    "first",
    "The symbol of an ancient man’s thought becomes a modern man’s speech.",
  ),
  markOf(
    "second",
    "Books are the treasured wealth of the world and the fit inheritance of generations and nations.",
  ),
];

/** How long a touch selection stays still before it is marked. */
const TOUCH_SETTLE_MS = 800;

const isWordCharacter = (character: string | undefined) =>
  character !== undefined && /[\p{L}\p{N}’']/u.test(character);

/** A selection's offsets out to whole words, without the spaces at its ends. */
function wholeWords(start: number, end: number): [number, number] {
  while (start < end && /\s/.test(PASSAGE[start]!)) start++;
  while (end > start && /\s/.test(PASSAGE[end - 1]!)) end--;
  while (start > 0 && isWordCharacter(PASSAGE[start - 1])) start--;
  while (end < PASSAGE.length && isWordCharacter(PASSAGE[end])) end++;
  return [start, end];
}

/**
 * The selection's part inside `element`. A drag must start there: one that
 * starts elsewhere on the page is not the visitor's mark. A touch selection
 * has handles at both ends and no start, so it need only reach in.
 */
function rangeInside(element: HTMLElement, touch: boolean): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return null;
  const range = selection.getRangeAt(0).cloneRange();
  if (
    touch
      ? !range.intersectsNode(element)
      : !element.contains(selection.anchorNode)
  )
    return null;
  const bounds = document.createRange();
  bounds.selectNodeContents(element);
  if (range.compareBoundaryPoints(Range.START_TO_START, bounds) < 0)
    range.setStart(bounds.startContainer, bounds.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, bounds) > 0)
    range.setEnd(bounds.endContainer, bounds.endOffset);
  return range;
}

/**
 * The passage in runs, each held by the last mark made over it. The pen
 * joins a mark's runs on a line into one stroke, so where two marks cross,
 * the newer stroke lies over the older: ink over ink, as on paper.
 */
function runsOf(marks: readonly LiveMark[]) {
  const cuts = [
    ...new Set([0, PASSAGE.length, ...marks.flatMap((m) => [m.start, m.end])]),
  ].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((start, index) => {
    const end = cuts[index + 1]!;
    const over = marks.filter((m) => m.start <= start && m.end >= end);
    return { start, end, mark: over[over.length - 1] };
  });
}

/**
 * Marks made on the passage: a selection, when it is let go, becomes a mark
 * in the chosen ink. The selection is the browser's own. With a mouse or a
 * pen it is let go on release; a touch selection is marked once it has
 * stood still a moment, so its handles can still move; with the keyboard,
 * when Shift is let go. The marks stay for this visit only.
 */
function useLiveMarks(passage: RefObject<HTMLElement | null>) {
  const [marks, setMarks] = useState<readonly LiveMark[]>(FIRST_MARKS);
  const [ink, setInk] = useState<HighlightColor>("yellow");
  const [madeOne, setMadeOne] = useState(false);
  const inkRef = useRef(ink);
  inkRef.current = ink;

  useEffect(() => {
    const element = passage.current;
    if (!element) return;
    let count = 0;
    // The last selection came from a finger.
    let viaTouch = false;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const take = () => {
      clearTimeout(settle);
      settle = undefined;
      const range = rangeInside(element, viaTouch);
      if (!range) return;
      const found = createHighlightFromRange(range, element, 0);
      if (!found) return;
      const [start, end] = wholeWords(found.startOffset, found.endOffset);
      if (end <= start) return;
      document.getSelection()?.removeAllRanges();
      count += 1;
      const colour = inkRef.current;
      setMarks((current) => [
        ...current,
        { id: `visit-${count}`, start, end, colour },
      ]);
      setMadeOne(true);
    };
    // A touch selection is marked once it, and the finger, have stood
    // still a moment: until then a handle can move it. No touch's end is
    // waited for: iOS takes a handle's drag over and sends no end for it.
    const waitForTouch = () => {
      clearTimeout(settle);
      settle = undefined;
      if (viaTouch && rangeInside(element, true))
        settle = setTimeout(take, TOUCH_SETTLE_MS);
    };

    const onPointerDown = (event: PointerEvent) => {
      viaTouch = event.pointerType === "touch";
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== "touch") take();
    };
    const onTouch = () => {
      viaTouch = true;
      waitForTouch();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") take();
    };
    const touch = ["touchstart", "touchmove", "touchend", "touchcancel"];
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    for (const type of touch)
      document.addEventListener(type, onTouch, { passive: true });
    document.addEventListener("selectionchange", waitForTouch);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      clearTimeout(settle);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      for (const type of touch) document.removeEventListener(type, onTouch);
      document.removeEventListener("selectionchange", waitForTouch);
      document.removeEventListener("keyup", onKeyUp);
    };
  }, [passage]);

  return { marks, ink, setInk, madeOne };
}

const INK_LABELS: Record<HighlightColor, string> = {
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  magenta: "Magenta",
};

/** The four inks as short strokes; the chosen one has a tick of ink under it. */
function InkChoices({
  ink,
  onChange,
}: {
  ink: HighlightColor;
  onChange: (ink: HighlightColor) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Ink for the next mark"
      className="flex shrink-0 items-center gap-2"
    >
      {HIGHLIGHT_COLORS.map(({ name }) => {
        const chosen = name === ink;
        return (
          <button
            key={name}
            type="button"
            aria-label={INK_LABELS[name]}
            aria-pressed={chosen}
            onClick={() => onChange(name)}
            className={cn(
              "highlighter-stroke relative h-3 w-7 shrink-0 outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
              // A target 36 px high.
              "before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']",
              "after:absolute after:inset-x-[3px] after:-bottom-[5px] after:h-[1.5px] after:rounded-full after:bg-foreground after:opacity-0 after:content-['']",
              chosen && "after:opacity-100",
            )}
            style={{ backgroundColor: `var(--${name}-secondary)` }}
          />
        );
      })}
    </div>
  );
}

/**
 * A page of a book as Reader sets it, live: Reader's highlighter marks it
 * (`MarkerStrokes`, the pen in `@zsh-eng/text-highlighter`), and the
 * visitor can mark it too. Two marks are there when it loads. After the
 * first mark of the visit, the line under the page offers the four inks
 * and the way into Reader (`after`).
 */
export function LivePage({
  className,
  captionClassName,
  after,
}: {
  className?: string;
  captionClassName?: string;
  after: ReactNode;
}) {
  const passageRef = useRef<HTMLParagraphElement>(null);
  const { marks, ink, setInk, madeOne } = useLiveMarks(passageRef);

  return (
    <>
      <section
        aria-label="A page of Walden, which you can mark"
        className={cn("relative flex flex-col gap-[22px]", className)}
      >
        <p className="text-center text-[10.5px] tracking-[0.16em] text-muted-foreground uppercase">
          Walden
        </p>
        <div className="relative">
          <p
            ref={passageRef}
            data-live-passage=""
            className="text-[17.5px] leading-[28px] md:text-[18.5px] md:leading-[30px]"
            style={{ fontFamily: getReadingFont("lora").stack }}
          >
            {runsOf(marks).map(({ start, end, mark }) =>
              mark ? (
                <mark
                  key={`${mark.id}:${start}`}
                  className="epub-highlight"
                  data-color={mark.colour}
                  data-highlight-id={mark.id}
                >
                  {PASSAGE.slice(start, end)}
                </mark>
              ) : (
                <span key={`text:${start}`}>{PASSAGE.slice(start, end)}</span>
              ),
            )}
          </p>
          <MarkerStrokes nib="chisel" mark="highlight" content={marks} />
        </div>
        <div className="pt-1">
          <FooterScrubberCanvas
            currentPage={PAGE}
            totalPages={PAGES}
            chapterStartPages={[]}
            onScrubCommit={() => {}}
            readOnly
          />
          <FooterPageIndicator
            currentPage={PAGE}
            totalPages={PAGES}
            testId="home-page-indicator"
          />
        </div>
      </section>
      <div
        className={cn(
          "text-[13px] leading-5 text-muted-foreground md:text-[13.5px]",
          captionClassName,
        )}
      >
        {madeOne ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <InkChoices ink={ink} onChange={setInk} />
            {after}
          </div>
        ) : (
          <p>
            This page is live.{" "}
            <span className="pointer-coarse:hidden">
              Drag across a line to mark it.
            </span>
            <span className="hidden pointer-coarse:inline">
              Press and hold a line to mark it.
            </span>
          </p>
        )}
      </div>
    </>
  );
}
