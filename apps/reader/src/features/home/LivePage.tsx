import { FooterPageIndicator } from "@/features/reader/footer/FooterPageIndicator";
import { FooterScrubberCanvas } from "@/features/reader/footer/FooterScrubberCanvas";
import { MarkerStrokes } from "@/features/reader/marker/MarkerStrokes";
import type {
  AnnotationColor,
  HighlightColor,
} from "@/lib/highlight-constants";
import { preloadable, whenIdle } from "@/lib/prefetch";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import { createHighlightFromRange } from "@zsh-eng/text-highlighter";
import {
  Component,
  lazy,
  Suspense,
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

/** Where a passage's tools open: its top centre and its foot, as a book's
 * do. A passage chosen by touch has the system's menu over it. */
interface ToolsPlace {
  x: number;
  y: number;
  bottom: number;
  touch: boolean;
}

/** The tools for a selection to mark, or for a mark to change. */
export type Tools =
  | { kind: "selection"; start: number; end: number; place: ToolsPlace }
  | { kind: "mark"; id: string; place: ToolsPlace };

const placeOf = (rect: DOMRect, touch: boolean): ToolsPlace => ({
  x: rect.left + rect.width / 2,
  y: rect.top,
  bottom: rect.bottom,
  touch,
});

/** The whole words a selection in the passage covers, and where it is. */
function wordsOf(element: HTMLElement, touch: boolean) {
  const range = rangeInside(element, touch);
  if (!range) return null;
  const found = createHighlightFromRange(range, element, 0);
  if (!found) return null;
  const [start, end] = wholeWords(found.startOffset, found.endOffset);
  if (end <= start) return null;
  return { start, end, rect: range.getBoundingClientRect() };
}

/** The box round all of a mark's runs. */
function markBox(element: HTMLElement, id: string): DOMRect | null {
  const boxes = [
    ...element.querySelectorAll(`mark[data-highlight-id="${id}"]`),
  ].map((run) => run.getBoundingClientRect());
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

const inTools = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("[data-selection-tools]") !== null;

/** Focus in the tools, which are going, goes back to the mark that opened
 * them (if still present) or to the passage, so the next Tab starts there. */
function keepFocus(element: HTMLElement | null, markId?: string) {
  if (!inTools(document.activeElement)) return;
  const mark =
    markId && element
      ? element.querySelector<HTMLElement>(
          `mark[data-highlight-id="${markId}"][tabindex="0"]`,
        )
      : null;
  (mark ?? element)?.focus({ preventScroll: true });
}

/**
 * Marks made on the passage as in a book: select some words, then choose
 * an ink in the reader's own tools. A mark, clicked, tapped, or activated
 * with Enter or Space, opens the tools with its ink, to change it or, with
 * the same ink again, remove it. The selection is the browser's own. With a
 * mouse its tools open on a release that a press in the passage began, with
 * the keyboard when Shift, which moved the selection, is let go, and by
 * touch while the selection is there, so its handles can still move it.
 * The marks stay for this visit only.
 */
function useLiveMarks(passage: RefObject<HTMLElement | null>) {
  const [marks, setMarks] = useState<readonly LiveMark[]>(FIRST_MARKS);
  const [tools, setTools] = useState<Tools | null>(null);
  const [madeOne, setMadeOne] = useState(false);
  const count = useRef(0);
  // The last press was a finger's or a pen's: no mouse.
  const touched = useRef(false);
  // The tools on the screen, for the page's events to read.
  const shown = useRef<Tools | null>(null);
  useEffect(() => {
    shown.current = tools;
  }, [tools]);
  // The selection tools that made a mark. Until they go, they mark no more:
  // a second press as they go is not a second mark.
  const spent = useRef<Tools | null>(null);

  useEffect(() => {
    const element = passage.current;
    if (!element) return;
    // The press began in the passage: its release may open the tools.
    let pressedHere = false;
    let release: number | undefined;
    let shiftDown = false;
    // The selection changed while Shift was down.
    let shiftMoved = false;
    const open = (touch: boolean) => {
      const words = wordsOf(element, touch);
      if (words)
        setTools({
          kind: "selection",
          start: words.start,
          end: words.end,
          place: placeOf(words.rect, touch),
        });
      return words !== null;
    };
    const onMark = (target: EventTarget | null) =>
      target instanceof Element &&
      element.contains(target) &&
      target.closest("mark[data-highlight-id]") !== null;

    // A mouse press anywhere but the tools or a mark puts the tools away; a
    // new selection opens them again. A finger may be on its way to a
    // handle: its tools go with the selection, or at a tap elsewhere.
    const onPointerDown = (event: PointerEvent) => {
      window.clearTimeout(release);
      touched.current = event.pointerType !== "mouse";
      pressedHere =
        event.target instanceof Node && element.contains(event.target);
      if (touched.current || inTools(event.target) || onMark(event.target))
        return;
      setTools(null);
    };
    // The browser settles the selection after the release: a click inside a
    // selection collapses it only then.
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !pressedHere) return;
      release = window.setTimeout(() => open(false));
    };
    // A touch selection's tools show while it is there, as its handles
    // move it, and go when it does.
    const onSelectionChange = () => {
      if (shiftDown) shiftMoved = true;
      if (!touched.current || open(true)) return;
      setTools((current) => (current?.kind === "selection" ? null : current));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift" && !event.repeat) {
        shiftDown = true;
        shiftMoved = false;
      }
      if (event.key !== "Escape") return;
      const markId =
        shown.current?.kind === "mark" ? shown.current.id : undefined;
      keepFocus(element, markId);
      setTools(null);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== "Shift") return;
      shiftDown = false;
      if (!shiftMoved) return;
      touched.current = false;
      open(false);
    };
    // A mark clicked or tapped opens its tools. A click that ends a drag
    // over a mark is the selection's.
    const onClick = (event: MouseEvent) => {
      const run =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("mark[data-highlight-id]")
          : null;
      const id = run?.dataset.highlightId;
      if (!id || !document.getSelection()?.isCollapsed) return;
      const box = markBox(element, id);
      if (box)
        setTools({ kind: "mark", id, place: placeOf(box, touched.current) });
    };
    // A tap away from a mark's tools puts them away.
    const onTap = (event: MouseEvent) => {
      if (!touched.current || inTools(event.target) || onMark(event.target))
        return;
      setTools((current) => (current?.kind === "mark" ? null : current));
    };
    // The tools keep to their passage as the page scrolls.
    const onScroll = () => {
      const current = shown.current;
      if (!current) return;
      const box =
        current.kind === "mark"
          ? markBox(element, current.id)
          : (wordsOf(element, current.place.touch)?.rect ?? null);
      const next = box
        ? { ...current, place: placeOf(box, current.place.touch) }
        : null;
      setTools((latest) => (latest === current ? next : latest));
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    element.addEventListener("click", onClick);
    document.addEventListener("click", onTap);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(release);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      element.removeEventListener("click", onClick);
      document.removeEventListener("click", onTap);
      window.removeEventListener("scroll", onScroll);
    };
  }, [passage]);

  const choose = (ink: AnnotationColor) => {
    if (!tools || ink === "invisible") return;
    if (tools.kind === "mark") {
      setMarks((current) =>
        current.map((mark) =>
          mark.id === tools.id ? { ...mark, colour: ink } : mark,
        ),
      );
      return;
    }
    if (spent.current === tools) return;
    spent.current = tools;
    // The selection as it is now: a handle may have moved it since.
    const words =
      (passage.current && wordsOf(passage.current, tools.place.touch)) ?? tools;
    count.current += 1;
    const made: LiveMark = {
      id: `visit-${count.current}`,
      start: words.start,
      end: words.end,
      colour: ink,
    };
    setMarks((current) => [...current, made]);
    document.getSelection()?.removeAllRanges();
    keepFocus(passage.current);
    setTools(null);
    setMadeOne(true);
  };
  const remove = () => {
    if (tools?.kind !== "mark") return;
    setMarks((current) => current.filter((mark) => mark.id !== tools.id));
    keepFocus(passage.current);
    setTools(null);
  };
  const openMark = (id: string) => {
    const element = passage.current;
    if (!element) return;
    const box = markBox(element, id);
    if (box) setTools({ kind: "mark", id, place: placeOf(box, false) });
  };
  const close = () => {
    const markId = tools?.kind === "mark" ? tools.id : undefined;
    keepFocus(passage.current, markId);
    setTools(null);
  };
  const currentColor =
    tools?.kind === "mark"
      ? marks.find((mark) => mark.id === tools.id)?.colour
      : undefined;

  return {
    marks,
    tools,
    currentColor,
    madeOne,
    openMark,
    choose,
    remove,
    close,
  };
}

