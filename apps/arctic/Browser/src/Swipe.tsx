import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Archive, Bookmark, Check, ListMinus, ListPlus } from "lucide-react";
import "./swipe.css";

type Drag = {
  id: number;
  x: number;
  y: number;
  origin: number;
  limit: number;
  lastX: number;
  lastTime: number;
  speed: number;
  locked: boolean;
};
const reveal = 80;

// Horizontal intent belongs to the row. Scrolling, pinch zoom, and the
// browser's edge gestures stay with the browser.
type SwipeProps = {
  id?: string;
  children: ReactNode;
  queued: boolean;
  bookmark?: boolean;
  onQueue: () => void;
  // In Up next, either direction removes the row from the queue only.
  onArchive?: () => Promise<unknown>;
};
export function SwipeRow({
  disabled,
  ...props
}: SwipeProps & { disabled?: boolean }) {
  return disabled ? props.children : <InteractiveRow {...props} />;
}
function InteractiveRow({
  id,
  children,
  queued,
  bookmark,
  onQueue,
  onArchive,
}: SwipeProps) {
  const node = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppress = useRef(false);
  const [active, setActive] = useState(false);
  const [open, setOpen] = useState(0);
  function paint(x: number, armed = false) {
    const el = node.current!;
    const side = x > 0 ? "queue" : "archive";
    if (x && el.dataset.side !== side) el.dataset.side = side;
    el.style.setProperty("--travel", x + "px");
    el.toggleAttribute("data-armed", armed);
  }
  function settle(side = 0) {
    drag.current = null;
    if (!node.current || node.current.hasAttribute("data-archiving")) return;
    node.current.removeAttribute("data-drag");
    if (!side && matchMedia("(prefers-reduced-motion: reduce)").matches)
      setActive(false);
    paint(side * reveal);
    setOpen(side);
  }
  function commit(side: number) {
    const el = node.current;
    if (!el || el.hasAttribute("data-archiving")) return;
    if (side > 0 || !onArchive) {
      settle();
      onQueue();
      return;
    }
    // Hold the release position for the outgoing snapshot. Snapping back
    // here would retract Archive before the list has closed the gap.
    el.setAttribute("data-archiving", "");
    void onArchive().finally(() => {
      if (!el.isConnected) return;
      // The write failed or the current filter still includes the article.
      el.removeAttribute("data-archiving");
      settle();
    });
  }
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!node.current?.contains(e.target as Node)) settle();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") settle();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasAttribute("data-archiving")) return;
    if (!e.isPrimary) {
      settle();
      return;
    }
    suppress.current = false;
    if (
      e.pointerType === "mouse" ||
      e.clientX < 20 ||
      e.clientX > innerWidth - 20 ||
      (e.target as Element).closest(
        "button:not(.shelf-link,.issue-title),input,[draggable=true]",
      )
    )
      return;
    const width = e.currentTarget.clientWidth;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      origin: open * reveal,
      limit: Math.max(108, Math.min(184, width * 0.43)),
      lastX: e.clientX,
      lastTime: e.timeStamp,
      speed: 0,
      locked: false,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // After a long press, dragging chooses a menu item. Never commit
    // a swipe with the same finger when it lifts.
    if (!d.locked && document.querySelector("[data-lift-menu]")) return settle();
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    if (!d.locked) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dx) < 1.35 * Math.abs(dy)) {
        settle();
        return;
      }
      d.locked = true;
      setActive(true);
      suppress.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.setAttribute("data-drag", "");
    }
    const x = d.origin + dx;
    const over = Math.max(0, Math.abs(x) - d.limit);
    // The pocket firms up once the check appears. A reversal disarms it.
    paint(x - Math.sign(x) * over * 0.68, Math.abs(x) >= d.limit);
    d.speed = (e.clientX - d.lastX) / Math.max(1, e.timeStamp - d.lastTime);
    d.lastX = e.clientX;
    d.lastTime = e.timeStamp;
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.locked) return;
    const x = d.origin + e.clientX - d.x;
    if (Math.abs(x) >= d.limit) {
      commit(Math.sign(x));
      return;
    }
    const speed = e.timeStamp - d.lastTime < 70 ? d.speed : 0;
    const projected =
      Math.abs(x) + Math.sign(x) * Math.max(-1, Math.min(1, speed)) * 24;
    settle(projected >= reveal * 0.48 ? Math.sign(x) : 0);
  }
  function cancel(e: PointerEvent) {
    if (drag.current?.id === e.pointerId) settle();
  }

  const Queue = bookmark ? Bookmark : queued ? ListMinus : ListPlus;
  return (
    <div
      className="swipe-track"
      data-id={id}
      ref={node}
      data-open={open || undefined}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onLostPointerCapture={(e) => {
        if (e.target === e.currentTarget) cancel(e);
      }}
      onPointerCancel={cancel}
      onClickCapture={(e) => {
        if (
          e.detail &&
          (suppress.current ||
            (open && !(e.target as Element).closest(".swipe-action")))
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (!suppress.current) settle();
          suppress.current = false;
        }
      }}
    >
      {active &&
        ([1, -1] as const).map((side) => {
          const Icon = side === 1 || !onArchive ? Queue : Archive;
          return (
            <button
              key={side}
              type="button"
              className={"swipe-action " + (side === 1 ? "queue" : "archive")}
              inert={open !== side}
              onClick={() => commit(side)}
            >
              <span>
                <i>
                  <Icon size={20} />
                  <Check size={20} />
                </i>
                {side === 1 || !onArchive
                  ? bookmark
                    ? "Save"
                    : queued
                      ? "Remove"
                      : "Queue"
                  : "Archive"}
              </span>
            </button>
          );
        })}
      <div
        className="swipe-face"
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && !open && !drag.current)
            setActive(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}
