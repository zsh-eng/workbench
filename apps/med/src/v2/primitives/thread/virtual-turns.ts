import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { useReadingPosition } from "./use-reading-position";
import { computeVirtualWindow, type ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import type { SessionTurn } from "@/v2/behaviors/stream-store";
import { useMeasureOnSwitch } from "@/v2/primitives/thread/use-thread-scroll";

const VIRTUALIZE_THRESHOLD = 24;
const ESTIMATED_TURN_HEIGHT = 110;

/**
 * The window of turns that the thread draws. Beyond `VIRTUALIZE_THRESHOLD`
 * turns it draws only the turns near the view, from measured ResizeObserver
 * heights and `computeVirtualWindow`; spacers stand in for the others.
 * `scrollRef` is the scroll box; `attachScroll` is its ref callback.
 */
export function useVirtualTurns(
  turns: readonly SessionTurn[],
  scrollRef: RefObject<HTMLDivElement | null>,
  thread: string,
  positions: ReadingPositions | undefined,
  loading: boolean,
  openFolds: Readonly<Record<string, boolean>>,
) {
  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // The measured height of each turn that was in the window.
  const [measuredHeights, setMeasuredHeights] = useState<Readonly<Record<string, number>>>({});
  const [viewportMetrics, setViewportMetrics] = useState({ scrollTop: 0, clientHeight: 560 });

  // The scroll box: its size is observed while it is mounted, for the virtual window.
  const attachScroll = useCallback(
    (el: HTMLDivElement) => {
      scrollRef.current = el;
      setViewportMetrics({ scrollTop: el.scrollTop, clientHeight: el.clientHeight || 560 });
      const observer =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              // A covered transcript still owns its last visible window.
              // Measuring display:none as zero would evict the focused link.
              if (!el.clientHeight) return;
              setViewportMetrics((prev) =>
                Math.abs(prev.clientHeight - el.clientHeight) > 1
                  ? { ...prev, clientHeight: el.clientHeight }
                  : prev,
              );
            });
      observer?.observe(el);
      return () => {
        observer?.disconnect();
        scrollRef.current = null;
      };
    },
    [scrollRef],
  );

  const shouldVirtualize = turns.length > VIRTUALIZE_THRESHOLD;

  // A turn's height is measured while it is in the window (a fold that opens
  // or closes is measured again); a turn that was never in it has the estimate.
  const turnHeights = useMemo(
    () => turns.map((turn) => measuredHeights[turn.id] ?? ESTIMATED_TURN_HEIGHT),
    [turns, measuredHeights],
  );

  const { target, destination, jumpToBottom, imageLoaded, stepMessage, clearStep, cursor } =
    useReadingPosition(
      scrollRef,
      turns,
      thread,
      positions,
      loading,
      openFolds,
      viewportMetrics,
      measuredHeights,
      (el) => {
        // Measure only the destination before dropping its estimated spacers.
        if (shouldVirtualize) {
          const measured: Record<string, number> = {};
          for (const row of el.querySelectorAll<HTMLElement>("[data-turn-measure-id]")) {
            measured[row.dataset.turnMeasureId!] = row.offsetHeight;
          }
          setMeasuredHeights((prev) => ({ ...prev, ...measured }));
        }
        setViewportMetrics({ scrollTop: el.scrollTop, clientHeight: el.clientHeight });
      },
    );

  const virtualWindow = useMemo(() => {
    if (!shouldVirtualize) {
      return {
        startIndex: 0,
        endIndex: turns.length - 1,
        topSpacer: 0,
        bottomSpacer: 0,
      };
    }
    let offset = viewportMetrics.scrollTop;
    if (target) {
      const end = destination < 0 ? turns.length : destination;
      offset = destination < 0 ? -viewportMetrics.clientHeight : 0;
      for (let i = 0; i < end; i++) offset += turnHeights[i]!;
    }
    return computeVirtualWindow(
      turnHeights,
      Math.max(0, offset),
      viewportMetrics.clientHeight,
      360,
    );
  }, [shouldVirtualize, turns.length, turnHeights, viewportMetrics, target, destination]);

  // Keep viewport metrics accurate before and after virtualization activates
  // so crossing VIRTUALIZE_THRESHOLD while scrolled down never renders a blank frame.
  useMeasureOnSwitch(shouldVirtualize, () => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportMetrics((prev) =>
      prev.scrollTop === el.scrollTop && prev.clientHeight === el.clientHeight
        ? prev
        : { scrollTop: el.scrollTop, clientHeight: el.clientHeight },
    );
  });

  // One ResizeObserver measures the turns in the window. It starts with the
  // first turn; when the last turn leaves it observes nothing, and goes.
  const turnObserver = useRef<ResizeObserver | null>(null);
  const registerTurn = useCallback((turnId: string, node: HTMLDivElement | null) => {
    const prev = turnRefs.current[turnId];
    if (prev === node) return;
    if (prev) turnObserver.current?.unobserve(prev);
    turnRefs.current[turnId] = node;
    if (!node || typeof ResizeObserver === "undefined") return;
    turnObserver.current ??= new ResizeObserver((entries) => {
      setMeasuredHeights((heights) => {
        let next: Record<string, number> | null = null;
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.turnMeasureId;
          if (!id) continue;
          const height = Math.round(
            entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height,
          );
          if (height > 0 && Math.abs(((next ?? heights)[id] ?? 0) - height) > 4) {
            next ??= { ...heights };
            next[id] = height;
          }
        }
        return next ?? heights;
      });
    });
    turnObserver.current.observe(node);
  }, []);

  // Scrolls a turn into view: its node when it is drawn, else its estimated offset.
  const scrollToTurn = (turnId: string) => {
    const node = turnRefs.current[turnId];
    if (node) {
      node.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (!shouldVirtualize || !scrollRef.current) return;
    const index = turns.findIndex((turn) => turn.id === turnId);
    if (index < 0) return;
    let offset = 0;
    for (let i = 0; i < index; i++) offset += turnHeights[i] ?? ESTIMATED_TURN_HEIGHT;
    scrollRef.current.scrollTo({ top: Math.max(0, offset - 80), behavior: "smooth" });
  };

  const renderedTurns =
    virtualWindow.endIndex >= virtualWindow.startIndex
      ? turns.slice(virtualWindow.startIndex, virtualWindow.endIndex + 1)
      : [];

  return {
    jumpToBottom,
    imageLoaded,
    attachScroll,
    viewportMetrics,
    setViewportMetrics,
    shouldVirtualize,
    virtualWindow,
    renderedTurns,
    registerTurn,
    scrollToTurn,
    stepMessage,
    clearStep,
    cursor,
  };
}
