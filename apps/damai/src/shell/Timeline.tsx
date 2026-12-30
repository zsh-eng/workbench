import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { haptic } from "../design/haptics";
import { Icon, ui } from "../design/ui";
import { DesktopTimeline } from "./DesktopTimeline";
import { historyPreview } from "../editor/historyPreview";
import { openHistory, type HistorySession, type HistoryRow } from "../vault/history";
import { displayName } from "../vault/records";
import type { Controller } from "./controller";
import { labels, seek, waveform } from "./revisions";

const small = "@media (max-height: 520px)";
const s = stylex.create({
  frame: {
    display: "flex",
    flexDirection: "column",
    backgroundColor: t.canvas,
    color: t.ink,
    width: "min(780px,calc(100vw - 28px))",
    height: "min(854px,calc(var(--screen,100dvh) - 78px))",
  },
  handset: { width: "100%", height: "100%" },
  head: {
    display: "grid",
    gridTemplateColumns: "44px minmax(0,1fr) 44px",
    alignItems: "center",
    marginInline: 12,
    paddingTop: 6,
    paddingBottom: 4,
    minHeight: 52,
  },
  title: {
    fontWeight: 570,
    letterSpacing: "-.021em",
    fontSize: d.ui,
    textAlign: "center",
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    gridColumn: 2,
  },
  phoneTitle: { fontSize: "15px" },
  button: {
    width: 44,
    height: 44,
    color: t.ink,
    position: "relative",
    borderRadius: "50%",
    "@media (pointer:coarse)": { width: 44, height: 44, borderRadius: "50%" },
    transitionProperty: "transform,background-color",
    transitionDuration: d.instant,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    opacity: { default: 1, ":disabled": 0.26 },
    transform: { default: "none", ":active": "scale(.93)" },
  },
  close: {
    justifySelf: "end",
    width: 34,
    height: 34,
    "@media (pointer:coarse)": { width: 34, height: 34, borderRadius: "50%" },
    boxShadow: t.miniShadow,
    backgroundColor: { default: t.pop, ":hover": t.well, ":active": t.chosen },
    "::after": { content: '""', position: "absolute", inset: -5 },
  },
  stage: {
    flex: 1,
    minHeight: 0,
    containerType: "inline-size",
    position: "relative",
    "--editor-top": "8px",
    "--editor-end": "26px",
  },
  shade: { position: "absolute", height: 18, left: 0, right: 0, pointerEvents: "none", zIndex: 2 },
  top: { top: 0, backgroundImage: "linear-gradient(var(--canvas),transparent)" },
  bottom: { bottom: 0, backgroundImage: "linear-gradient(transparent,var(--canvas))" },
  controls: {
    minHeight: {
      default: "calc(162px + max(18px,env(safe-area-inset-bottom)))",
      [small]: "calc(108px + max(6px,env(safe-area-inset-bottom)))",
    },
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: t.border,
    backgroundColor: t.pop,
    paddingInline: "clamp(20px,4vw,40px)",
    paddingTop: { default: 16, [small]: 4 },
    paddingBottom: {
      default: "max(18px,env(safe-area-inset-bottom))",
      [small]: "max(6px,env(safe-area-inset-bottom))",
    },
    userSelect: "none",
  },
  dateRow: {
    display: "grid",
    alignItems: "center",
    gridTemplateColumns: "44px minmax(0,1fr) 44px",
    width: "100%",
    maxWidth: 400,
    marginInline: "auto",
  },
  stamp: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "column",
    gap: 3,
    overflow: "hidden",
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  },
  clock: {
    fontSize: { default: "clamp(22px,6.8vw,29px)", [small]: "18px" },
    fontWeight: 550,
    lineHeight: 1.12,
    letterSpacing: "-.042em",
    display: "flex",
  },
  digit: { display: "inline-block" },
  caption: { fontSize: d.small, letterSpacing: "-.01em", color: t.muted },
  track: {
    width: "100%",
    height: { default: 64, [small]: 44 },
    paddingInline: 4,
    touchAction: "none",
    cursor: { default: "grab", ":active": "grabbing" },
    position: "relative",
    display: "flex",
    alignItems: "center",
    borderRadius: d.m,
    outlineStyle: "none",
    boxShadow: { default: "none", ":focus-visible": "0 0 0 2px var(--ring)" },
  },
  rail: { position: "relative", width: "100%", height: 40, pointerEvents: "none" },
  pattern: {
    overflow: "visible",
    position: "absolute",
    width: "100%",
    height: 40,
    inset: 0,
    display: "block",
    color: t.quiet,
  },
  filled: { color: t.accent, opacity: 0.83 },
  pin: {
    position: "absolute",
    height: { default: 48, [small]: 40 },
    top: "50%",
    transform: "translate(-50%,-50%)",
    backgroundColor: t.accent,
    width: 2.5,
    borderRadius: 3,
    "::before": {
      content: '""',
      position: "absolute",
      top: -2,
      left: "50%",
      transform: "translateX(-50%)",
      width: 7,
      height: 7,
      borderRadius: "50%",
      backgroundColor: t.accent,
    },
    boxShadow: "0 0 0 2px var(--canvas)",
  },
  file: { textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" },
  position: { flexShrink: 0 },
  summary: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    color: t.faint,
    fontSize: d.small,
    lineHeight: "18px",
    fontVariantNumeric: "tabular-nums",
  },
  problem: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    color: t.muted,
    fontSize: d.ui,
  },
});

