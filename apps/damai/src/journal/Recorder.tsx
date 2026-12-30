import {
  useState,
  useEffect,
  useRef,
  useImperativeHandle,
  type Ref,
  type PointerEvent,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { Mic, Square, Trash2, Lock } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { haptic } from "../design/haptics";
import { elapsed, describe } from "./stream";
import { Recording, type ClipData } from "./audio";
import { Icon } from "./controls";
import { Wave } from "./Media";
const s = stylex.create({
  root: { display: "flex", alignItems: "center", minWidth: 0, flexShrink: 0 },
  live: { flex: 1 },
  button: {
    display: "grid",
    placeItems: "center",
    backgroundColor: { default: "transparent", ":hover": t.hover },
    color: t.muted,
    borderRadius: 99,
    width: 38,
    height: 38,
    flexShrink: 0,
    touchAction: "none",
    WebkitTouchCallout: "none",
    "@media (pointer:coarse)": { height: 44, width: 44 },
  },
  stop: { backgroundColor: t.danger, color: t.canvas, ":hover": { backgroundColor: t.danger } },
  status: {
    display: "flex",
    flex: 1,
    gap: 8,
    alignItems: "center",
    minWidth: 0,
    paddingRight: 14,
    fontVariantNumeric: "tabular-nums",
    fontSize: 14,
    color: t.danger,
  },
  caption: { fontSize: d.small, whiteSpace: "nowrap" },
});
export type RecorderControls = {
  start(): void;
  flush(): Promise<void> | undefined;
};
type Props = {
  enabled: boolean;
  done: (value: ClipData) => void;
  fail: (msg: string) => void;
  trigger: Ref<RecorderControls>;
  recording: (active: boolean) => void;
};
export function Recorder({ done, fail, trigger, recording, enabled }: Props) {
  const ref = useRef<Recording | null>(null);
  const finishing = useRef<Promise<void> | undefined>(undefined);
  const hold = useRef<{
    pointer: number;
    time: number;
    x: number;
    y: number;
    lock?: boolean;
    cancel?: boolean;
  } | null>(null);
  const [mode, set] = useState<"idle" | "asking" | "active" | "saving">("idle");
  const [drag, gesture] = useState<"cancel" | "lock" | "free">("free");
  const [ms, display] = useState(0),
    [levels, setLevels] = useState<number[]>([]);
  const began = useRef(0);
  const reset = () => {
    hold.current = null;
    ref.current = null;
    finishing.current = undefined;
    set("idle");
    recording(false);
    gesture("free");
  };
  const abort = () => {
    ref.current?.cancel();
    reset();
  };
  const error = (err: unknown) => {
    reset();
    if (!(err instanceof DOMException && err.name === "AbortError")) fail(describe(err));
  };
  const finish = () => {
    const r = ref.current;
    if (!r || finishing.current) return;
    set("saving");
    finishing.current = r.stop().then((value) => {
      if (ref.current === r) {
        reset();
        done(value);
      }
    });
    void finishing.current.catch((e) => {
      if (ref.current === r) error(e);
    });
  };
  const start = () => {
    if (!enabled || ref.current) return;
    window.dispatchEvent(new Event("damai:journal-stop"));
    recording(true);
    set("asking");
    display(0);
    gesture("free");
    setLevels([]);
    const r = new Recording(
      (l) => {
        if (ref.current === r) setLevels((a) => [...a.slice(-29), Math.round(l * 255)]);
      },
      () => {
        if (ref.current === r) finish();
      },
    );
    ref.current = r;
    void r.ready().then(
      () => {
        if (ref.current !== r) return;
        began.current = performance.now();
        set("active");
      },
      (e) => {
        if (ref.current === r) error(e);
      },
    );
  };
  useEffect(() => {
    if (mode !== "active") return;
    const tick = window.setInterval(() => display(performance.now() - began.current), 200);
    return () => clearInterval(tick);
  }, [mode]);
  useEffect(() => {
    return () => {
      ref.current?.cancel();
      ref.current = null;
    };
  }, []);
  // A menu and the microphone both start the recorder from the original
  // activation event. Keep the trigger mounted throughout a drag.
  const stop = () => {
    if (mode === "asking") abort();
    else finish();
  };
  useImperativeHandle(trigger, () => ({
    start,
    flush() {
      stop();
      return finishing.current;
    },
  }));
  useEffect(() => {
    window.addEventListener("damai:journal-stop", stop);
    return () => window.removeEventListener("damai:journal-stop", stop);
  });
  const press = (e: PointerEvent<HTMLButtonElement>) => {
    if (mode !== "idle" || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    hold.current = { pointer: e.pointerId, time: performance.now(), x: e.clientX, y: e.clientY };
    if (navigator.userActivation?.isActive !== false) start();
  };
  const move = (e: PointerEvent) => {
    const p = hold.current;
    if (!p || p.pointer !== e.pointerId || p.lock || !ref.current) return;
    p.cancel = p.x - e.clientX > 78;
    if (!p.cancel && p.y - e.clientY > 65) {
      p.lock = true;
      haptic("tick");
    }
    gesture(p.cancel ? "cancel" : p.lock ? "lock" : "free");
  };
  const release = (e: PointerEvent) => {
    const p = hold.current;
    if (!p || p.pointer !== e.pointerId) return;
    hold.current = null;
    if (p.cancel) abort();
    else if (performance.now() - p.time >= 360 && !p.lock) {
      // On a first touch activation may only arrive at pointerup.
      // Never convert a completed long press into a new tap.
      tap.current = true;
      if (mode === "active") finish();
      else if (mode === "asking") abort();
    }
  };
  const live = mode !== "idle";
  const tap = useRef(false);
  return (
    <div {...stylex.props(s.root, live && s.live)}>
      {live && (
        <div {...stylex.props(s.status)}>
          <Icon glyph={Trash2} label="Discard recording" onClick={abort} />
          <span>{elapsed(ms)}</span>
          <Wave levels={levels.length ? levels : [0]} fraction={1} />
          {mode === "asking" ? (
            <span {...stylex.props(s.caption)}>Microphone…</span>
          ) : drag === "cancel" ? (
            <span {...stylex.props(s.caption)}>Release to discard</span>
          ) : drag === "lock" ? (
            <Lock size={15} />
          ) : null}
        </div>
      )}
      <button
        type="button"
        {...stylex.props(s.button, live && s.stop)}
        aria-label={live ? "Stop recording" : "Record voice message"}
        title={live ? "Stop recording" : "Record voice message"}
        disabled={!enabled || mode === "saving"}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          tap.current = mode === "idle" && navigator.userActivation?.isActive !== false;
          press(e);
        }}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={(e) => {
          if (hold.current?.pointer === e.pointerId && !hold.current.lock) abort();
        }}
        onClick={(e) => {
          if (e.detail !== 0 && tap.current) {
            tap.current = false;
            return;
          }
          if (!live) start();
          else if (mode === "active") finish();
          else if (mode === "asking") abort();
        }}
      >
        {live ? <Square size={15} fill="currentColor" /> : <Mic size={20} strokeWidth={1.8} />}
      </button>
    </div>
  );
}