// The tools load apart from the home page: in the background once the page
// is idle, or at the first press or focus in the passage.
const loadLiveTools = preloadable(() => import("./LiveTools"));
const preloadLiveTools = () => {
  // A failed load is tried again when the tools are first wanted.
  loadLiveTools().catch(() => {});
};
const LiveTools = lazy(() =>
  loadLiveTools().then((module) => ({ default: module.LiveTools })),
);

/** Tools that cannot load leave the page as text, which still selects. */
class ToolsLoadBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * A page of a book as Reader sets it, live: Reader's highlighter marks it
 * (`MarkerStrokes`, the pen in `@zsh-eng/text-highlighter`), and the
 * visitor can mark it too, with the reader's own tools. Two marks are there
 * when it loads. After the first mark of the visit, the line under the page
 * is the way into Reader (`after`).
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
  const live = useLiveMarks(passageRef);
  // From the first tools on, they stay, so they can go as they came.
  const [toolsWanted, setToolsWanted] = useState(false);
  if (live.tools && !toolsWanted) setToolsWanted(true);
  useEffect(() => whenIdle(preloadLiveTools), []);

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
            // A press here focuses the page, so Tab goes on to its tools.
            tabIndex={-1}
            onPointerDown={preloadLiveTools}
            onFocus={preloadLiveTools}
            // A tap on a mark shows its tools, not the browser's grey box.
            className="text-[17.5px] leading-[28px] outline-none [-webkit-tap-highlight-color:transparent] md:text-[18.5px] md:leading-[30px]"
            style={{ fontFamily: getReadingFont("lora").stack }}
          >
            {(() => {
              const seen = new Set<string>();
              return runsOf(live.marks).map(({ start, end, mark }) => {
                if (!mark)
                  return (
                    <span key={`text:${start}`}>
                      {PASSAGE.slice(start, end)}
                    </span>
                  );
                const first = !seen.has(mark.id);
                seen.add(mark.id);
                const openHere =
                  live.tools?.kind === "mark" && live.tools.id === mark.id;
                // Keep marks out of Tab order while tools are open (except the
                // active mark) so Tab moves straight into the ink tools.
                const tabIndex = !first
                  ? undefined
                  : !live.tools || openHere
                    ? 0
                    : -1;
                return (
                  <mark
                    key={`${mark.id}:${start}`}
                    className="epub-highlight focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    data-color={mark.colour}
                    data-highlight-id={mark.id}
                    role={first ? "button" : undefined}
                    tabIndex={tabIndex}
                    aria-expanded={first ? openHere : undefined}
                    aria-haspopup={first ? "true" : undefined}
                    onKeyDown={
                      first
                        ? (event) => {
                            if (event.key !== "Enter" && event.key !== " ")
                              return;
                            event.preventDefault();
                            preloadLiveTools();
                            live.openMark(mark.id);
                          }
                        : undefined
                    }
                  >
                    {PASSAGE.slice(start, end)}
                  </mark>
                );
              });
            })()}
          </p>
          <MarkerStrokes nib="chisel" mark="highlight" content={live.marks} />
        </div>
        {/* Next in the page's order, so Tab from a selection reaches the
            inks. */}
        {toolsWanted && (
          <ToolsLoadBoundary>
            <Suspense fallback={null}>
              <LiveTools
                tools={live.tools}
                currentColor={live.currentColor}
                onChoose={live.choose}
                onRemove={live.remove}
                onClose={live.close}
              />
            </Suspense>
          </ToolsLoadBoundary>
        )}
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
        {live.madeOne ? (
          after
        ) : (
          <p>This page is live. Select some words to mark them.</p>
        )}
      </div>
    </>
  );
}
