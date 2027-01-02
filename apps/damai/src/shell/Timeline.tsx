import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { haptic } from "../design/haptics";
import { useHistoryDial } from "../design/historyDial";
import { Button, Icon, ui } from "../design/ui";
import { DesktopTimeline } from "./DesktopTimeline";
import { historyPreview } from "../editor/historyPreview";
import { openHistory, type HistorySession, type HistoryRow } from "../vault/history";
import { displayName } from "../vault/records";
import type { Controller } from "./controller";
import { labels, phoneLabels, seek, waveform } from "./revisions";

const small = "@media (max-height: 520px)";
const s = stylex.create({
  frame: {
    position: "relative",
    backgroundColor: t.canvas,
    color: t.ink,
    width: "100%",
    height: "100%",
    paddingTop: "env(safe-area-inset-top)",
    paddingInlineStart: "env(safe-area-inset-left)",
    paddingInlineEnd: "env(safe-area-inset-right)",
    paddingBottom: "env(safe-area-inset-bottom)",
  },
  actions: { backgroundColor: t.panel, padding: 10, gap: 6, overflowWrap: "anywhere" },
  phoneActions: {
    maxWidth: "calc(100vw - 100px)",
    borderRadius: d.m,
    backgroundColor: t.canvas,
    flexWrap: "wrap",
    justifyContent: "end",
    gap: 2,
    padding: 2,
  },
  action: { minHeight: 30, "@media(pointer:coarse)": { minHeight: 44 } },
  head: {
    position: "absolute",
    zIndex: 3,
    top: "calc(env(safe-area-inset-top) + 5px)",
    right: "calc(env(safe-area-inset-right) + 15px)",
    display: "flex",
    alignItems: "center",
    gap: 12,
  },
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
    opacity: { default: 1, ":disabled": 0.24 },
    transform: { default: "none", ":active": "scale(.94)" },
  },
  close: {
    boxShadow: t.miniShadow,
    backgroundColor: {
      default: "color-mix(in srgb,var(--canvas) 82%,transparent)",
      ":hover": t.pop,
      ":active": t.chosen,
    },
    backdropFilter: "saturate(155%) blur(18px)",
    WebkitBackdropFilter: "saturate(155%) blur(18px)",
  },
  stage: {
    position: "relative",
    height: "100%",
    overflow: "hidden",
    containerType: "inline-size",
    isolation: "isolate",
    "--editor-end": "200px",
  },
  controls: {
    position: "absolute",
    bottom: "env(safe-area-inset-bottom)",
    insetInlineStart: "env(safe-area-inset-left)",
    insetInlineEnd: "env(safe-area-inset-right)",
    paddingTop: { default: 33, [small]: 21 },
    paddingBottom: { default: 8, [small]: 3 },
    backgroundImage: "linear-gradient(transparent,var(--canvas) 24%,var(--canvas) 100%)",
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  dateRow: {
    display: "grid",
    gridTemplateColumns: "44px minmax(0,1fr) 44px",
    alignItems: "center",
    width: "calc(100% - 56px)",
    maxWidth: 336,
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
    fontSize: { default: "21px", [small]: "18px" },
    fontWeight: 590,
    lineHeight: 1.14,
    letterSpacing: "-.028em",
    display: "flex",
  },
  digit: { display: "inline-block" },
  caption: {
    fontSize: d.small,
    letterSpacing: "-.012em",
    color: t.muted,
    maxWidth: "100%",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  track: {
    width: "100%",
    height: { default: 58, [small]: 42 },
    position: "relative",
    display: "flex",
    alignItems: "center",
    cursor: { default: "grab", ":active": "grabbing" },
    "::after": {
      content: '""',
      position: "absolute",
      pointerEvents: "none",
      left: "calc(50% - 1px)",
      width: 2,
      borderRadius: 2,
      height: { default: 36, [small]: 30 },
      backgroundColor: t.accent,
      boxShadow: "0 0 0 1px var(--canvas)",
    },
  },
  rail: {
    width: "100%",
    height: "100%",
    overflowX: "auto",
    overflowY: "hidden",
    display: "flex",
    alignItems: "center",
    overscrollBehaviorX: "contain",
    scrollbarWidth: "none",
    outlineStyle: "none",
    scrollSnapType: "x mandatory",
    touchAction: "pan-x",
    maskImage: "linear-gradient(to right, transparent, black 14%, black 86%, transparent)",
    WebkitMaskImage: "linear-gradient(to right, transparent, black 14%, black 86%, transparent)",
    ":focus-visible": { boxShadow: "inset 0 -1px var(--accent)" },
  },
  stop: {
    width: "var(--step)",
    display: "flex",
    position: "relative",
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    scrollSnapAlign: "center",
    "::before": {
      content: '""',
      position: "absolute",
      height: 7,
      insetInline: 0,
      backgroundImage:
        "repeating-linear-gradient(to right,color-mix(in srgb,var(--muted) 43%, transparent) 0px 1px,transparent 1px 5px)",
      backgroundPosition: "calc(var(--step) / 2 - .5px) center",
    },
  },
  margin: {
    width: "calc(50% - var(--step) / 2)",
    flexShrink: 0,
    height: 5,
    backgroundImage:
      "repeating-linear-gradient(to right,color-mix(in srgb,var(--faint) 22%, transparent) 0px 1px,transparent 1px 5px)",
  },
  peak: { width: 1.5, borderRadius: 1, backgroundColor: t.ink, opacity: 0.65 },
  lone: { textAlign: "center", fontSize: d.small, color: t.muted, paddingBlock: 18 },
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

// Use the browser's own deceleration and snapping. Only actual revisions
// are snap points. The fainter 5px subdivisions have no action or timestamp.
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
  const ref = useRef<HTMLDivElement>(null);
  const count = rows.length;
  const pitch =
    count <= 4 ? 60 : count <= 8 ? 40 : count <= 18 ? 25 : count <= 48 ? 15 : count <= 128 ? 10 : 5;
  const end = count - 1;
  const stops = useMemo(
    () =>
      waveform(rows, rows.length * 4).map((h, i) => (
        <span key={i} aria-hidden {...stylex.props(s.stop)}>
          <span {...stylex.props(s.peak)} style={{ height: Math.min(30, h * 0.8 + 3) }} />
        </span>
      )),
    [rows],
  );
  const mouse = useRef<{ x: number; offset: number; drag: boolean } | null>(null);
  const current = useRef(-1);
  useLayoutEffect(() => {
    if (current.current !== index && ref.current) {
      current.current = index;
      ref.current.scrollLeft = index * pitch;
    }
  }, [index, pitch]);
  const scrub = (left: number) => {
    const next = seek(left, end * pitch, end);
    if (current.current === next) return;
    current.current = next;
    move(next, true);
  };
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    const by = Math.max(1, Math.round(end / 10));
    const dest: Record<string, number> = {
      Home: 0,
      End: end,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      PageUp: index + by,
      PageDown: index - by,
    };
    const next = dest[e.key];
    if (typeof next !== "number") return;
    e.preventDefault();
    move(Math.max(0, Math.min(end, next)));
  };
  return (
    <div {...stylex.props(s.track)}>
      <div
        ref={ref}
        data-scrub=""
        {...stylex.props(s.rail)}
        style={{ "--step": pitch + "px" } as React.CSSProperties}
        role="slider"
        aria-label="Version"
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={index + 1}
        aria-valuetext={text}
        tabIndex={0}
        onKeyDown={key}
        onScroll={(e) => scrub(e.currentTarget.scrollLeft)}
        onPointerDown={(e) => {
          mouse.current = null;
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          mouse.current = { x: e.clientX, offset: e.currentTarget.scrollLeft, drag: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = mouse.current;
          if (
            !start ||
            e.pointerType !== "mouse" ||
            !e.currentTarget.hasPointerCapture(e.pointerId)
          )
            return;
          const delta = start.x - e.clientX;
          if (!start.drag && Math.abs(delta) < 3) return;
          start.drag = true;
          e.currentTarget.scrollLeft = start.offset + delta;
        }}
        onClick={(e) => {
          if (mouse.current?.drag) {
            mouse.current = null;
            return;
          }
          const rail = e.currentTarget;
          const box = rail.getBoundingClientRect();
          move(seek(rail.scrollLeft + e.clientX - box.left - box.width / 2, pitch * end, end));
        }}
      >
        <span aria-hidden {...stylex.props(s.margin)} />
        {stops}
        <span aria-hidden {...stylex.props(s.margin)} />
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
type TimelineProps = { c: Controller; id: string; mobile: boolean; recover?: boolean };
export function Timeline(props: TimelineProps) {
  return <Review {...props} key={props.recover ? "recovery" : "edits"} />;
}
function Review({ c, id, mobile, recover }: TimelineProps) {
  const [entry] = useState(() => c.w.vault.entries.get(id));
  const host = useRef<HTMLDivElement>(null);
  const [session, ready] = useState<HistorySession>();
  const [problem, setProblem] = useState(entry?.kind === "note" ? "" : "This note is unavailable.");
  const [index, setIndex] = useState(0);
  const selected = useRef(0);
  const [review, setReview] = useState<{ index: number; text: string }>();
  const [saving, pending] = useState(false);
  const [failure, fail] = useState("");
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
  }, [c, entry]);
  useLayoutEffect(() => {
    if (host.current) surface.current?.attach(host.current);
  }, [mobile]);
  useEffect(() => {
    if (entry?.kind !== "note" || !c.w.vault.replica) {
      return;
    }
    const stop = new AbortController();
    let handle: HistorySession | undefined;
    void openHistory(c.w.vault.replica, entry, stop.signal, recover)
      .then((result) => {
        if (stop.signal.aborted) {
          result.close();
          return;
        }
        handle = result;
        selected.current = result.rows.length - 1;
        setIndex(selected.current);
        ready(result);
        if (recover && selected.current > 0) {
          const earlier = --selected.current;
          setIndex(earlier);
          void result.read(result.rows[earlier].key).then(
            (text) => {
              if (stop.signal.aborted || selected.current !== earlier) return;
              surface.current?.present(text);
              setReview({ index: earlier, text });
            },
            () => {
              if (!stop.signal.aborted && selected.current === earlier)
                setProblem("This version is unavailable.");
            },
          );
        }
      })
      .catch(() => {
        if (!stop.signal.aborted) setProblem("Couldn’t open version history.");
      });
    return () => {
      stop.abort();
      handle?.close();
    };
  }, [c, entry, recover]);
  const timestamps = useMemo(() => {
    if (!session) return [];
    return mobile ? phoneLabels(session.rows, session.limited) : labels(session.rows);
  }, [mobile, session]);
  const ticket = useRef(0);
  const stamp = timestamps[index];
  const count = session?.rows.length ?? 0;
  const last = index === count - 1;
  const move = (next: number, direct = false, feedback = true) => {
    const old = selected.current;
    if (saving || !session || next < 0 || next >= count || old === next) return;
    face(direct ? 0 : Math.sign(next - old));
    selected.current = next;
    setReview(undefined);
    fail("");
    setIndex(next);
    if (mobile && feedback) haptic("tick");
    // UIKit already paces its events to the display. Waiting for an effect
    // and then scheduling another frame lets a fast scrub starve the preview.
    const key = session.rows[next].key;
    const request = ++ticket.current;
    const page = surface.current;
    const current = () => request === ticket.current && page && page === surface.current;
    function show(text: string) {
      if (!current()) return;
      page?.present(text);
      setReview({ index: next, text });
      setProblem("");
    }
    const cached = session.peek(key);
    if (cached !== undefined) show(cached);
    else
      void session.read(key).then(show, () => {
        if (current()) setProblem("This version is unavailable.");
      });
  };
  const native = useHistoryDial(
    mobile,
    session,
    timestamps,
    index,
    (n) => move(n, true, false),
    c.dismiss,
  );
  const name = entry ? displayName(entry.path) : "Version history";
  const stale = !entry || c.w.vault.entries.get(id) !== entry;
  const warning = stale ? "This note changed. Reopen version history to review it." : failure;
  const recovery = (
    <div {...stylex.props(mobile ? ui.row : ui.col, s.actions, mobile && s.phoneActions)}>
      {warning && (
        <p role="alert" {...stylex.props(ui.tip, ui.danger)}>
          {warning}
        </p>
      )}
      <Button
        xstyle={[ui.accent, s.action]}
        disabled={saving}
        onClick={() => c.w.layer({ type: "timeline", id, recover: !recover })}
      >
        {recover ? "Edit history" : "Device backups"}
      </Button>
      {!!session && !last && (
        <Button
          xstyle={[ui.primary, s.action]}
          disabled={
            saving || stale || !!problem || review?.index !== index || review.text === entry.text
          }
          onClick={() => {
            if (stale || saving || review?.index !== selected.current) return;
            pending(true);
            void c.restoreVersion(entry, review.text).catch((e) => {
              fail(e instanceof Error ? e.message : "Couldn’t restore this version.");
              pending(false);
            });
          }}
        >
          Restore version
        </Button>
      )}
    </div>
  );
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
        recovery={recovery}
        host={host}
      />
    );
  const progress = index + 1 + " of " + count;
  return (
    <div {...stylex.props(s.frame)}>
      <header {...stylex.props(s.head)}>
        {recovery}
        {!native && (
          <Icon
            label="Close version history"
            icon={X}
            size={18}
            xstyle={[s.button, s.close]}
            onClick={c.dismiss}
          />
        )}
      </header>
      <section {...stylex.props(s.stage)} aria-label="Read-only preview">
        <div ref={host} style={{ height: "100%" }} hidden={!!problem} />
        {problem && (
          <div role="alert" {...stylex.props(s.problem)}>
            {problem}
          </div>
        )}
      </section>
      {!native && session && (
        <footer {...stylex.props(s.controls)}>
          {count > 1 ? (
            <>
              <div {...stylex.props(s.dateRow)}>
                <Icon
                  label="Earlier version"
                  icon={ChevronLeft}
                  xstyle={s.button}
                  size={19}
                  disabled={!index}
                  onClick={() => move(index - 1)}
                />
                {stamp && (
                  <Stamp title={stamp.title} caption={stamp.caption} direction={direction} />
                )}
                <Icon
                  label="Later version"
                  icon={ChevronRight}
                  xstyle={s.button}
                  size={19}
                  disabled={last}
                  onClick={() => move(index + 1)}
                />
              </div>
              <Track
                rows={session.rows}
                index={index}
                move={move}
                text={stamp.title + ", " + stamp.caption + ", " + progress}
              />
            </>
          ) : (
            <div {...stylex.props(s.lone)}>
              {session.limited ? "Recent versions only" : "No earlier versions on this device."}
            </div>
          )}
        </footer>
      )}
    </div>
  );
}
