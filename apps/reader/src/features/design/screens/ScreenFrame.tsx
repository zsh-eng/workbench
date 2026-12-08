import { cn } from "@/lib/utils";
import type { ReaderTheme } from "@/types/reader.types";
import { isFrameReady, type FrameMessage } from "@workbench/elements/frames";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  DEVICES,
  frameSrc,
  type DeviceId,
  type FrameStage,
  type FrameStageMessage,
  type ScreenId,
  type SpecimenId,
} from "./frames";
import { useStage } from "./stage";

/** A tile's choice of state. A new nonce replays the same state. */
export interface FrameState {
  id: string;
  nonce: number;
}

/** A tile's state, which a choice of the current one replays. */
export function useFrameState(initial: string) {
  const [state, setState] = useState<FrameState>({ id: initial, nonce: 0 });
  const choose = (id: string) =>
    setState((previous) => ({ id, nonce: previous.nonce + 1 }));
  return [state, choose] as const;
}

/**
 * Each frame runs the whole app, and starting one makes its sample books.
 * A few start at once, in turn, so the first in view are first in.
 */
const STARTING_AT_ONCE = 3;
/** A frame loads when it comes this close to the view. */
const LOAD_MARGIN = "900px";
/** A loaded frame unloads once it moves this far past the view. */
const UNLOAD_MARGIN = "1800px";
/** A frame that never says it is ready gives up its turn after this. */
const TURN_MS = 10_000;
let starting = 0;
const queue: (() => void)[] = [];

/** Waits for a turn to start a frame; call the result once it has started. */
function takeTurn(): Promise<() => void> {
  return new Promise((resolve) => {
    const begin = () => {
      starting += 1;
      let done = false;
      const release = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        starting -= 1;
        queue.shift()?.();
      };
      const timer = setTimeout(release, TURN_MS);
      resolve(release);
    };
    if (starting < STARTING_AT_ONCE) begin();
    else queue.push(begin);
  });
}

/**
 * Each device's body, in its own px: a phone's and a tablet's corners, and
 * a desktop's window, whose bar is drawn above the screen.
 */
const BODIES: Record<DeviceId, { radius: number; bar: number }> = {
  phone: { radius: 54, bar: 0 },
  tablet: { radius: 36, bar: 0 },
  desktop: { radius: 20, bar: 46 },
};

/** The height of a window's bar, in the device's own px. */
export const WINDOW_BAR = BODIES.desktop.bar;

/** A part of the drawn device, in its own px from its top left. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Edge = "left" | "right" | "top" | "bottom";

/**
 * One of the app's screens, running in a frame on its own sample data
 * (frame/boot.tsx), drawn as a phone, a tablet or a window at a scale.
 *
 * - It loads when it comes near the view, at the address of its first
 *   state and stage; after that the page tells it each change, so a
 *   change does not reload it.
 * - `fit="width"` scales it to its box's width and gives the box the
 *   device's proportions; `fit="contain"` fits it inside the box the
 *   class gives, at the top.
 * - `crop` shows a part of the device; `fade` softens the edges the crop
 *   cuts through the device.
 * - Its paper, size and data are the stage's; `paper` sets its own paper.
 */