type Seek = (index: number, direct?: boolean) => void;

function Track({
  rows,
  index,
  text,
  move,
}: {
  rows: HistoryRow[];
  index: number;
  text: string;
  move: Seek;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(300);
  const end = rows.length - 1;
  const grab = useRef<{ pointer: number; left: number; width: number; start: number } | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver((events) => resize(events[0].contentRect.width));
    observer.observe(rail.current!);
    return () => observer.disconnect();
  }, []);
  const bars = useMemo(() => {
    const peaks = waveform(rows, width);
    return peaks.map((h, i) => {
      const at = (100 * i) / Math.max(1, peaks.length - 1) + "%";
      return (
        <line
          key={i}
          x1={at}
          x2={at}
          y1={20 - h / 2}
          y2={20 + h / 2}
          stroke="currentColor"
          strokeWidth={peaks.length < 70 ? 3 : 2}
          strokeLinecap="round"
        />
      );
    });
  }, [rows, width]);
  function point(e: PointerEvent) {
    const drag = grab.current;
    if (!drag || e.pointerId !== drag.pointer) return;
    move(seek(e.clientX - drag.left, drag.width, end), true);
  }
  function key(e: KeyboardEvent) {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    const by = Math.max(1, Math.round(end / 10));
    const jumps: Record<string, number> = {
      Home: 0,
      End: end,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      PageUp: index + by,
      PageDown: index - by,
    };
    const to = jumps[e.key];
    if (typeof to !== "number") return;
    e.preventDefault();
    move(Math.max(0, Math.min(end, to)));
  }
  return (
    <div
      {...stylex.props(s.track)}
      data-scrub=""
      role="slider"
      aria-label="Version"
      aria-valuemin={1}
      aria-valuemax={rows.length}
      aria-valuenow={index + 1}
      aria-valuetext={text}
      tabIndex={0}
      onKeyDown={key}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || grab.current) return;
        const { left, width } = rail.current!.getBoundingClientRect();
        grab.current = { pointer: e.pointerId, left, width, start: index };
        e.currentTarget.setPointerCapture(e.pointerId);
        haptic("prepare");
        point(e);
      }}
      onPointerMove={point}
      onPointerUp={(e) => {
        if (grab.current?.pointer === e.pointerId) {
          point(e);
          grab.current = null;
        }
      }}
      onLostPointerCapture={(e) => {
        if (grab.current?.pointer === e.pointerId) {
          move(grab.current.start, true);
          grab.current = null;
        }
      }}
    >
      <div {...stylex.props(s.rail)} ref={rail} aria-hidden>
        <svg {...stylex.props(s.pattern)}>
          <line
            x1="0"
            x2="100%"
            y1="20"
            y2="20"
            stroke="currentColor"
            opacity={0.35}
            strokeDasharray="1 5"
            strokeLinecap="round"
          />
          {bars}
        </svg>
        <svg
          {...stylex.props(s.pattern, s.filled)}
          style={{ clipPath: `inset(-2px ${100 - (100 * index) / end}% -2px -3px)` }}
        >
          {bars}
        </svg>
        <div {...stylex.props(s.pin)} style={{ left: (100 * index) / end + "%" }} />
      </div>
    </div>
  );
}