export function ScreenFrame({
  frame,
  state,
  device,
  size,
  paper,
  title,
  fit = "width",
  crop,
  fade = [],
  fadeLength = 56,
  most = 1,
  className,
  style,
}: {
  frame: ScreenId | SpecimenId;
  state: FrameState;
  device: DeviceId;
  /** The device's size, if not its own: a phone made short for a strip. */
  size?: { width: number; height: number };
  paper?: ReaderTheme;
  /** What the frame shows, for assistive technology. */
  title: string;
  fit?: "width" | "contain";
  crop?: Crop;
  fade?: readonly Edge[];
  /** How far a fade reaches in, in CSS px. */
  fadeLength?: number;
  /** The largest scale. */
  most?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const stage = useStage();
  const frameStage: FrameStage = paper
    ? { ...stage.frame, paper }
    : stage.frame;
  const screen = size ?? DEVICES[device];
  const shape = BODIES[device];
  const drawn = { width: screen.width, height: screen.height + shape.bar };
  const view = crop ?? { x: 0, y: 0, ...drawn };

  // The box is measured, and its scale follows it.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const nearRef = useRef(false);
  const [near, setNear] = useState(false);
  const [{ scale, across }, setFit] = useState({ scale: 0, across: 0 });
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => {
      const wide = box.clientWidth / view.width;
      const tall = box.clientHeight / view.height;
      const next = fit === "contain" ? Math.min(wide, tall) : wide;
      setFit({
        scale: Math.max(0, Math.min(most, next)),
        across: box.clientWidth,
      });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [fit, most, view.height, view.width]);

  // The frame's address is its first state and stage; then messages.
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const first = useRef<{ state: FrameState; stage: string } | null>(null);
  const sent = useRef<{ state: FrameState; stage: string } | null>(null);
  const [ready, setReady] = useState(false);
  const stageKey = JSON.stringify(frameStage);
  const latest = useRef({ state, stage: frameStage, stageKey });
  useEffect(() => {
    latest.current = { state, stage: frameStage, stageKey };
  });
  // Its turn to start: a few frames start at once, in the page's order.
  const turn = useRef<(() => void) | null>(null);
  // Load near the view; unload once far past it so memory and databases
  // stay bounded on long pages without thrashing around the edge.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const loadObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry?.isIntersecting) return;
        nearRef.current = true;
        setNear(true);
      },
      { rootMargin: `${LOAD_MARGIN} 0px` },
    );
    const unloadObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry || entry.isIntersecting) return;
        nearRef.current = false;
        setNear(false);
        setSrc(null);
        setReady(false);
        first.current = null;
        sent.current = null;
        turn.current?.();
        turn.current = null;
      },
      { rootMargin: `${UNLOAD_MARGIN} 0px` },
    );
    loadObserver.observe(box);
    unloadObserver.observe(box);
    return () => {
      loadObserver.disconnect();
      unloadObserver.disconnect();
    };
  }, []);
  useEffect(() => {
    if (!near || src) return;
    let gone = false;
    void takeTurn().then((release) => {
      if (gone || !nearRef.current) return release();
      turn.current = release;
      const { state: now, stage: stageNow, stageKey: key } = latest.current;
      first.current = { state: now, stage: key };
      setSrc(frameSrc(frame, now.id, stageNow));
    });
    return () => {
      gone = true;
    };
  }, [frame, near, src]);
  useEffect(() => () => turn.current?.(), []);

  /** Tells the frame what changed since it last heard. */
  const tell = () => {
    const target = iframeRef.current?.contentWindow;
    const last = sent.current;
    if (!target || !last) return;
    const { state: now, stage: stageNow, stageKey: key } = latest.current;
    if (key !== last.stage) {
      const message: FrameStageMessage = {
        type: "design:stage",
        stage: stageNow,
      };
      target.postMessage(message, location.origin);
    }
    if (now.id !== last.state.id || now.nonce !== last.state.nonce) {
      const message: FrameMessage = {
        type: "elements:state",
        state: now.id,
        nonce: now.nonce,
      };
      target.postMessage(message, location.origin);
    }
    sent.current = { state: now, stage: key };
  };

  // A frame says when it is ready; it then has its first state and stage.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!isFrameReady(event, iframeRef.current)) return;
      sent.current = first.current;
      turn.current?.();
      setReady(true);
      tell();
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  });
  useEffect(() => {
    if (ready) tell();
  });

  const width = drawn.width * scale;
  const height = drawn.height * scale;
  const radius = shape.radius * scale;
  const bar = shape.bar * scale;
  const fadeMask = fade.length
    ? fade
        .map(
          (edge) =>
            `linear-gradient(to ${OPPOSITE[edge]}, transparent, black ${fadeLength}px)`,
        )
        .join(", ")
    : undefined;

  return (
    <div
      ref={boxRef}
      className={cn("relative min-w-0", crop && "overflow-hidden", className)}
      style={{
        ...(fit === "width"
          ? { aspectRatio: `${view.width} / ${view.height}` }
          : {}),
        ...(fadeMask
          ? {
              maskImage: fadeMask,
              maskComposite: "intersect",
              WebkitMaskComposite: "source-in",
            }
          : {}),
        ...style,
      }}
    >
      {scale > 0 && (
        <div
          className={cn(
            frameStage.paper,
            "absolute bg-background text-foreground ring-1 ring-foreground/10 shadow-[0_30px_60px_-30px_rgb(0_0_0/0.32)]",
          )}
          style={{
            width,
            height,
            borderRadius: radius,
            left:
              -view.x * scale + (crop ? 0 : Math.max(0, (across - width) / 2)),
            top: -view.y * scale,
          }}
        >
          {/* A mask keeps the frame inside its rounded corners. A rounded
              overflow alone lets the app's blurred bars show past them. */}
          <div
            className="absolute inset-0"
            style={{
              borderRadius: radius,
              overflow: "hidden",
              maskImage: "linear-gradient(black, black)",
            }}
          >
            {bar > 0 && (
              <div
                aria-hidden="true"
                className="flex items-center border-b border-foreground/[0.06]"
                style={{
                  height: bar,
                  gap: 9 * scale,
                  paddingInline: 19 * scale,
                }}
              >
                {[0, 1, 2].map((dot) => (
                  <span
                    key={dot}
                    className="block rounded-full bg-foreground/15"
                    style={{ width: 13 * scale, height: 13 * scale }}
                  />
                ))}
              </div>
            )}
            {src && (
              <iframe
                ref={iframeRef}
                src={src}
                title={title}
                tabIndex={-1}
                className={cn(
                  "absolute left-0 origin-top-left border-0 bg-transparent transition-opacity duration-300 motion-reduce:transition-none pointer-coarse:pointer-events-none",
                  ready ? "opacity-100" : "opacity-0",
                )}
                style={{
                  top: bar,
                  width: screen.width,
                  height: screen.height,
                  transform: `scale(${scale})`,
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const OPPOSITE: Record<Edge, string> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};