function Stamp({
  title,
  caption,
  direction,
}: {
  title: string;
  caption: string;
  direction: number;
}) {
  const digits = useRef<HTMLSpanElement>(null);
  const prior = useRef(title);
  useLayoutEffect(() => {
    const last = prior.current;
    prior.current = title;
    if (!digits.current) return;
    const animate = direction !== 0 && !matchMedia("(prefers-reduced-motion:reduce)").matches;
    Array.from(digits.current.children).forEach((node, i) => {
      if (title[i] === last[i]) return;
      for (const a of node.getAnimations()) a.cancel();
      if (animate)
        node.animate(
          [
            { transform: "translateY(" + direction * 24 + "%)", opacity: 0.35 },
            { transform: "translateY(0)", opacity: 1 },
          ],
          { duration: 145, easing: "cubic-bezier(.2,.8,.25,1)" },
        );
    });
  }, [title, direction]);
  return (
    <div {...stylex.props(s.stamp)} aria-label={title + " · " + caption}>
      <span {...stylex.props(s.clock)} ref={digits} aria-hidden>
        {Array.from(title).map((ch, i) => (
          <span key={i} {...stylex.props(s.digit)}>
            {ch === " " ? "\u00a0" : ch}
          </span>
        ))}
      </span>
      <span {...stylex.props(s.caption)} aria-hidden>
        {caption}
      </span>
    </div>
  );
}
export function Timeline({ c, id, mobile }: { c: Controller; id: string; mobile: boolean }) {
  const [entry] = useState(() => c.w.vault.entries.get(id));
  const host = useRef<HTMLDivElement>(null);
  const [session, ready] = useState<HistorySession>();
  const [problem, setProblem] = useState(entry?.kind === "note" ? "" : "This note is unavailable.");
  const [index, setIndex] = useState(0);
  const selected = useRef(0);
  const [direction, face] = useState(0);
  const surface = useRef<ReturnType<typeof historyPreview> | null>(null);
  useLayoutEffect(() => {
    if (entry?.kind !== "note" || !host.current) return;
    const page = historyPreview(host.current, c, entry);
    surface.current = page;
    return () => {
      page.destroy();
      surface.current = null;
    };
  }, [c, entry, mobile]);
  useEffect(() => {
    if (entry?.kind !== "note") {
      return;
    }
    const stop = new AbortController();
    let handle: HistorySession | undefined;
    void openHistory(c.w.vault, entry, stop.signal)
      .then((result) => {
        if (stop.signal.aborted) {
          result.close();
          return;
        }
        handle = result;
        selected.current = result.rows.length - 1;
        setIndex(selected.current);
        ready(result);
      })
      .catch(() => {
        if (!stop.signal.aborted) setProblem("Couldn’t open version history.");
      });
    return () => {
      stop.abort();
      handle?.close();
    };
  }, [c, entry]);
  const timestamps = useMemo(() => (session ? labels(session.rows) : []), [session]);
  const row = session?.rows[index];
  const stamp = timestamps[index];
  const count = session?.rows.length ?? 0;
  const last = index === count - 1;
  const move: Seek = (next, direct) => {
    const old = selected.current;
    if (next < 0 || next >= count || old === next) return;
    face(direct ? 0 : Math.sign(next - old));
    selected.current = next;
    setIndex(next);
    if (mobile) haptic("tick");
  };
  useEffect(() => {
    if (!session || !row) return;
    let stale = false;
    const seekFrame = requestAnimationFrame(() => {
      void session
        .read(row.key)
        .then((text) => {
          if (!stale && index === selected.current) {
            surface.current?.present(text);
            setProblem("");
          }
        })
        .catch(() => {
          if (!stale && index === selected.current) setProblem("This version is unavailable.");
        });
    });
    return () => {
      stale = true;
      cancelAnimationFrame(seekFrame);
    };
  }, [row, session, index]);
  const name = entry ? displayName(entry.path) : "Version history";
  if (!mobile)
    return (
      <DesktopTimeline
        name={name}
        rows={session?.rows ?? []}
        stamps={timestamps}
        index={index}
        limited={!!session?.limited}
        problem={problem}
        move={move}
        close={c.dismiss}
        host={host}
      />
    );
  const progress = index + 1 + " of " + count;
  return (
    <div {...stylex.props(s.frame, mobile && s.handset)}>
      <header {...stylex.props(s.head)}>
        <div {...stylex.props(s.title, mobile && s.phoneTitle)}>Version history</div>
        <Icon
          label="Close version history"
          icon={X}
          size={18}
          xstyle={[s.button, s.close]}
          onClick={c.dismiss}
        />
      </header>
      <section {...stylex.props(s.stage)} aria-label="Read-only preview">
        <div {...stylex.props(s.shade, s.top)} />
        <div ref={host} style={{ height: "100%" }} hidden={!!problem} />
        {problem && (
          <div role="alert" {...stylex.props(s.problem)}>
            {problem}
          </div>
        )}
        <div {...stylex.props(s.shade, s.bottom)} />
      </section>
      <footer {...stylex.props(s.controls)}>
        <div {...stylex.props(s.dateRow)}>
          <Icon
            label="Earlier version"
            icon={ChevronLeft}
            xstyle={s.button}
            size={21}
            disabled={!index}
            onClick={() => move(index - 1)}
          />
          {stamp ? (
            <Stamp title={stamp.title} caption={stamp.caption} direction={direction} />
          ) : (
            <div aria-busy {...stylex.props(ui.fill)} />
          )}
          <Icon
            label="Later version"
            icon={ChevronRight}
            xstyle={s.button}
            size={21}
            disabled={!count || last}
            onClick={() => move(index + 1)}
          />
        </div>
        {session && count > 1 && (
          <Track
            rows={session.rows}
            index={index}
            move={move}
            text={stamp.title + ", " + stamp.caption + ", " + progress}
          />
        )}
        <div {...stylex.props(s.summary)}>
          {count > 1 ? (
            <>
              <span {...stylex.props(s.file)}>
                {session?.limited
                  ? "Recent versions"
                  : row?.source === "local"
                    ? "Saved on this device"
                    : last
                      ? "Latest"
                      : name}
              </span>
              <span {...stylex.props(s.position)}>{progress}</span>
            </>
          ) : (
            <span>{session ? "No earlier versions on this device." : ""}</span>
          )}
        </div>
      </footer>
    </div>
  );
}
